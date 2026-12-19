import "./index.models.js";
import {
  activate,
  applyReplied,
  browse,
  click,
  openNavigation,
  refreshed,
  stripOffset,
  thumbnailsToLoad,
  wheel,
} from "./gallery.js";
import type { ApplyRequest, BrowseMove, GalleryNavigation } from "./gallery.models.js";
import { needsTrimConfirmation } from "./keepAllWallpapers.js";
import { creditQuery, searchUrl } from "./search.js";
import { updateNotice, updatesSection } from "./updateNotice.js";
import type {
  HistoryItemPayload,
  RefreshResultPayload,
  SearchEngine,
  Settings,
  StoredImageMetadata,
  UpdateStatus,
} from "./index.models.js";

// Seven thumbnails fill the viewport (see .history-thumbnail in index.css). The browsed image
// sits in the middle, so a radius of three viewport widths loads the visible thumbnails and
// about two and a half viewport widths beyond each edge, ahead of where navigation goes next.
const THUMBNAILS_PER_VIEW = 7;
const THUMBNAIL_LOAD_RADIUS = 3 * THUMBNAILS_PER_VIEW;

// Gallery items in chronological order (oldest left, newest right), and where the gallery stands:
// the browsed image (centred and previewed) and the applied one (on the desktop). The gallery module
// decides every move; this file only turns events into its calls and renders the result.
let historyItems: HistoryItemPayload[] = [];
let nav: GalleryNavigation = openNavigation({ dates: [], currentDate: undefined });
let applyRequestId = 0;
let settingsRequestId = 0;
// What the location and credit links search with; follows the saved setting.
let searchEngine: SearchEngine = "google";
// The OS regional format locale, loaded before anything is rendered.
let systemLocale: string;
// The update status as main last reported it, and the version whose notice was dismissed. The
// dismissal is kept in memory only, so the notice comes back when BingWall restarts.
let updateStatus: UpdateStatus = { state: "idle" };
let dismissedUpdateVersion: string | null = null;
// Counts the statuses main pushed, so an older reply can tell it was overtaken by a push.
let updateStatusPushes = 0;

function byId<T extends HTMLElement>(id: string): T {
  return document.getElementById(id) as T;
}

function browsedItem(): HistoryItemPayload | undefined {
  return historyItems[nav.browsedIndex];
}

let activeBackdropLayer = 0;
let backdropUrl: string | undefined;

function renderBackdrop(imageUrl: string): void {
  if (imageUrl === backdropUrl) {
    return;
  }
  backdropUrl = imageUrl;

  // Preload so the crossfade starts with a fully decoded image instead of a blank layer.
  const preload = new Image();
  preload.src = imageUrl;
  void preload
    .decode()
    .catch(() => undefined)
    .then(() => {
      if (backdropUrl !== imageUrl) {
        return;
      }

      const layers = document.querySelectorAll<HTMLElement>(".backdrop-layer");
      activeBackdropLayer = 1 - activeBackdropLayer;
      const incoming = layers[activeBackdropLayer];
      incoming.style.backgroundImage = `url("${imageUrl}")`;
      incoming.classList.add("visible");
      layers[1 - activeBackdropLayer].classList.remove("visible");
    });
}

// A link that opens a search in the default browser, or plain text when there's nothing to search.
function renderSearchLink(el: HTMLElement, text: string, query: string | undefined): void {
  if (!query) {
    el.textContent = text;
    return;
  }
  const link = document.createElement("a");
  link.href = searchUrl(searchEngine, query);
  link.textContent = text;
  link.target = "_blank";
  link.rel = "noopener noreferrer";
  el.replaceChildren(link);
}

// The location searches its own text as written; the credit searches the topic Bing's link picked.
function renderSearchLinks(metadata: StoredImageMetadata): void {
  renderSearchLink(byId("wallpaper-description"), metadata.description, metadata.description);
  renderSearchLink(byId("wallpaper-copyright"), metadata.copyright, creditQuery(metadata.copyrightlink));
}

