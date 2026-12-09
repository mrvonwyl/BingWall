import type { UpdateNotice, UpdateNoticeInput, UpdateOffer, UpdatesSection } from "./updateNotice.models.js";

// The notice for an update that can be acted on, unless it was dismissed: dismissing hides it for that
// version until the app restarts. Releases only move forward, so any other version brings it back.
export function updateNotice({ status, dismissedVersion }: UpdateNoticeInput): UpdateNotice | null {
  if (!isOffer(status)) {
    return null;
  }
  const notice = noticeFor(status);
  return notice.version === dismissedVersion ? null : notice;
}

// A status with an update to act on (main's isOffer in updates.ts).
function isOffer(status: UpdateNoticeInput["status"]): status is UpdateOffer {
  return status.state === "ready-to-install" || status.state === "update-available" || status.state === "download-available";
}

function noticeFor(offer: UpdateOffer): UpdateNotice {
  switch (offer.state) {
    case "ready-to-install":
      return {
        version: offer.version,
        message: `BingWall ${offer.version} is ready.`,
        actionLabel: "Restart to update",
        hint: null,
      };
    case "update-available":
      return {
        version: offer.version,
        message: `BingWall ${offer.version} is available.`,
        actionLabel: "Update",
        hint: null,
      };
    case "download-available":
      return {
        version: offer.version,
        message: `BingWall ${offer.version} is available.`,
        actionLabel: "Download",
        hint: "Install the new .dmg yourself. macOS asks you to confirm opening BingWall again.",
      };
  }
}

// The settings pane's Updates section for an update status.
export function updatesSection(status: UpdateNoticeInput["status"]): UpdatesSection {
  if (isOffer(status)) {
    // Worded like the notice, which the section keeps offering after the notice is dismissed.
    const { message, actionLabel } = noticeFor(status);
    return { message, actionLabel, canCheck: true };
  }
  switch (status.state) {
    case "checking":
      return { message: "Checking for updates…", actionLabel: null, canCheck: true };
    case "up-to-date":
      return { message: "BingWall is up to date.", actionLabel: null, canCheck: true };
    case "downloading":
      return { message: `Downloading BingWall ${status.version}…`, actionLabel: null, canCheck: true };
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
