import type { UpdateStatus } from "./index.models.js";

// A status with an update to act on: the notice and the settings section offer it alike.
export type UpdateOffer = Extract<
  UpdateStatus,
  { state: "ready-to-install" | "update-available" | "download-available" }
>;

export type UpdateNoticeInput = {
  status: UpdateStatus;
  // The version whose notice was dismissed since the app started, if any.
  dismissedVersion: string | null;
};

// The notice at the top of the main window. Its button runs install: restart into a downloaded update,
// download an available one and then restart, or (macOS fallback) open the release page.
export type UpdateNotice = {
  // The offered version, which dismissing hides the notice for.
  version: string;
  message: string;
  actionLabel: string;
  // A line under the message, or null for none.
  hint: string | null;
};

// The settings pane's Updates section: the status in words and the Restart / Update / Download action, if any,
// which runs install like the notice's button.
export type UpdatesSection = {
  message: string;
  // null for no action button.
  actionLabel: string | null;
  // Whether Check for updates does anything: not in an unpackaged (dev) run.
  canCheck: boolean;
};