function renderWallpaperInfo(
  metadata: StoredImageMetadata,
  imageUrl: string,
): void {
  const infoEl = byId("wallpaper-info");

  renderBackdrop(imageUrl);
  byId("wallpaper-date").textContent = formatDate(metadata.date);
  byId("wallpaper-title").textContent = metadata.title;
  renderSearchLinks(metadata);

  // Restart the fade-in animation for the new text.
  infoEl.classList.remove("changing");
  void infoEl.offsetWidth;
  infoEl.classList.add("changing");
}

// Formats a `YYYY-MM-DD` date as a numeric date in the OS regional format, e.g. 25.10.2026 for de-CH.
function formatDate(date: string): string {
  const parsed = new Date(`${date}T00:00:00`);
  if (Number.isNaN(parsed.getTime())) {
    return date;
  }
  return parsed.toLocaleDateString(systemLocale, {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
  });
}

function renderEmptyState(isEmpty: boolean): void {
  byId("wallpaper").hidden = isEmpty;
  byId("empty-state").hidden = !isEmpty;
}

// Rebuilds the gallery from history; `place` puts the browsed and applied images in the new dates.
async function loadHistory(
  place: (dates: string[]) => GalleryNavigation,
): Promise<void> {
  const historyEl = byId("history");
  const stripEl = byId("history-strip");
  const items = await window.bingwall.getHistory();

  historyItems = [...items].reverse();
  historyEl.hidden = historyItems.length === 0;
  stripEl.replaceChildren(
    ...historyItems.map((item, index) => buildThumbnail(item, index)),
  );

  nav = place(historyItems.map((item) => item.metadata.date));
  renderApplied();
  renderBrowsed(false);
}

function buildThumbnail(
  item: HistoryItemPayload,
  index: number,
): HTMLButtonElement {
  const button = document.createElement("button");
  button.type = "button";
  button.className = "history-thumbnail";
  button.tabIndex = -1;
  button.setAttribute("role", "option");
  button.setAttribute(
    "aria-label",
    `${item.metadata.title} (${formatDate(item.metadata.date)})`,
  );

  // No src yet: loadNearbyThumbnails sets it once the browsed image comes near this thumbnail.
  const img = document.createElement("img");
  img.alt = "";
  img.decoding = "async";

  const date = document.createElement("span");
  date.className = "thumb-date";
  date.textContent = formatDate(item.metadata.date);

  button.append(img, date);
  button.addEventListener("click", () => {
    requestApply(click(nav, index));
  });

  return button;
}

function thumbnailElements(): HTMLElement[] {
  return Array.from(byId("history-strip").children) as HTMLElement[];
}

// Shows a new state: the browsed image's highlight and preview only when it moved.
function navigate(next: GalleryNavigation): void {
  const moved = next.browsedIndex !== nav.browsedIndex;
  nav = next;
  renderApplied();
  if (moved) {
    renderBrowsed(true);
  }
}

// The "current wallpaper" marker, separate from the browsed highlight (the listbox selection).
function renderApplied(): void {
  thumbnailElements().forEach((thumb, index) => {
    const isApplied = index === nav.appliedIndex;
    thumb.classList.toggle("applied", isApplied);
    if (isApplied) {
      thumb.setAttribute("aria-current", "true");
    } else {
      thumb.removeAttribute("aria-current");
    }
  });
}

function renderBrowsed(animate: boolean): void {
  const thumbnails = thumbnailElements();

  thumbnails.forEach((thumb, index) => {
    const isActive = index === nav.browsedIndex;
    thumb.classList.toggle("active", isActive);
    thumb.setAttribute("aria-selected", String(isActive));
  });

  byId<HTMLButtonElement>("history-prev").disabled = nav.browsedIndex <= 0;
  byId<HTMLButtonElement>("history-next").disabled =
    nav.browsedIndex >= nav.dates.length - 1;

  const item = browsedItem();
  if (item) {
    renderWallpaperInfo(item.metadata, item.imageUrl);
  }

  loadNearbyThumbnails(thumbnails);
  centerBrowsed(animate);
}

