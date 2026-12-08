import type { UpdateStatus } from "./index.models.js";

export type UpdateNoticeInput = {
  status: UpdateStatus;
  // The version whose notice was dismissed since the app started, if any.
  dismissedVersion: string | null;
};

// The notice at the top of the main window. Its button runs install: restart on Windows, open the
// release page on macOS.
export type UpdateNotice = {
  // The offered version, which dismissing hides the notice for.
  version: string;
  message: string;
  actionLabel: string;
  // A line under the message, or null for none.
  hint: string | null;
};
