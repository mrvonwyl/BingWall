import type { UpdateNotice, UpdateNoticeInput } from "./updateNotice.models.js";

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