// Gives the thumbnails near the browsed image their image, so a large archive doesn't load and
// decode every full-size image when the window opens. Native lazy loading isn't used: the
// strip is clipped by its viewport and moved with a transform, which leaves it to guess what
// is near. A thumbnail keeps its image once set, so moving back never reloads it.
function loadNearbyThumbnails(thumbnails: HTMLElement[]): void {
  const indices = thumbnailsToLoad({
    itemCount: historyItems.length,
    selectedIndex: nav.browsedIndex,
    radius: THUMBNAIL_LOAD_RADIUS,
  });

  for (const index of indices) {
    const img = thumbnails[index]?.querySelector("img");
    const item = historyItems[index];
    if (img && item && !img.hasAttribute("src")) {
      img.src = item.imageUrl;
    }
  }
}

// Slides the strip so the browsed thumbnail sits in the middle of the viewport,
// clamped at both ends so the strip never leaves empty space beside it.
function centerBrowsed(animate: boolean): void {
  const viewportEl = byId("history-viewport");
  const stripEl = byId("history-strip");
  const active = stripEl.children[nav.browsedIndex] as HTMLElement | undefined;

  const offset = stripOffset({
    viewportWidth: viewportEl.clientWidth,
    stripWidth: stripEl.scrollWidth,
    activeCenter: active && active.offsetLeft + active.offsetWidth / 2,
  });

  stripEl.style.transition = animate ? "" : "none";
  stripEl.style.transform = `translateX(${offset}px)`;
  if (!animate) {
    void stripEl.offsetWidth;
    stripEl.style.transition = "";
  }
}

// Shows a click's or Enter/Space's new state and asks main to apply its image, if there is one.
// Rapid clicks are coalesced by the applier (latest wins), so there's no debounce here.
function requestApply({ state, apply }: ApplyRequest): void {
  navigate(state);
  if (apply !== null) {
    void applyWallpaper(apply);
  }
}

async function applyWallpaper(date: string): Promise<void> {
  const requestId = ++applyRequestId;
  const reply = await window.bingwall.selectWallpaper(date);
  // Even a stale reply's settings change is already saved, so the settings pane shows it regardless.
  if (reply?.status === "applied" && reply.updatedSettings) {
    void syncSettings();
  }
  // Stale replies change nothing: the newest request owns the outcome.
  if (!reply || requestId !== applyRequestId) {
    return;
  }

  if (reply.status === "applied") {
    clearError();
    renderEmptyState(false);
  } else if (reply.status === "error") {
    showError(reply.message);
  }
  // Only `applied` moves the marker: after an error the previous wallpaper is still on the desktop.
  navigate(
    applyReplied(
      nav,
      reply.status === "applied"
        ? { status: "applied", currentDate: reply.current?.metadata.date }
        : { status: reply.status },
    ),
  );
}

function renderGalleryControls(): void {
  const viewportEl = byId("history-viewport");

  // Browsing moves through the gallery and previews; only a click or Enter/Space applies.
  byId("history-prev").addEventListener("click", () =>
    navigate(browse(nav, { by: -1 })),
  );
  byId("history-next").addEventListener("click", () =>
    navigate(browse(nav, { by: 1 })),
  );

  viewportEl.addEventListener("keydown", (event) => {
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      if (!event.repeat) {
        requestApply(activate(nav));
      }
      return;
    }

    const moves: Record<string, BrowseMove> = {
      ArrowLeft: { by: -1 },
      ArrowRight: { by: 1 },
      Home: { to: 0 },
      End: { to: nav.dates.length - 1 },
    };
    const move = moves[event.key];
    if (move === undefined) {
      return;
    }

    event.preventDefault();
    navigate(browse(nav, move));
  });

  // The wheel browses like ◀/▶ anywhere over the gallery bar, arrows included, and scrolls nothing else.
  byId("history").addEventListener(
    "wheel",
    (event) => {
      event.preventDefault();
      navigate(wheel(nav, event).state);
    },
    { passive: false },
  );

  new ResizeObserver(() => centerBrowsed(false)).observe(viewportEl);
}

