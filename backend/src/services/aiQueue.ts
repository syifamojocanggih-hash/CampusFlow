import { AppError } from "../lib/response.ts";

export interface QueueExecutionMeta {
  queuePosition: number;
  queuedWaitMs: number;
  activeAtStart: number;
}

interface PendingWaiter {
  resolve: () => void;
  reject: (err: Error) => void;
}

/**
 * Antrean FIFO ringan in-memory (tanpa Redis) untuk membatasi inferensi AI paralel
 * agar HuggingFace ZeroGPU tidak langsung menerima badai request serentak.
 *
 * Trade-off arsitektur:
 * - Cocok untuk MVP 1 instance Node.js (puluhan–ratusan pengguna) dengan overhead < 0.1 ms.
 * - Tidak berbagi state lintas proses/replica jika backend di-scale horizontal; saat melebihi
 *   1 instance di masa depan, antrean perlu dipindah ke Redis/BullMQ.
 */
export class InMemoryConcurrencyQueue {
  private readonly maxConcurrent: number;
  private readonly maxQueueSize: number;
  private activeCount = 0;
  private readonly waiters: PendingWaiter[] = [];

  constructor(maxConcurrent = 2, maxQueueSize = 20) {
    this.maxConcurrent = Math.max(1, maxConcurrent);
    this.maxQueueSize = Math.max(1, maxQueueSize);
  }

  async run<T>(task: (meta: QueueExecutionMeta) => Promise<T>): Promise<T> {
    const enqueuedAt = Date.now();
    let queuePosition = 0;

    if (this.activeCount >= this.maxConcurrent) {
      if (this.waiters.length >= this.maxQueueSize) {
        throw new AppError(
          503,
          "AI_QUEUE_FULL",
          `Antrean AI Coach sedang penuh (${this.waiters.length} pengguna menunggu). Coba lagi dalam beberapa detik.`,
          { retryAfterSec: 5, queueDepth: this.waiters.length }
        );
      }
      queuePosition = this.waiters.length + 1;
      await new Promise<void>((resolve, reject) => {
        this.waiters.push({ resolve, reject });
      });
    }

    const queuedWaitMs = Date.now() - enqueuedAt;
    const activeAtStart = this.activeCount;
    this.activeCount += 1;
    try {
      return await task({ queuePosition, queuedWaitMs, activeAtStart });
    } finally {
      this.activeCount -= 1;
      const next = this.waiters.shift();
      if (next) {
        next.resolve();
      }
    }
  }

  getSnapshot() {
    return {
      maxConcurrent: this.maxConcurrent,
      maxQueueSize: this.maxQueueSize,
      active: this.activeCount,
      waiting: this.waiters.length,
    };
  }

  reset(): void {
    this.activeCount = 0;
    while (this.waiters.length > 0) {
      const waiter = this.waiters.shift();
      waiter?.reject(new Error("AI queue reset"));
    }
  }
}

export const aiInferenceQueue = new InMemoryConcurrencyQueue(
  Number(process.env.AI_MAX_CONCURRENT) || 2,
  Number(process.env.AI_MAX_QUEUE_SIZE) || 24
);
