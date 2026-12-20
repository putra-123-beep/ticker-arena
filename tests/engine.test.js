const { test } = require("node:test");
const assert = require("node:assert/strict");
const E = require("../engine.js");

test("shock derivation matches the Rust callback rules", () => {
  // asset = b[0] % 6, up = b[1] % 2 == 0, bps = 300 + (b[2] % 12) * 100
  assert.deepEqual(E.shockFromBytes([7, 4, 5]), { asset: 1, up: true, magnitudeBps: 800 });
  assert.deepEqual(E.shockFromBytes([12, 3, 11]), { asset: 0, up: false, magnitudeBps: 1400 });
  assert.deepEqual(E.shockFromBytes([5, 0, 0]), { asset: 5, up: true, magnitudeBps: 300 });
  assert.throws(() => E.shockFromBytes([1, 2]));
});

test("applyShock moves price by exactly the derived magnitude", () => {
  const s = E.createState(E.mulberry32(42));
  const before = s.prices[2];
  E.applyShock(s, { asset: 2, up: true, magnitudeBps: 1000 });
  assert.ok(Math.abs(s.prices[2] - before * 1.1) < 1e-9);
  E.applyShock(s, { asset: 2, up: false, magnitudeBps: 500 });
  assert.ok(Math.abs(s.prices[2] - before * 1.1 * 0.95) < 1e-9);
  assert.equal(s.shocks.length, 2);
});

test("buy then sell round-trip conserves cash at flat price", () => {
  const s = E.createState(E.mulberry32(7));
  const fill = E.trade(s, 0, "buy", 1000);
  assert.ok(fill && fill.cash === 1000);
  assert.equal(Math.round(E.equity(s)), E.START_CASH);
  const out = E.trade(s, 0, "sell", 100000); // capped at position value
  assert.ok(out && Math.abs(out.cash - 1000) < 1e-6);
  assert.equal(s.positions[0].qty, 0);
  assert.ok(Math.abs(s.cash - E.START_CASH) < 1e-6);
});

test("trades respect cash and position limits", () => {
  const s = E.createState(E.mulberry32(9));
  assert.equal(E.trade(s, 1, "sell", 500), null); // nothing to sell
  const fill = E.trade(s, 1, "buy", 999999); // capped at cash
  assert.equal(fill.cash, E.START_CASH);
  assert.equal(s.cash, 0);
  assert.equal(E.trade(s, 2, "buy", 100), null); // no cash left
});

test("market ticks keep prices positive and history bounded", () => {
  const rng = E.mulberry32(123);
  const s = E.createState(rng);
  for (let i = 0; i < 2000; i++) E.tickMarket(s, rng);
  for (const p of s.prices) assert.ok(p > 0 && Number.isFinite(p));
  for (const h of s.history) assert.ok(h.length <= 240);
});

test("seeded rounds are deterministic", () => {
  const run = () => {
    const rng = E.mulberry32(2026);
    const s = E.createState(rng);
    for (let i = 0; i < 240; i++) E.tickMarket(s, rng);
    return s.prices.map((p) => p.toFixed(6)).join(",");
  };
  assert.equal(run(), run());
});

test("grades follow return bands", () => {
  assert.equal(E.grade(12000), "S");
  assert.equal(E.grade(10900), "A");
  assert.equal(E.grade(10400), "B");
  assert.equal(E.grade(10000), "C");
  assert.equal(E.grade(9700), "D");
  assert.equal(E.grade(9000), "F");
});
