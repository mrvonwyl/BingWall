// What the retry decision needs to know about a finished workflow run, gathered from the GitHub API.
export interface RunSnapshot {
  // run_attempt of the finished run: 1 for the first attempt, 2 after one re-run, and so on.
  attempt: number;
  jobs: JobSnapshot[];
}

export interface JobSnapshot {
  name: string;
  conclusion: 'success' | 'failure' | 'cancelled' | 'skipped' | string;
  // Empty or null when no runner ever picked the job up.
  runnerName: string | null;
  // Annotation messages of the job's check run.
  annotations: string[];
}

export type RetryDecision = { retry: true; reason: string } | { retry: false; reason: string };
