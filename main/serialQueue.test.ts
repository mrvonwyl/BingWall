import { describe, expect, it } from 'vitest';
import { createSerialQueue } from './serialQueue.js';

describe('createSerialQueue', () => {
  it('starts each task only once the one queued before it has settled', async () => {
    const enqueue = createSerialQueue();
    const events: string[] = [];
    let finishFirst!: () => void;

    const first = enqueue(async () => {
      events.push('first started');
      await new Promise<void>((resolve) => {
        finishFirst = resolve;
      });
      events.push('first done');
      return 1;
    });
    const second = enqueue(async () => {
      events.push('second started');
      return 2;
    });

    await Promise.resolve();
    expect(events).toEqual(['first started']);
    finishFirst();

    await expect(Promise.all([first, second])).resolves.toEqual([1, 2]);
    expect(events).toEqual(['first started', 'first done', 'second started']);
  });

  it('rejects only the task that failed and still runs the ones after it', async () => {
    const enqueue = createSerialQueue();

    const failing = enqueue(async () => {
      throw new Error('disk full');
    });
    const next = enqueue(async () => 'ran');

    await expect(failing).rejects.toThrow('disk full');
    await expect(next).resolves.toBe('ran');
  });

  it('keeps separate queues independent', async () => {
    const blocked = createSerialQueue();
    const free = createSerialQueue();
    void blocked(() => new Promise(() => undefined));

    await expect(free(async () => 'ran')).resolves.toBe('ran');
  });
});
