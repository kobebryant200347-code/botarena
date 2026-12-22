// BotArena automated self-tests. Run: node tests/selftest.mjs
import { createRequire } from "node:module";
import assert from "node:assert/strict";

const require = createRequire(import.meta.url);
const BA = require("../game/engine.js");

let passed = 0;
function check(name, fn) {
  fn();
  passed++;
  console.log("ok -", name);
}

// 1. Order generation: exactly 30, size 1-5, cap 8-28, cost = 3*size
check("30 orders with size 1-5 and price cap 8-28", () => {
  for (const seed of ["42", "101", "hello", "2026"]) {
    const orders = BA.generateOrders(seed);
    assert.equal(orders.length, 30);
    for (const o of orders) {
      assert.ok(o.size >= 1 && o.size <= 5, `size ${o.size}`);
      assert.ok(o.priceCap >= 8 && o.priceCap <= 28, `cap ${o.priceCap}`);
      assert.equal(o.cost, o.size * 3);
    }
  }
});

// 2. Determinism: same seed + same bots => identical log and hash
check("determinism: identical log + hash for same seed/bots", () => {
  const a = BA.runDuel("42", "sprint", "taktik-v2");
  const b = BA.runDuel("42", "sprint", "taktik-v2");
  assert.equal(JSON.stringify(a), JSON.stringify(b));
  assert.equal(a.hash, b.hash);
  assert.match(a.hash, /^[0-9a-f]{12}$/);
  const c = BA.runDuel("43", "sprint", "taktik-v2");
  assert.notEqual(c.hash, a.hash);
});

// 3. Duel structure: 2 legs, same orders, seats swapped
check("two legs, same order sequence, seats swapped", () => {
  const log = BA.runDuel("7", "marge", "zufall-fix");
  assert.equal(log.legs.length, 2);
  assert.deepEqual(log.legs[0].seats, ["marge", "zufall-fix"]);
  assert.deepEqual(log.legs[1].seats, ["zufall-fix", "marge"]);
  for (let i = 0; i < 30; i++) {
    assert.deepEqual(log.legs[0].entries[i].order, log.legs[1].entries[i].order);
  }
});

// 4. Capacity & bid rules across many duels
check("capacity never negative; winning bids valid; profit = bid - cost", () => {
  for (const seed of ["1", "2", "3", "42", "99", "2026", "x"]) {
    for (const a of BA.BOTS) {
      for (const b of BA.BOTS) {
        if (a.id === b.id) continue;
        const log = BA.runDuel(seed, a.id, b.id);
        for (const leg of log.legs) {
          const spent = [0, 0];
          for (const e of leg.entries) {
            assert.ok(e.capacitiesAfter[0] >= 0 && e.capacitiesAfter[1] >= 0);
            if (e.winnerSeat !== null) {
              const w = e.bids[e.winnerSeat];
              assert.equal(w.valid, true);
              assert.ok(w.bid > e.order.cost && w.bid <= e.order.priceCap);
              assert.equal(e.profit, w.bid - e.order.cost);
              spent[e.winnerSeat] += e.order.size;
              // lowest valid bid wins; tie -> seat 0
              const other = e.bids[1 - e.winnerSeat];
              if (other.valid) {
                assert.ok(w.bid < other.bid || (w.bid === other.bid && e.winnerSeat === 0));
              }
            } else {
              assert.equal(e.profit, 0);
              assert.ok(!e.bids[0].valid && !e.bids[1].valid);
            }
          }
          assert.equal(leg.capacitiesLeft[0], 24 - spent[0]);
          assert.equal(leg.capacitiesLeft[1], 24 - spent[1]);
        }
        // totals = sum of leg profits per bot
        assert.equal(log.totals.a, log.legs[0].profits[0] + log.legs[1].profits[1]);
        assert.equal(log.totals.b, log.legs[0].profits[1] + log.legs[1].profits[0]);
        assert.equal(
          log.result,
          log.totals.a === log.totals.b ? "draw" : log.totals.a > log.totals.b ? "A" : "B"
        );
      }
    }
  }
});

