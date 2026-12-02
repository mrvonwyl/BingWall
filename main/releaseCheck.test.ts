import { describe, expect, it, vi } from 'vitest';
import { findAvailableUpdate } from './releaseCheck.js';

const LATEST_URL = 'https://api.github.com/repos/mrvonwyl/BingWall/releases/latest';

function fetchReturning(body: unknown, status = 200) {
  return vi.fn(async (_url: string) => ({
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
    arrayBuffer: async () => new ArrayBuffer(0),
  }));
}

const release = (tag: string) => ({ tag_name: tag, html_url: `https://github.com/mrvonwyl/BingWall/releases/tag/${tag}` });

describe('findAvailableUpdate', () => {
  it('offers the latest GitHub release when it is newer than the running app', async () => {
    const fetchImpl = fetchReturning(release('v1.2.0'));

    const update = await findAvailableUpdate({ currentVersion: '1.1.0', fetchImpl, logError: vi.fn() });

    expect(fetchImpl).toHaveBeenCalledWith(LATEST_URL);
    expect(update).toEqual({ version: '1.2.0', url: 'https://github.com/mrvonwyl/BingWall/releases/tag/v1.2.0' });
  });

  it.each([
    ['the same version', 'v1.10.0'],
    ['an older version, compared numerically', 'v1.9.3'],
    ['an older major version', 'v0.20.0'],
  ])('offers nothing when the latest release is %s', async (_case, tag) => {
    const update = await findAvailableUpdate({ currentVersion: '1.10.0', fetchImpl: fetchReturning(release(tag)), logError: vi.fn() });

    expect(update).toBeNull();
  });

  it('compares numerically, so 1.10.0 is newer than 1.9.0', async () => {
    const update = await findAvailableUpdate({ currentVersion: '1.9.0', fetchImpl: fetchReturning(release('v1.10.0')), logError: vi.fn() });

    expect(update?.version).toBe('1.10.0');
  });

  it.each([
    ['an HTTP error', fetchReturning({ message: 'rate limited' }, 403)],
    ['a tag that is not a version', fetchReturning(release('nightly'))],
    ['a body without the fields', fetchReturning({})],
    ['a network failure', vi.fn(async () => Promise.reject(new Error('offline')))],
  ])('logs and offers nothing on %s', async (_case, fetchImpl) => {
    const logError = vi.fn();

    const update = await findAvailableUpdate({ currentVersion: '1.1.0', fetchImpl, logError });

    expect(update).toBeNull();
    expect(logError).toHaveBeenCalledTimes(1);
  });
});
