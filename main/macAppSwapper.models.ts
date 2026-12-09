// A Mac release BingWall can update itself to: its version and its Mac app `.zip`.
export type MacRelease = {
  version: string;
  zipUrl: string;
};

// macOS: replaces the running BingWall.app with a newer one. The updates module decides when; the swapper
// only does the file work.
export type MacAppSwapper = {
  // False when BingWall can't replace its own app: its folder isn't writable, or it runs from a mounted
  // disk image or a translocated path.
  canReplaceApp: () => Promise<boolean>;
  // Downloads the release's `.zip` and unpacks it into a staging folder, checking that the unpacked app is
  // that version. On failure it removes the staged files and rejects.
  stage: (release: MacRelease) => Promise<void>;
  // Starts a detached helper that waits for BingWall to exit, then swaps the staged app in, reopening it
  // when `relaunch`. Doesn't quit BingWall itself. Resolves once the helper is running; rejects when it
  // couldn't be started.
  swapOnExit: (options: SwapOptions) => Promise<void>;
};

export type SwapOptions = {
  // Reopen BingWall after the swap (Restart to update), or not (install on quit).
  relaunch: boolean;
};

export type MacAppSwapperDeps = {
  // The running app's bundle, e.g. /Applications/BingWall.app.
  appBundlePath: string;
  // Where a new version is downloaded and unpacked; removed and recreated for each one.
  stagingFolder: string;
  // The swap helper script shipped with the app.
  helperScriptPath: string;
  // The running app's process, which the helper waits for to exit.
  pid: number;
  // Where the helper writes what it did, replaced on each swap.
  helperLogPath: string;
};
