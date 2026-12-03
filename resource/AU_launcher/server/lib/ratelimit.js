'use strict';
// Anahtar başına basit token bucket. Bellek şişmesin diye boş kovalar düzenli silinir.

class RateLimiter {
    /**
     * @param {{ capacity: number, refillPerSecond: number, maxKeys?: number, now?: () => number }} options
     */
    constructor({ capacity, refillPerSecond, maxKeys = 50000, now }) {
        this.capacity = capacity;
        this.refillPerSecond = refillPerSecond;
        this.maxKeys = maxKeys;
        this.now = now || (() => Date.now() / 1000);
        this.buckets = new Map();
    }

    take(key) {
        const now = this.now();
        let bucket = this.buckets.get(key);
        if (!bucket) {
            if (this.buckets.size >= this.maxKeys) this.sweep(true);
            bucket = { tokens: this.capacity, updated: now };
            this.buckets.set(key, bucket);
        } else {
            bucket.tokens = Math.min(this.capacity, bucket.tokens + (now - bucket.updated) * this.refillPerSecond);
            bucket.updated = now;
        }
        if (bucket.tokens < 1) return false;
        bucket.tokens -= 1;
        return true;
    }

    // Dolmuş kovaları sil; force ise (anahtar sınırı) en eski yarıyı da at.
    sweep(force = false) {
        const now = this.now();
        for (const [key, bucket] of this.buckets) {
            const tokens = bucket.tokens + (now - bucket.updated) * this.refillPerSecond;
            if (tokens >= this.capacity) this.buckets.delete(key);
        }
        if (force && this.buckets.size >= this.maxKeys) {
            const drop = Math.ceil(this.buckets.size / 2);
            let i = 0;
            for (const key of this.buckets.keys()) {
                if (i++ >= drop) break;
                this.buckets.delete(key);
            }
        }
    }
}

module.exports = { RateLimiter };
