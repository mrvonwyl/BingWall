import type { JobSnapshot, RetryDecision, RunSnapshot } from './retryDecision.models.ts';

// The first attempt plus at most two retries.
const MAX_ATTEMPTS = 3;
const NOT_ACQUIRED = 'was not acquired by Runner';

// Cancelled by GitHub because no runner ever picked it up: nothing in the job ran.
function neverGotRunner(job: JobSnapshot): boolean {
  return job.conclusion === 'cancelled' && !job.runnerName && job.annotations.some((message) => message.includes(NOT_ACQUIRED));
}

export function decideRetry(run: RunSnapshot): RetryDecision {
  if (run.attempt >= MAX_ATTEMPTS) {
    return { retry: false, reason: `Attempt ${run.attempt} already used up the ${MAX_ATTEMPTS - 1} automatic retries.` };
  }
  const realFailure = run.jobs.find((job) => !neverGotRunner(job) && job.conclusion !== 'success' && job.conclusion !== 'skipped');
  if (realFailure) {
    return { retry: false, reason: `Job "${realFailure.name}" ended as ${realFailure.conclusion} for a reason other than never getting a runner.` };
  }
  const stranded = run.jobs.filter(neverGotRunner).map((job) => `"${job.name}"`);
  if (stranded.length === 0) {
    return { retry: false, reason: 'No job was cancelled for never getting a runner.' };
  }
  return { retry: true, reason: `${stranded.join(', ')} never got a runner and every other job succeeded or was skipped.` };
}
