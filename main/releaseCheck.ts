import type { AvailableUpdate } from './trayMenu.models.js';
import type { ReleaseCheckDeps } from './releaseCheck.models.js';

const LATEST_RELEASE_URL = 'https://api.github.com/repos/mrvonwyl/BingWall/releases/latest';
const VERSION_PATTERN = /^v?(\d+)\.(\d+)\.(\d+)$/;

// macOS can't auto-update an unsigned app, so it only looks for a newer GitHub release to offer as a
// download. Any failure is logged and offers nothing; the next hourly check tries again.
export async function findAvailableUpdate({ currentVersion, fetchImpl, logError }: ReleaseCheckDeps): Promise<AvailableUpdate | null> {
  try {
    const response = await fetchImpl(LATEST_RELEASE_URL);
    if (!response.ok) {
      throw new Error(`HTTP ${response.status}`);
    }
    const release = (await response.json()) as Record<string, unknown>;
    const latest = typeof release.tag_name === 'string' ? parseVersion(release.tag_name) : null;
    const current = parseVersion(currentVersion);
    if (!latest || !current || typeof release.html_url !== 'string') {
      throw new Error(`unexpected release ${JSON.stringify(release.tag_name)} for app version ${currentVersion}`);
    }
    return isNewer(latest, current) ? { version: latest.join('.'), url: release.html_url } : null;
  } catch (error) {
    logError('BingWall: release check failed', error);
    return null;
  }
}

function parseVersion(text: string): number[] | null {
  const match = VERSION_PATTERN.exec(text);
  return match ? match.slice(1).map(Number) : null;
}

function isNewer(candidate: number[], current: number[]): boolean {
  for (let part = 0; part < candidate.length; part++) {
    if (candidate[part] !== current[part]) {
      return candidate[part] > current[part];
    }
  }
  return false;
}
