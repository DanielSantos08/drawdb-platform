import { RateLimitExceededError } from "../../domain/errors.js";

interface Bucket {
  timestamps: number[];
}

export class InMemoryRateLimiter {
  private readonly buckets = new Map<string, Bucket>();

  constructor(
    private readonly maxRequests: number,
    private readonly windowMs: number,
  ) {}

  consumeOrThrow(key: string, now = Date.now()): void {
    const cutoff = now - this.windowMs;
    const existing = this.buckets.get(key);
    const validTimestamps = (existing?.timestamps ?? []).filter(
      (ts) => ts > cutoff,
    );

    if (validTimestamps.length >= this.maxRequests) {
      const oldest = validTimestamps[0]!;
      const retryAfterSeconds = Math.max(
        1,
        Math.ceil((oldest + this.windowMs - now) / 1000),
      );
      throw new RateLimitExceededError(retryAfterSeconds);
    }

    validTimestamps.push(now);
    this.buckets.set(key, { timestamps: validTimestamps });

    // Periodic lazy cleanup to prevent unbounded growth
    if (this.buckets.size > 5000) {
      for (const [k, b] of this.buckets) {
        if (b.timestamps.every((t) => t <= cutoff)) {
          this.buckets.delete(k);
        }
      }
    }
  }
}
