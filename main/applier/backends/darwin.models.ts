// The AppKit calls the backend needs, injected so the backend logic is testable without touching
// the real desktop. The real implementation is darwinNative.ts (koffi + the Objective-C runtime).
// Screens are addressed by their index in NSScreen.screens, read afresh on every call.
export interface DarwinNative {
  // NSScreen.screens.count.
  screenCount(): number;
  // [NSWorkspace desktopImageURLForScreen:] as a file path, or null when unknown or not a file URL.
  desktopImagePath(screen: number): string | null;
  // [NSWorkspace setDesktopImageURL:forScreen:options:error:] with Fill: scale proportionally up or
  // down, clipping allowed. Changes the active Space of that screen only.
  setDesktopImage(screen: number, imagePath: string): DarwinSetResult;
}

// code/message come from the NSError the call returned; code -1 means the screen was gone.
export type DarwinSetResult = { ok: true } | { ok: false; code: number; message: string };
