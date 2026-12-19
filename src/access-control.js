import { timingSafeEqual } from 'node:crypto';

export function matchesAccessCode(candidate, expectedCode) {
  if (
    typeof candidate !== 'string' ||
    typeof expectedCode !== 'string' ||
    expectedCode.length === 0
  ) {
    return false;
  }

  const expected = Buffer.from(expectedCode);
  const supplied = Buffer.from(candidate);

  return supplied.length === expected.length &&
    timingSafeEqual(supplied, expected);
}

export function createAuthRateLimiter({
  maxAttempts = 5,
  windowMs = 15 * 60 * 1000,
  now = () => Date.now(),
} = {}) {
  const failures = new Map();

  function registerFailedAttempt(address) {
    const current = now();
    let entry = failures.get(address);

    if (!entry || current - entry.startedAt >= windowMs) {
      entry = { startedAt: current, count: 0 };
    }

    entry.count++;
    failures.set(address, entry);
    return entry.count;
  }

  function isRateLimited(address) {
    const entry = failures.get(address);

    if (!entry) return false;

    if (now() - entry.startedAt >= windowMs) {
      failures.delete(address);
      return false;
    }

    return entry.count >= maxAttempts;
  }

  function clear(address) {
    failures.delete(address);
  }

  return { registerFailedAttempt, isRateLimited, clear };
}
