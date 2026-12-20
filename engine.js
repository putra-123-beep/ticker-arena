// Ticker Arena — pure game engine (no DOM, unit-testable in Node and browser).
// The same shock-derivation rules are mirrored in the Anchor program
// (programs/ticker-arena/src/lib.rs) so a MagicBlock VRF callback and the
// local demo mode produce identical market shocks from the same 32 bytes.
(function (global) {
  "use strict";

  var ASSETS = [
    { sym: "WIZ", name: "Wizardio", color: "#a78bfa", start: 42.0, vol: 0.011 },
    { sym: "ORB", name: "Orbital", color: "#38bdf8", start: 18.5, vol: 0.014 },
    { sym: "NOVA", name: "Nova Labs", color: "#fbbf24", start: 96.0, vol: 0.009 },
    { sym: "KITE", name: "Kite Pay", color: "#34d399", start: 7.25, vol: 0.018 },
    { sym: "PXL", name: "PixelWorks", color: "#f472b6", start: 12.8, vol: 0.016 },
    { sym: "ZEN", name: "Zenith", color: "#e2e8f0", start: 210.0, vol: 0.007 },
  ];

  var ROUND_SECONDS = 60;
  var START_CASH = 10000;

  function createState(rng) {
    rng = rng || Math.random;
    return {
      cash: START_CASH,
      positions: ASSETS.map(function () { return { qty: 0, avg: 0 }; }),
      prices: ASSETS.map(function (a) { return a.start * (0.92 + rng() * 0.16); }),
      history: ASSETS.map(function () { return []; }),
      momentum: ASSETS.map(function () { return 0; }),
      trades: 0,
      realized: 0,
      tick: 0,
      shocks: [],
    };
  }

  // One market tick (~250 ms of game time). Geometric random walk with
  // decaying momentum so trends are readable and tradeable, not pure noise.
  function tickMarket(state, rng) {
    rng = rng || Math.random;
    state.tick += 1;
    for (var i = 0; i < ASSETS.length; i++) {
      var shock = (rng() * 2 - 1) * ASSETS[i].vol;
      state.momentum[i] = state.momentum[i] * 0.92 + shock * 0.35;
      var drift = state.momentum[i] + shock * 0.65;
      state.prices[i] = Math.max(0.05, state.prices[i] * (1 + drift));
      state.history[i].push(state.prices[i]);
      if (state.history[i].length > 240) state.history[i].shift();
    }
    return state;
  }

  // Derive a market shock from 32 VRF bytes. MUST match the Rust callback:
  // asset = b[0] % 6, up = b[1] % 2 == 0, magnitude_bps = 300 + (b[2] % 12) * 100
  // (i.e. a 3%..14% jump), momentum kick signed the same way.
  function shockFromBytes(bytes) {
    if (!bytes || bytes.length < 3) throw new Error("need at least 3 random bytes");
    var asset = bytes[0] % ASSETS.length;
    var up = bytes[1] % 2 === 0;
    var magnitudeBps = 300 + (bytes[2] % 12) * 100;
    return { asset: asset, up: up, magnitudeBps: magnitudeBps };
  }

  function applyShock(state, shock) {
    var pct = (shock.magnitudeBps / 10000) * (shock.up ? 1 : -1);
    state.prices[shock.asset] = Math.max(0.05, state.prices[shock.asset] * (1 + pct));
    state.momentum[shock.asset] += pct * 0.45;
    state.shocks.push({
      tick: state.tick, asset: shock.asset, up: shock.up,
      magnitudeBps: shock.magnitudeBps,
    });
    return state;
  }

  // Buy/sell by cash amount (buy) or fraction of position value (sell uses
  // amount as cash target too, capped at position value). Returns fill or null.
  function trade(state, assetIdx, side, amount) {
    var price = state.prices[assetIdx];
    var pos = state.positions[assetIdx];
    if (!(amount > 0) || !(price > 0)) return null;
    if (side === "buy") {
      var spend = Math.min(amount, state.cash);
      if (spend < 1) return null;
      var qty = spend / price;
      pos.avg = pos.qty > 0 ? (pos.avg * pos.qty + spend) / (pos.qty + qty) : price;
      pos.qty += qty;
      state.cash -= spend;
      state.trades += 1;
      return { side: side, asset: assetIdx, qty: qty, price: price, cash: spend };
    }
    if (side === "sell") {
      var value = pos.qty * price;
      var take = Math.min(amount, value);
      if (take < 1 || pos.qty <= 0) return null;
      var sellQty = take / price;
      state.realized += (price - pos.avg) * sellQty;
      pos.qty -= sellQty;
      if (pos.qty < 1e-9) { pos.qty = 0; pos.avg = 0; }
      state.cash += take;
      state.trades += 1;
      return { side: side, asset: assetIdx, qty: sellQty, price: price, cash: take };
    }
    return null;
  }

  function equity(state) {
    var total = state.cash;
    for (var i = 0; i < ASSETS.length; i++) {
      total += state.positions[i].qty * state.prices[i];
    }
    return total;
  }

  function grade(finalEquity) {
    var ret = (finalEquity - START_CASH) / START_CASH;
    if (ret >= 0.15) return "S";
    if (ret >= 0.08) return "A";
    if (ret >= 0.03) return "B";
    if (ret >= 0) return "C";
    if (ret >= -0.05) return "D";
    return "F";
  }

  // Deterministic RNG for tests / seeded demo rounds.
  function mulberry32(seed) {
    var a = seed >>> 0;
    return function () {
      a |= 0; a = (a + 0x6d2b79f5) | 0;
      var t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  var api = {
    ASSETS: ASSETS, ROUND_SECONDS: ROUND_SECONDS, START_CASH: START_CASH,
    createState: createState, tickMarket: tickMarket,
    shockFromBytes: shockFromBytes, applyShock: applyShock,
    trade: trade, equity: equity, grade: grade, mulberry32: mulberry32,
  };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  global.TickerArena = api;
})(typeof window !== "undefined" ? window : globalThis);
