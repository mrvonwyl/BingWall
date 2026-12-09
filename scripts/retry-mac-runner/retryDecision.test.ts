import { describe, expect, it } from 'vitest';
import type { JobSnapshot } from './retryDecision.models.ts';
import { decideRetry } from './retryDecision.ts';

const NOT_ACQUIRED = 'The job was not acquired by Runner of type hosted even after multiple attempts';

function job(name: string, conclusion: string, runnerName: string | null = 'GitHub Actions 1', annotations: string[] = []): JobSnapshot {
  return { name, conclusion, runnerName, annotations };
}

function notAcquired(name: string): JobSnapshot {
  return job(name, 'cancelled', null, [
    NOT_ACQUIRED,
    'Due to capacity constraints, jobs targeting macOS arm64 runners may experience longer queue times.',
  ]);
}

// The Release run of 2026-12-08: build-mac never got a runner, so publish was skipped.
const releaseJobs = [job('version', 'success'), job('build-windows', 'success'), notAcquired('build-mac'), job('publish', 'skipped', null)];

describe('decideRetry', () => {
  it('retries a Release run whose mac build never got a runner', () => {
    const decision = decideRetry({ attempt: 1, jobs: releaseJobs });
    expect(decision.retry).toBe(true);
    expect(decision.reason).not.toBe('');
  });

  it('retries the same run again on its second attempt', () => {
    expect(decideRetry({ attempt: 2, jobs: releaseJobs }).retry).toBe(true);
  });

  it('stops after two retries', () => {
    const decision = decideRetry({ attempt: 3, jobs: releaseJobs });
    expect(decision.retry).toBe(false);
    expect(decision.reason).not.toBe('');
  });

  it('retries a CI run whose macOS job never got a runner', () => {
    const jobs = [job('verify (windows-latest)', 'success'), notAcquired('verify (macos-latest)')];
    expect(decideRetry({ attempt: 1, jobs }).retry).toBe(true);
  });

  it('does not retry a run with a failing test', () => {
    const jobs = [job('verify (windows-latest)', 'success'), job('verify (macos-latest)', 'failure')];
    const decision = decideRetry({ attempt: 1, jobs });
    expect(decision.retry).toBe(false);
    expect(decision.reason).not.toBe('');
  });

  it('does not retry when a job failed for real alongside a job that never got a runner', () => {
    const jobs = [job('verify (windows-latest)', 'failure'), notAcquired('verify (macos-latest)')];
    expect(decideRetry({ attempt: 1, jobs }).retry).toBe(false);
  });

  it('does not retry a job cancelled while it had a runner', () => {
    const jobs = [job('verify (windows-latest)', 'success'), job('verify (macos-latest)', 'cancelled', 'GitHub Actions 7', [NOT_ACQUIRED])];
    expect(decideRetry({ attempt: 1, jobs }).retry).toBe(false);
  });

  it('does not retry a job cancelled before it got a runner for another reason', () => {
    const jobs = [job('verify (windows-latest)', 'success'), job('verify (macos-latest)', 'cancelled', null, ['The operation was canceled.'])];
    expect(decideRetry({ attempt: 1, jobs }).retry).toBe(false);
  });

  it('does not retry a Release run that skipped every job because it started off main', () => {
    const jobs = ['version', 'build-windows', 'build-mac', 'publish'].map((name) => job(name, 'skipped', null));
    const decision = decideRetry({ attempt: 1, jobs });
    expect(decision.retry).toBe(false);
    expect(decision.reason).not.toBe('');
  });
});
