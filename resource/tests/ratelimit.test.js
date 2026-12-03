'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { RateLimiter } = require('./helpers');

test('kapasite dolunca reddeder, zamanla dolar', () => {
    let t = 0;
    const rl = new RateLimiter({ capacity: 3, refillPerSecond: 1, now: () => t });
    assert.equal(rl.take('a'), true);
    assert.equal(rl.take('a'), true);
    assert.equal(rl.take('a'), true);
    assert.equal(rl.take('a'), false);
    assert.equal(rl.take('b'), true, 'anahtarlar birbirinden bağımsız');
    t = 1;
    assert.equal(rl.take('a'), true);
    assert.equal(rl.take('a'), false);
});

test('anahtar sınırı belleği korur', () => {
    let t = 0;
    const rl = new RateLimiter({ capacity: 2, refillPerSecond: 0.001, maxKeys: 100, now: () => t });
    for (let i = 0; i < 1000; i++) rl.take(`ip${i}`);
    assert.ok(rl.buckets.size <= 100);
});

test('sweep dolu kovaları siler', () => {
    let t = 0;
    const rl = new RateLimiter({ capacity: 2, refillPerSecond: 1, now: () => t });
    rl.take('a');
    t = 10;
    rl.sweep();
    assert.equal(rl.buckets.size, 0);
});