function renderSettingsPane(): void {
  const pane = byId("settings");
  const overlay = byId("settings-overlay");
  const openButton = byId("settings-button");
  const closeButton = byId("settings-close-button");

  const setOpen = (open: boolean): void => {
    pane.classList.toggle("open", open);
    pane.inert = !open;
    pane.setAttribute("aria-hidden", String(!open));
    overlay.hidden = !open;
    openButton.setAttribute("aria-expanded", String(open));

    if (open) {
      closeButton.focus({ preventScroll: true });
    } else if (
      pane.contains(document.activeElement) ||
      document.activeElement === document.body
    ) {
      openButton.focus({ preventScroll: true });
    }
  };

  openButton.addEventListener("click", () =>
    setOpen(!pane.classList.contains("open")),
  );
  closeButton.addEventListener("click", () => setOpen(false));
  overlay.addEventListener("click", () => setOpen(false));
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && pane.classList.contains("open")) {
      setOpen(false);
    }
  });
}

function showError(message: string): void {
  const banner = byId("error-banner");
  banner.textContent = message;
  banner.hidden = false;
}

function clearError(): void {
  const banner = byId("error-banner");
  banner.hidden = true;
  banner.textContent = "";
}

const SUCCESS_BANNER_DURATION_MS = 4000;
let successBannerTimeout: ReturnType<typeof setTimeout> | undefined;

function showSuccess(message: string): void {
  const banner = byId("success-banner");
  banner.textContent = message;
  banner.hidden = false;

  clearTimeout(successBannerTimeout);
  successBannerTimeout = setTimeout(() => {
    banner.hidden = true;
    banner.textContent = "";
  }, SUCCESS_BANNER_DURATION_MS);
}

async function handleRefreshResult(
  result: RefreshResultPayload,
): Promise<void> {
  // A newer refresh owns the outcome: no message, no banner change.
  if ("superseded" in result) {
    return;
  }

  if (!result.ok) {
    showError(result.error);
    return;
  }

  if (result.warning) {
    showError(result.warning);
  } else {
    clearError();
    showSuccess("Wallpaper updated.");
  }

  renderEmptyState(!result.current);
  const currentDate = result.current?.metadata.date;
  await loadHistory((dates) =>
    refreshed(nav, { dates, currentDate, wallpaperChanged: result.wallpaperChanged }),
  );
}

function renderRefreshButton(): void {
  const button = byId<HTMLButtonElement>("refresh-button");

  button.addEventListener("click", () => {
    void (async () => {
      button.disabled = true;
      button.classList.add("loading");
      try {
        await window.bingwall.refresh();
      } finally {
        button.disabled = false;
        button.classList.remove("loading");
      }
    })();
  });
}

function renderDownloadButton(): void {
  const button = byId<HTMLButtonElement>("download-button");

  button.addEventListener("click", () => {
    void (async () => {
      const date = browsedItem()?.metadata.date;
      if (!date) {
        return;
      }

      button.disabled = true;
      try {
        const savedTo = await window.bingwall.downloadWallpaper(date);
        if (savedTo) {
          showSuccess("Saved to Downloads.");
        }
      } finally {
        button.disabled = false;
      }
    })();
  });
}

function showSettings(next: Settings): void {
  byId<HTMLInputElement>("auto-refresh-checkbox").checked =
    next.dailyAutoRefresh;
  byId<HTMLInputElement>("start-minimized-checkbox").checked =
    next.startMinimized;
  byId<HTMLInputElement>("keep-all-wallpapers-checkbox").checked =
    next.keepAllWallpapers;
  byId<HTMLInputElement>("auto-update-checkbox").checked = next.autoUpdate;
  byId<HTMLSelectElement>("resolution-select").value =
    next.resolutionOverride ?? "";
  byId<HTMLSelectElement>("market-select").value = next.market;
  byId<HTMLSelectElement>("search-engine-select").value = next.searchEngine;

  if (next.searchEngine !== searchEngine) {
    searchEngine = next.searchEngine;
    const item = browsedItem();
    if (item) {
      renderSearchLinks(item.metadata);
    }
  }
}

