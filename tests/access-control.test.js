import test from 'node:test';
import assert from 'node:assert/strict';

import {
  matchesAccessCode,
  createAuthRateLimiter,
} from '../src/access-control.js';

test('accepts the correct access code', () => {
  assert.equal(matchesAccessCode('ocean-2026', 'ocean-2026'), true);
});

test('rejects an incorrect access code', () => {
  assert.equal(matchesAccessCode('wrong-code', 'ocean-2026'), false);
});

test('rejects empty and invalid access codes', () => {
  assert.equal(matchesAccessCode('', 'ocean-2026'), false);
  assert.equal(matchesAccessCode('ocean-2026', ''), false);
  assert.equal(matchesAccessCode(null, 'ocean-2026'), false);
  assert.equal(matchesAccessCode('ocean-2026', null), false);
});

test('rate-limits an address after five failed attempts', () => {
  const limiter = createAuthRateLimiter();

  for (let i = 0; i < 4; i++) {
    limiter.registerFailedAttempt('client-a');
    assert.equal(limiter.isRateLimited('client-a'), false);
  }

  limiter.registerFailedAttempt('client-a');
  assert.equal(limiter.isRateLimited('client-a'), true);
});

test('resets failed attempts after the time window', () => {
  let currentTime = 1000;

  const limiter = createAuthRateLimiter({
    maxAttempts: 5,
    windowMs: 900000,
    now: () => currentTime,
  });

  for (let i = 0; i < 5; i++) {
    limiter.registerFailedAttempt('client-a');
  }

  assert.equal(limiter.isRateLimited('client-a'), true);

  currentTime += 900000;

  assert.equal(limiter.isRateLimited('client-a'), false);
});

test('tracks different addresses independently', () => {
  const limiter = createAuthRateLimiter();

  for (let i = 0; i < 5; i++) {
    limiter.registerFailedAttempt('client-a');
  }

  assert.equal(limiter.isRateLimited('client-a'), true);
  assert.equal(limiter.isRateLimited('client-b'), false);
});

test('clears failed attempts after successful authorization', () => {
  const limiter = createAuthRateLimiter();

  for (let i = 0; i < 5; i++) {
    limiter.registerFailedAttempt('client-a');
  }

  assert.equal(limiter.isRateLimited('client-a'), true);

  limiter.clear('client-a');

  assert.equal(limiter.isRateLimited('client-a'), false);
});
