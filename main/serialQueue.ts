import type { SerialQueue } from './serialQueue.models.js';

// One task at a time, in the order they were queued. A task that rejects doesn't stop the ones after it.
export function createSerialQueue(): SerialQueue {
  let tail: Promise<unknown> = Promise.resolve();
  return (task) => {
    const run = tail.then(task);
    tail = run.catch(() => undefined);
    return run;
  };
}