// 5. Bid validation unit checks
check("validateBid enforces cost/cap/capacity/integer rules", () => {
  const order = { size: 2, priceCap: 20, cost: 6 };
  assert.equal(BA.validateBid(null, order, 24).valid, false);
  assert.equal(BA.validateBid(6, order, 24).valid, false); // not above cost
  assert.equal(BA.validateBid(21, order, 24).valid, false); // above cap
  assert.equal(BA.validateBid(10, order, 1).valid, false); // capacity
  assert.equal(BA.validateBid(10.5, order, 24).valid, false); // integer only
  assert.equal(BA.validateBid(10, order, 24).valid, true);
});

// 6. At least 4 built-in bots, all deterministic
check(">=4 built-in bots incl. Sprint/Marge/Taktik/Zufall-fix", () => {
  const names = BA.BOTS.map((b) => b.name);
  assert.ok(BA.BOTS.length >= 4);
  for (const n of ["Sprint", "Marge", "Zufall-fix"]) assert.ok(names.includes(n), n);
  assert.ok(names.some((n) => n.startsWith("Taktik")));
});

// 7. Leaderboard math: played/W/D/L/points/average consistent
check("leaderboard round-robin math (3/1/0, averages)", () => {
  const lb = BA.runLeaderboard("2026");
  const n = BA.BOTS.length;
  assert.equal(lb.duels.length, (n * (n - 1)) / 2);
  let totalPoints = 0;
  for (const r of lb.rows) {
    assert.equal(r.played, n - 1);
    assert.equal(r.wins + r.draws + r.losses, r.played);
    assert.equal(r.points, r.wins * 3 + r.draws);
    assert.ok(Math.abs(r.avgProfit - r.totalProfit / r.played) < 1e-9);
    totalPoints += r.points;
  }
  const decisive = lb.duels.filter((d) => d.result !== "draw").length;
  const draws = lb.duels.length - decisive;
  assert.equal(totalPoints, decisive * 3 + draws * 2);
  // sorted by points desc
  for (let i = 1; i < lb.rows.length; i++) assert.ok(lb.rows[i - 1].points >= lb.rows[i].points);
  // deterministic
  assert.deepEqual(BA.runLeaderboard("2026").rows, lb.rows);
});

// 8. Version comparison: same opponents/seeds, changed orders consistent
check("version comparison vs same 3 opponents and seeds", () => {
  const cmp = BA.compareVersions("taktik-v1", "taktik-v2", ["sprint", "marge", "zufall-fix"], ["101", "202", "303"]);
  assert.equal(cmp.perOpponent.length, 3);
  for (const row of cmp.perOpponent) assert.equal(row.matches.length, 3);
  const games = 9;
  assert.equal(cmp.aggregate.x.wins + cmp.aggregate.x.draws + cmp.aggregate.x.losses, games);
  assert.equal(cmp.aggregate.y.wins + cmp.aggregate.y.draws + cmp.aggregate.y.losses, games);
  for (const c of cmp.changedOrders) {
    assert.ok(c.x.won !== c.y.won || c.x.profit !== c.y.profit);
    assert.ok(c.orderIndex >= 0 && c.orderIndex < 30);
  }
});

// 9. JSON export/import round-trip + tamper detection
check("JSON export/import round-trip and hash tamper detection", () => {
  const log = BA.runDuel("42", "sprint", "taktik-v2");
  const text = BA.exportLog(log);
  const res = BA.importLog(text);
  assert.equal(res.hashMatches, true);
  assert.deepEqual(res.log, log);
  const tampered = JSON.parse(text);
  tampered.totals.a += 100;
  assert.equal(BA.importLog(JSON.stringify(tampered)).hashMatches, false);
  assert.throws(() => BA.importLog('{"format":"nope"}'));
});

console.log(`\nAll ${passed} self-tests passed.`);
const demo = BA.runDuel("42", "sprint", "taktik-v2");
console.log(`Demo duel seed 42 Sprint vs Taktik v2: ${demo.totals.a}¢ : ${demo.totals.b}¢, hash ${demo.hash}`);
