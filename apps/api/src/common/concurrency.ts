import { ApiError } from './http/api-error';

interface QueueEntry {
  resolve: () => void;
  reject: (reason?: unknown) => void;
  cleanup?: () => void;
}

export class Semaphore {
  private active = 0;
  private readonly queue: QueueEntry[] = [];

  constructor(
    private readonly maxConcurrency: number,
    private readonly maxQueueSize = Infinity,
  ) {
    if (!Number.isInteger(maxConcurrency) || maxConcurrency < 1) {
      throw new RangeError('maxConcurrency must be a positive integer.');
    }
    if (
      maxQueueSize !== Infinity &&
      (!Number.isInteger(maxQueueSize) || maxQueueSize < 0)
    ) {
      throw new RangeError(
        'maxQueueSize must be a non-negative integer or Infinity.',
      );
    }
  }

  private acquire(signal?: AbortSignal): Promise<void> {
    if (signal?.aborted) {
      return Promise.reject(
        new ApiError(503, 'SERVICE_UNAVAILABLE', 'Request was cancelled.'),
      );
    }
    if (this.active < this.maxConcurrency) {
      this.active += 1;
      return Promise.resolve();
    }
    if (this.queue.length >= this.maxQueueSize) {
      return Promise.reject(
        new ApiError(
          503,
          'SERVICE_UNAVAILABLE',
          'Server is busy processing requests. Please try again shortly.',
        ),
      );
    }
    return new Promise((resolve, reject) => {
      const entry: QueueEntry = { resolve, reject };
      if (signal) {
        const onAbort = () => {
          const idx = this.queue.indexOf(entry);
          if (idx !== -1) this.queue.splice(idx, 1);
          reject(
            new ApiError(503, 'SERVICE_UNAVAILABLE', 'Request was cancelled.'),
          );
        };
        signal.addEventListener('abort', onAbort, { once: true });
        entry.cleanup = () => signal.removeEventListener('abort', onAbort);
      }
      this.queue.push(entry);
    });
  }

  private release(): void {
    const next = this.queue.shift();
    if (next) {
      next.cleanup?.();
      next.resolve();
    } else {
      this.active = Math.max(0, this.active - 1);
    }
  }

  async run<T>(
    task: () => Promise<T>,
    options?: { signal?: AbortSignal },
  ): Promise<T> {
    await this.acquire(options?.signal);
    try {
      return await task();
    } finally {
      this.release();
    }
  }
}
