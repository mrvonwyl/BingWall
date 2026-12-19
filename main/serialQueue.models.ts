// Runs `task` once every task queued before it has settled, and settles like it.
export type SerialQueue = <T>(task: () => Promise<T>) => Promise<T>;
