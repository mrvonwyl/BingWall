import { execFileSync } from 'node:child_process';
import type { JobSnapshot, RunSnapshot } from './retryDecision.models.ts';
import { decideRetry } from './retryDecision.ts';
import type { ApiAnnotation, ApiJob, ApiJobs, ApiRun } from './retryMacRunner.models.ts';

// Run by the "Retry macOS runner" workflow when a Release or CI run fails: re-runs the run's failed
// jobs when the only thing wrong is a job that never got a runner. Needs `gh` signed in (GH_TOKEN)
// and the repository from GH_REPO or the current checkout.
// Usage: node --experimental-strip-types scripts/retry-mac-runner/retryMacRunner.ts <run-id>

function gh(args: string[]): string {
  return execFileSync('gh', args, { encoding: 'utf-8', stdio: ['ignore', 'pipe', 'inherit'] });
}

function ghApi<T>(path: string): T {
  return JSON.parse(gh(['api', path])) as T;
}

// Annotations hang off the job's check run; only cancelled jobs need them.
function annotationsOf(job: ApiJob): string[] {
  if (job.conclusion !== 'cancelled') {
    return [];
  }
  const checkRunPath = new URL(job.check_run_url).pathname;
  return ghApi<ApiAnnotation[]>(`${checkRunPath}/annotations`).map((annotation) => annotation.message);
}

function gather(runId: string): RunSnapshot {
  const run = ghApi<ApiRun>(`repos/{owner}/{repo}/actions/runs/${runId}`);
  const { jobs } = ghApi<ApiJobs>(`repos/{owner}/{repo}/actions/runs/${runId}/attempts/${run.run_attempt}/jobs?per_page=100`);
  return {
    attempt: run.run_attempt,
    jobs: jobs.map(
      (job): JobSnapshot => ({
        name: job.name,
        conclusion: job.conclusion ?? '',
        runnerName: job.runner_name || null,
        annotations: annotationsOf(job),
      }),
    ),
  };
}

const runId = process.argv[2];
if (!runId || !/^\d+$/.test(runId)) {
  console.error('Usage: retryMacRunner.ts <run-id>');
  process.exit(2);
}

const decision = decideRetry(gather(runId));
console.log(`${decision.retry ? 'Retrying' : 'Not retrying'} run ${runId}: ${decision.reason}`);
if (decision.retry) {
  gh(['run', 'rerun', runId, '--failed']);
}