// Settings change from here and from main (a selection turning auto-refresh off), and their replies
// can arrive out of order. Main answers this read only after every change queued before it, so the
// newest read is the saved settings; an older one that arrives late is ignored.
async function syncSettings(): Promise<void> {
  const requestId = ++settingsRequestId;
  const latest = await window.bingwall.getSettings();
  if (requestId === settingsRequestId) {
    showSettings(latest);
  }
}

async function renderSettings(): Promise<void> {
  const checkbox = byId<HTMLInputElement>("auto-refresh-checkbox");
  const startMinimizedCheckbox = byId<HTMLInputElement>(
    "start-minimized-checkbox",
  );
  const keepAllWallpapersCheckbox = byId<HTMLInputElement>(
    "keep-all-wallpapers-checkbox",
  );
  const autoUpdateCheckbox = byId<HTMLInputElement>("auto-update-checkbox");
  const resolutionSelect = byId<HTMLSelectElement>("resolution-select");
  const marketSelect = byId<HTMLSelectElement>("market-select");
  await syncSettings();

  // Sends only the changed field, so it can't undo a change made elsewhere meanwhile.
  const update = async (change: Partial<Settings>): Promise<void> => {
    try {
      await window.bingwall.updateSettings(change);
    } finally {
      await syncSettings();
    }
  };

  marketSelect.addEventListener("change", () => {
    void update({ market: marketSelect.value as Settings["market"] });
  });

  checkbox.addEventListener("change", () => {
    void update({ dailyAutoRefresh: checkbox.checked });
  });

  const launchOnLoginCheckbox = byId<HTMLInputElement>(
    "launch-on-login-checkbox",
  );
  launchOnLoginCheckbox.checked = await window.bingwall.getLaunchOnLogin();
  launchOnLoginCheckbox.addEventListener("change", async () => {
    launchOnLoginCheckbox.checked = await window.bingwall.setLaunchOnLogin(
      launchOnLoginCheckbox.checked,
    );
  });

  // Read only at startup, so a change takes effect on the next start.
  startMinimizedCheckbox.addEventListener("change", () => {
    void update({ startMinimized: startMinimizedCheckbox.checked });
  });

  // Switching it off deletes the older images, so with more than 8 stored it is confirmed first, and
  // cancelling leaves it on. Once saved as off, main refreshes at once to trim history; switching it on
  // takes effect at the next refresh.
  keepAllWallpapersCheckbox.addEventListener("change", () => {
    void (async () => {
      const keepAllWallpapers = keepAllWallpapersCheckbox.checked;
      const storedCount = (await window.bingwall.getHistory()).length;
      if (
        needsTrimConfirmation({ keepAllWallpapers, storedCount }) &&
        !window.confirm(
          `Switch off "Keep all wallpapers"? ${storedCount} images are stored. ` +
            "All but the newest 8 and the current wallpaper will be deleted from the data folder.",
        )
      ) {
        keepAllWallpapersCheckbox.checked = true;
        return;
      }
      await update({ keepAllWallpapers });
    })();
  });

  // Main passes the change to the updates module: switching on downloads an offered update right away.
  autoUpdateCheckbox.addEventListener("change", () => {
    void update({ autoUpdate: autoUpdateCheckbox.checked });
  });

  resolutionSelect.addEventListener("change", () => {
    const resolutionOverride =
      resolutionSelect.value === ""
        ? null
        : (resolutionSelect.value as NonNullable<
            Settings["resolutionOverride"]
          >);
    void update({ resolutionOverride });
  });

  const searchEngineSelect = byId<HTMLSelectElement>("search-engine-select");
  searchEngineSelect.addEventListener("change", () => {
    void update({ searchEngine: searchEngineSelect.value as SearchEngine });
  });
}

