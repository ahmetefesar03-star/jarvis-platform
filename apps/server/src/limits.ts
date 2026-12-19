/**
 * Basit hız sınırı (her Worker örneği kendi belleğinde tutar; kaba ama ücretsiz).
 * Cihaz başına dakikada N istek; eşleştirme denemelerinde IP başına daha sıkı.
 */
const buckets = new Map<string, { n: number; reset: number }>();

export function allow(key: string, perMinute: number, now = Date.now()): boolean {
  const b = buckets.get(key);
  if (!b || now >= b.reset) {
    buckets.set(key, { n: 1, reset: now + 60_000 });
    if (buckets.size > 5000) for (const [k, v] of buckets) if (now >= v.reset) buckets.delete(k);
    return true;
  }
  if (b.n >= perMinute) return false;
  b.n++;
  return true;
}

export function _resetLimits() { buckets.clear(); }
