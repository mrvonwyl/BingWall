import type { ApplierBackend, ApplierCapabilities, ApplierError, BackendApplyResult } from '../applier.models.js';
import type { DarwinNative } from './darwin.models.js';

// macOS ApplierBackend: NSWorkspace's desktop image, set on every screen with Fill. It only reaches
// the active Space of each screen; main re-applies on a Space switch so the others catch up.

const CAPABILITIES: ApplierCapabilities = {
  backend: 'darwin-nsworkspace',
  perMonitor: true,
  coversAllWorkspaces: false,
  persistsWithoutApp: true,
};

export function createDarwinBackend(native: DarwinNative): ApplierBackend {
  // The path of the previous apply, if any.
  let lastRequested: string | null = null;

  return {
    async apply(imagePath): Promise<BackendApplyResult> {
      // macOS reports a new desktop image only about 100 ms after it was set, so "already showing"
      // is trusted only when the previous request was for the same image too.
      const mayAlreadyShow = lastRequested === null || lastRequested === imagePath;
      lastRequested = imagePath;
      let failure: ApplierError | null = null;
      const count = native.screenCount();
      for (let screen = 0; screen < count; screen++) {
        // Re-setting the same image is skipped: it is the common case on a Space switch.
        if (mayAlreadyShow && native.desktopImagePath(screen) === imagePath) {
          continue;
        }
        // A failing screen doesn't stop the others; the first failure is reported.
        const result = native.setDesktopImage(screen, imagePath);
        if (!result.ok && !failure) {
          failure = {
            kind: 'error',
            error: 'os-rejected',
            code: result.code,
            message: `macOS rejected the wallpaper for screen ${screen + 1} (${result.message})`,
          };
        }
      }
      return failure ?? { kind: 'applied' };
    },
    capabilities: () => CAPABILITIES,
  };
}
