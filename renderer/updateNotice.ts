import type { UpdateNotice, UpdateNoticeInput, UpdatesSection } from "./updateNotice.models.js";

// The notice for an update that can be acted on, unless it was dismissed: dismissing hides it for that
// version until the app restarts, and only a newer version than the dismissed one brings it back.
export function updateNotice({ status, dismissedVersion }: UpdateNoticeInput): UpdateNotice | null {
  const notice = noticeFor(status);
  if (!notice || (dismissedVersion !== null && !isNewer(notice.version, dismissedVersion))) {
    return null;
  }
  return notice;
}

function noticeFor(status: UpdateNoticeInput["status"]): UpdateNotice | null {
  if (status.state === "ready-to-install") {
    return {
      version: status.version,
      message: `BingWall ${status.version} is ready.`,
      actionLabel: "Restart to update",
      hint: null,
    };
  }
  if (status.state === "download-available") {
    return {
      version: status.version,
      message: `BingWall ${status.version} is available.`,
      actionLabel: "Download",
      hint: "Install the new .dmg yourself. macOS asks you to confirm opening BingWall again.",
    };
  }
  return null;
}

// The settings pane's Updates section for an update status.
export function updatesSection(status: UpdateNoticeInput["status"]): UpdatesSection {
  switch (status.state) {
    case "checking":
      return { message: "Checking for updates…", actionLabel: null, canCheck: true };
    case "up-to-date":
      return { message: "BingWall is up to date.", actionLabel: null, canCheck: true };
    case "downloading":
      return { message: `Downloading BingWall ${status.version}…`, actionLabel: null, canCheck: true };
    case "ready-to-install":
    case "download-available": {
      // Worded like the notice, which the section keeps offering after the notice is dismissed.
      const { message, actionLabel } = noticeFor(status)!;
      return { message, actionLabel, canCheck: true };
    }
    case "check-failed":
      // Only a check the user started shows its failure; background checks retry next hour.
      return status.manual
        ? { message: `Couldn't check for updates: ${status.reason}`, actionLabel: null, canCheck: true }
        : NOT_CHECKED_YET;
    case "unavailable":
      return { message: "Updates aren't available in development.", actionLabel: null, canCheck: false };
    case "idle":
      return NOT_CHECKED_YET;
  }
}

const NOT_CHECKED_YET: UpdatesSection = {
  message: "BingWall checks for updates every hour.",
  actionLabel: null,
  canCheck: true,
};

// Compares "x.y.z" versions part by part, as numbers.
function isNewer(candidate: string, than: string): boolean {
  const a = candidate.split(".").map(Number);
  const b = than.split(".").map(Number);
  for (let part = 0; part < Math.max(a.length, b.length); part++) {
    const difference = (a[part] ?? 0) - (b[part] ?? 0);
    if (difference !== 0) {
      return difference > 0;
    }
  }
  return false;
}