async function renderDataFolder(): Promise<void> {
  const pathEl = byId("data-folder-path");
  const openButton = byId<HTMLButtonElement>("data-folder-open-button");
  const changeButton = byId<HTMLButtonElement>("data-folder-change-button");

  pathEl.textContent = await window.bingwall.getDataFolder();

  openButton.addEventListener("click", () => {
    void window.bingwall.openDataFolder();
  });

  changeButton.addEventListener("click", () => {
    void (async () => {
      const chosen = await window.bingwall.chooseDataFolder();
      if (!chosen) {
        return;
      }

      changeButton.disabled = true;
      try {
        const newFolder = await window.bingwall.relocateDataFolder(chosen);
        pathEl.textContent = newFolder;
      } finally {
        changeButton.disabled = false;
      }
    })();
  });
}

function renderUpdateNotice(): void {
  const notice = updateNotice({ status: updateStatus, dismissedVersion: dismissedUpdateVersion });
  byId("update-notice").hidden = !notice;
  if (!notice) {
    return;
  }
  byId("update-notice-message").textContent = notice.message;
  const hint = byId("update-notice-hint");
  hint.textContent = notice.hint ?? "";
  hint.hidden = notice.hint === null;
  byId("update-notice-action").textContent = notice.actionLabel;
}

// The settings pane's Updates section, which keeps offering the action after the notice is dismissed.
function renderUpdatesSection(): void {
  const section = updatesSection(updateStatus);
  byId("updates-status").textContent = section.message;
  byId<HTMLButtonElement>("updates-check-button").disabled = !section.canCheck;
  const action = byId<HTMLButtonElement>("updates-action-button");
  action.textContent = section.actionLabel ?? "";
  action.hidden = section.actionLabel === null;
}

function showUpdateStatus(status: UpdateStatus): void {
  updateStatus = status;
  renderUpdateNotice();
  renderUpdatesSection();
}

// Asks main for something that carries the update status, and shows that status unless main pushed
// a newer one while the request was under way.
async function requestUpdateStatus<T>(request: () => Promise<T>, statusOf: (reply: T) => UpdateStatus): Promise<T> {
  const pushesBefore = updateStatusPushes;
  const reply = await request();
  if (updateStatusPushes === pushesBefore) {
    showUpdateStatus(statusOf(reply));
  }
  return reply;
}

async function renderUpdates(): Promise<void> {
  // Subscribed before the first read, so no change is missed. A change pushed while a read or a
  // check is under way is newer than its reply, which is then ignored.
  window.bingwall.onUpdateStatus((status) => {
    updateStatusPushes++;
    showUpdateStatus(status);
  });

  for (const id of ["update-notice-action", "updates-action-button"]) {
    byId(id).addEventListener("click", () => {
      void window.bingwall.installUpdate();
    });
  }
  byId("updates-check-button").addEventListener("click", () => {
    // A manual check: its failure is shown, unlike a background one's. Main pushes each step.
    void requestUpdateStatus(() => window.bingwall.checkForUpdates(), (status) => status);
  });
  byId("update-notice-dismiss").addEventListener("click", () => {
    const notice = updateNotice({ status: updateStatus, dismissedVersion: dismissedUpdateVersion });
    if (notice) {
      dismissedUpdateVersion = notice.version;
    }
    renderUpdateNotice();
  });

  const { appVersion } = await requestUpdateStatus(() => window.bingwall.getUpdateInfo(), (info) => info.status);
  byId("app-version").textContent = `Version ${appVersion}`;
}

async function render(): Promise<void> {
  const [current, locale] = await Promise.all([
    window.bingwall.getCurrentWallpaper(),
    window.bingwall.getSystemLocale(),
  ]);
  systemLocale = locale;

  renderEmptyState(!current);
  if (current) {
    renderWallpaperInfo(current.metadata, current.imageUrl);
  }

  renderGalleryControls();
  renderSettingsPane();
  await renderUpdates();
  // The only known limitation is Windows' accent colour, so the section is Windows-only.
  document.getElementById("known-limitations")!.hidden = window.bingwall.platform !== "win32";
  await loadHistory((dates) =>
    openNavigation({ dates, currentDate: current?.metadata.date }),
  );
  await renderSettings();
  await renderDataFolder();
  renderRefreshButton();
  renderDownloadButton();
  window.bingwall.onRefreshResult((result) => {
    void handleRefreshResult(result);
  });

  byId("history-viewport").focus({ preventScroll: true });
}

void render();
