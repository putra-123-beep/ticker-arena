# Ticker Arena — Play the Market in 60 Seconds

A 60-second trading duel built for **MagicBlock Solana Blitz v11 ("Play the Market")**.

Start with 10,000 play-USDC, trade six tickers against three rival bots, and brace for
mid-round **market shocks fired by MagicBlock VRF** — verifiable randomness that no player
and no house can predict or forge. Your best score settles into an on-chain arena account
on Solana devnet, so a leaderboard entry is a transaction anyone can audit.

**Play:** https://putra-123-beep.github.io/ticker-arena/
**Program (devnet):** [`CP1Pfe71wboM1BBwhx9YFb5PhmCz4zhZEGWRVf1QfbCZ`](https://explorer.solana.com/address/CP1Pfe71wboM1BBwhx9YFb5PhmCz4zhZEGWRVf1QfbCZ?cluster=devnet)

No wallet is needed to play. Connect Phantom (devnet) to fire real on-chain VRF shocks
and settle scores. Play money only — no real assets, ever.

## Why this needs MagicBlock

Entertainment-finance games live or die on two things: **speed** and **fair randomness**.

- **Speed feel:** prices tick every 250 ms in the client, the same real-time feel
  Ephemeral Rollups give delegated accounts on-chain. The in-app "MagicBlock live check"
  panel probes the Solana base layer vs the Asia/US Ephemeral Rollup endpoints and the
  Magic Router's delegation status for the VRF queue, straight from your browser.
- **Fair randomness:** the one event that decides rounds — a 3–14% shock to a random
  ticker — is requested from MagicBlock's Solana VRF. Our Anchor program CPIs into the
  VRF program; the oracle answers through a signed callback that only the VRF program
  identity can invoke (`#[vrf_callback]`). Asset, direction and magnitude are derived
  from the verified bytes with rules shared byte-for-byte between Rust and JS
  (`shockFromBytes` in `engine.js` ≡ `callback_shock` in `lib.rs`), so every client
  replaying the callback transaction sees the identical shock.

## How a round works

1. **Trade** — buy/sell six fictional tickers (WIZ, ORB, NOVA, KITE, PXL, ZEN) in
   $100–MAX sizes. Momentum makes trends readable; cash is safe but never wins.
2. **Shock** — hit *Fire VRF shock* (10 s cooldown). With a wallet connected this sends
   `request_shock` on devnet and waits for the oracle callback to land in your arena
   account; without one it uses local demo randomness, clearly labelled.
3. **Beat the bots** — Momentum Mia, Dip-Buyer Dan and Random Rex race you on equity.
4. **Settle** — `settle_round` records rounds played and best final equity in your
   arena PDA (`seeds = ["arena", player]`).

## Architecture

```
index.html / styles.css   static UI, no build step
engine.js                 pure game engine (market, trades, shock rules) — unit-tested
app.js                    game loop, bots, chart, wallet, VRF + settle txs, ER probes
programs/ticker-arena/    Anchor program (initialize / request_shock /
                          callback_shock / settle_round)
tests/engine.test.js      node:test suite, incl. Rust↔JS shock-rule parity
scripts/devnet-smoke.mjs  end-to-end devnet check: init → VRF shock → callback → settle
```

The frontend talks to Solana with plain `@solana/web3.js` instructions (Anchor
discriminators computed in-browser), so there is no build pipeline between this repo
and the live demo — GitHub Pages serves it as-is.

## Run locally

```bash
npm test          # engine unit tests
npm run serve     # http://localhost:8080
```

## Build & deploy the program

```bash
cargo build-sbf   # or: anchor build
solana program deploy target/deploy/ticker_arena.so \
  --program-id <program-keypair.json> --url devnet
node scripts/devnet-smoke.mjs <payer-keypair.json>
```

Dependencies are pinned to the versions in MagicBlock's official examples:
`anchor-lang 1.0.2`, `ephemeral-rollups-sdk 0.16.2` (features `anchor`, `vrf`).

## On-chain proof (devnet)

- Deploy: [tx 4A374SVx…](https://explorer.solana.com/tx/4A374SVxqjQn8dyJqLiwotW7nUNG8uCFR15sZXgkL3HMRtDszV7cnPkeGsoVEYhXGbpFPmr855EghCP8PzEnHt63?cluster=devnet)
- `request_shock` → MagicBlock VRF callback landed (shock #2: NOVA +13%):
  [tx 4BYcvfym…](https://explorer.solana.com/tx/4BYcvfymqyAK2QTKEQkMNdJWadQq8x6qh5dGgAB4qXyehnYqTggjoqCgYU5rYK9bMEYZgAyvRKnEhBH2GrKqpkWJ?cluster=devnet)
- `settle_round` recorded best score 12,345:
  [tx Pc2xeKDd…](https://explorer.solana.com/tx/Pc2xeKDdH7yrJPnJZTTGmuLEELzUWpSj4uzBW5xdhESvUgBxAUC65ywojjBzGwTUzMae5GEoyjJwJMWuBVeAsrk?cluster=devnet)
- Reproduce anytime: `node scripts/devnet-smoke.mjs <devnet-keypair.json>`
- Devnet rent is fronted by a pooled-rent lease (0tx draft) until 2027-01-03;
  the binary is verified on-chain against the uploaded SHA-256.

## Honest scope

- Tickers are fictional and prices are simulated client-side; the on-chain parts are
  the VRF shock and score settlement, which are the parts that must not be fakeable.
- Devnet only. No mainnet, no real tokens, no custody.
- Next steps if this grows: delegate the arena account to an Ephemeral Rollup so
  every trade (not just shocks) settles at rollup speed, session keys for
  prompt-free trading, and a shared on-chain leaderboard account.

## License

MIT
