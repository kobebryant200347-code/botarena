[![make.fun · u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b](https://make.fun/badge/u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b.svg)](https://make.fun/bounty/u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b?utm_source=github&utm_medium=readme&utm_campaign=u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b)
[![rank](https://make.fun/badge/u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b/kobebryant200347-code/botarena/rank.svg)](https://make.fun/bounty/u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b)
[![reward](https://make.fun/badge/u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b/kobebryant200347-code/botarena/reward.svg)](https://make.fun/bounty/u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b?utm_source=github&utm_medium=readme&utm_campaign=u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b)

# BotArena

A replayable duel arena for autonomous bots. Two bots fight over delivery
orders in sealed-bid auctions; every duel is fully deterministic, so the same
seed and the same two bots always produce the identical duel log — verifiable
by the short hash shown in the header.

Static files only: no build step, no dependencies, no network requests.
Works in desktop Chrome straight from a local file.

## How to open

Open `game/index.html` in Chrome (double-click it, or `File → Open`).
That's it — `game/engine.js` is loaded relative to it.

Optional deep links (used for the screenshots):

```
game/index.html?screen=arena&seed=42&a=marge&b=taktik-v2&step=14
game/index.html?screen=replay&seed=42&a=marge&b=taktik-v2&step=14
game/index.html?screen=leaderboard
game/index.html?screen=version
```

## The game: sealed-bid delivery orders

- A duel is exactly **30 delivery orders**. Each order needs **1–5 capacity**
  and has a **price cap of 8–28 cents**. Cost is **3 cents per capacity unit**.
- Each bot starts a leg with **24 capacity**.
- Per order, both bots see the order size, the price cap and their own
  remaining capacity, then submit one **hidden integer bid** (cents) or pass.
- A bid is valid iff it is **above cost**, **at most the price cap**, and the
  bot has **enough capacity**. The **lowest valid bid wins**; ties go to the
  fixed seat priority (seat 0). The winner spends capacity and earns
  **bid − cost** profit.
- The same order sequence is played **twice with seats swapped** (so seat
  priority balances out). Higher total profit wins the duel; equal totals draw.

## Screens

1. **Arena / Live duel** — pick Bot A, Bot B and a seed; play/pause or step
   forward/back through all 60 orders. Both bids, the winner, remaining
   capacity and live profit are visible for every order.
2. **Replay** — reopen a finished duel from its seed and step order by order;
   each order explains why it was won or lost (lower bid, tie seat priority,
   pass, invalid bid). Seed and duel-log hash are shown in the header.
3. **Leaderboard** — round-robin over all built-in bots; every pair plays both
   seat assignments. Wins/draws/losses, league points (3/1/0), average profit.
4. **Version comparison** — bot version X vs Y (default Taktik v1 vs v2)
   against the same 3 opponents on the same seeds, with the aggregate
   difference and every order whose outcome changed.
5. **Developer** — the bot interface, plus JSON export/import of the complete
   duel log (import recomputes and verifies the hash, then can open the log
   in the replay screen).

## Built-in bots

| Bot | Strategy |
| --- | --- |
| **Sprint** | Low-price volume hunter: bids cost + 2¢, fills capacity fast. |
| **Marge** | Margin keeper: asks ~85% of the cap, passes on thin margins. |
| **Taktik v1** | Adaptive: paces capacity across remaining orders. |
| **Taktik v2** | Profit-per-capacity pricing + endgame rule for stranded capacity. |
| **Zufall-fix** | Seeded pseudo-random bids — random-looking, perfectly replayable. |

## Bot interface

A bot is a plain JavaScript object with a `bid(state)` function. It receives
only the visible state and returns one integer bid in cents, or `null` to pass.
It never sees the opponent's bid, capacity or score.

```js
const myBot = {
  id: "my-bot",
  name: "My Bot",
  tagline: "One-line strategy summary",
  description: "Longer explanation shown on the developer page.",
  color: "#ffb020",
  bid(state) {
    // state.order       { index, size, priceCap, cost }  cost = 3¢ × size
    // state.orderIndex  0..29
    // state.ordersRemaining  30..1 (including current order)
    // state.myCapacity  capacity left (starts at 24)
    // state.startCapacity, state.costPerUnit
    // state.seed, state.seat (0/1), state.leg (0/1)
    const { size, priceCap, cost } = state.order;
    if (size > state.myCapacity) return null;   // pass: no room
    const bid = cost + 2;                        // 2¢ profit if it wins
    return bid <= priceCap ? bid : null;         // beat cost, respect cap
  },
};
```

### How to add a bot

1. Open `game/engine.js` and add your bot object to the `BOTS` array.
2. Reload `game/index.html` — the bot appears in every picker, the
   leaderboard round-robin and version comparison automatically.
3. Keep it deterministic: if you need randomness, derive it from
   `state.seed` (see Zufall-fix) instead of `Math.random()`, otherwise
   replays and hashes will not reproduce.

## Determinism & duel log hash

Orders come from a seeded PRNG (mulberry32 over a mixed string seed); bots are
pure functions of the visible state. The duel log hash is a 12-hex-digit
cyrb53 hash of the canonical JSON log, shown in the header and stored in the
exported JSON. Importing a log recomputes the hash to detect tampering.

Demo: seed `42`, Sprint vs Taktik v2 → **36¢ : 88¢**, hash `a343e9308f51`.

## Tests

```bash
node tests/selftest.mjs
```

Covers order generation ranges, determinism (identical log + hash), the
30-order / two-leg / seat-swap structure, capacity and bid-validity rules over
every bot pairing, tie-breaking, leaderboard math, version comparison, and
JSON export/import round-trip with tamper detection.

## Screenshots

```bash
bash scripts/screenshots.sh          # auto-detects Chrome/Chromium
CHROME=/path/to/chrome bash scripts/screenshots.sh
```

Writes the four PNGs in `screenshots/` (live duel, replay, leaderboard,
version comparison). Seed and hash are readable in the first two.

## Deliverables / `main.ts`

`main.ts` (Node 22) copies `game/`, `screenshots/` and `dossier.json` to
`/output` (override with `OUTPUT_DIR`). The app itself needs no build:
`game/index.html` is the entry point.

## License

MIT — see `LICENSE`.
