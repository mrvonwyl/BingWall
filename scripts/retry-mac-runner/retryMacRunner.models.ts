// The parts of GitHub's REST API responses snapshotRun reads.
export interface ApiJob {
  name: string;
  conclusion: string | null;
  runner_name: string | null;
  check_run_url: string;
}

export interface ApiJobs {
  jobs: ApiJob[];
}

export interface ApiAnnotation {
  message: string;
}
