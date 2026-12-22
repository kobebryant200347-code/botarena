/*
 * BotArena engine — deterministic sealed-bid delivery-order duels.
 * No network, no dependencies. Works in the browser (global `BotArena`)
 * and in Node (CommonJS export) for the automated self-tests.
 *
 * Rules (from the bounty brief):
 *  - A duel is exactly 30 delivery orders.
 *  - Each order needs 1-5 capacity and has a price cap of 8-28 cents.
 *  - Each bot starts a leg with 24 capacity.
 *  - Per order both bots see the order size, the price cap and their own
 *    remaining capacity, then submit one hidden integer bid (cents) or pass.
 *  - A bid is valid iff bid > cost (3 cents per capacity unit),
 *    bid <= price cap, and the bot has enough capacity.
 *  - The lowest valid bid wins; ties go to the fixed seat priority
 *    (seat 0). The winner spends capacity and earns bid - cost.
 *  - The same order sequence is played twice with seats swapped.
 *    Higher total profit wins the duel; equal totals are a draw.
 */
(function (global) {
  "use strict";

  var ORDERS_PER_LEG = 30;
  var START_CAPACITY = 24;
  var COST_PER_UNIT = 3;

  /* ---------- deterministic RNG ---------- */

  // String/integer seed -> 32-bit integer (xmur3-style mixing).
  function seedToInt(seed) {
    var s = String(seed);
    var h = 1779033703 ^ s.length;
    for (var i = 0; i < s.length; i++) {
      h = Math.imul(h ^ s.charCodeAt(i), 3432918353);
      h = (h << 13) | (h >>> 19);
    }
    h = Math.imul(h ^ (h >>> 16), 2246822507);
    h = Math.imul(h ^ (h >>> 13), 3266489909);
    return (h ^ (h >>> 16)) >>> 0;
  }

  // mulberry32: small, fast, fully deterministic PRNG.
  function mulberry32(a) {
    return function () {
      a |= 0;
      a = (a + 0x6d2b79f5) | 0;
      var t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function rngFor(seed, salt) {
    return mulberry32(seedToInt(String(seed) + "::" + (salt || "")));
  }

  /* ---------- orders ---------- */

  function generateOrders(seed) {
    var rng = rngFor(seed, "orders");
    var orders = [];
    for (var i = 0; i < ORDERS_PER_LEG; i++) {
      var size = 1 + Math.floor(rng() * 5); // 1..5 capacity
      // Price cap 8..28 cents: cost plus a varying margin, so most orders
      // are biddable but the profit on offer differs; a few are duds.
      var margin = 2 + Math.floor(rng() * (5 + size * 3));
      var cap = size * COST_PER_UNIT + margin;
      if (rng() < 0.08) cap = 8 + Math.floor(rng() * 4); // dud order
      cap = Math.max(8, Math.min(28, cap));
      orders.push({ index: i, size: size, priceCap: cap, cost: size * COST_PER_UNIT });
    }
    return orders;
  }

  /* ---------- bots ----------
   * Bot interface: bid(state) -> integer cents | null (pass)
   * state = {
   *   order: { index, size, priceCap, cost },
   *   orderIndex, ordersRemaining (including current),
   *   myCapacity, startCapacity, costPerUnit, seed, seat
   * }
   * Bots only see what the brief allows: order size, price cap and their
   * own remaining capacity (plus public duel progress). They never see
   * the opponent's bid, capacity or score.
   */

  function clampBid(state, target) {
    var o = state.order;
    if (o.size > state.myCapacity) return null;
    var bid = Math.round(target);
    if (bid <= o.cost) bid = o.cost + 1;
    if (bid > o.priceCap) return null; // cannot bid profitably under the cap
    return bid;
  }

  var BOTS = [
    {
      id: "sprint",
      name: "Sprint",
      tagline: "Low-price volume hunter",
      description:
        "Bids just above cost to win as many orders as possible. Fills its 24 capacity fast, then watches.",
      color: "#ffb020",
      bid: function (state) {
        return clampBid(state, state.order.cost + 2);
      },
    },
    {
      id: "marge",
      name: "Marge",
      tagline: "Margin keeper",
      description:
        "Only bids when the margin is fat: asks roughly 85% of the price cap and passes on thin orders.",
      color: "#37d99a",
      bid: function (state) {
        var o = state.order;
        if (o.priceCap - o.cost < 4) return null; // margin too thin
        return clampBid(state, Math.max(o.cost + 3, Math.floor(o.priceCap * 0.85)));
      },
    },
    {
      id: "taktik-v1",
      name: "Taktik v1",
      tagline: "Adaptive, conservative",
      description:
        "Paces capacity across the remaining orders: bids mid-range early, protects capacity when it runs low relative to the orders left.",
      color: "#4da3ff",
      bid: function (state) {
        var o = state.order;
        var pace = state.myCapacity / Math.max(1, state.ordersRemaining); // capacity per remaining order
        if (pace < 0.55 && o.size >= 4) return null; // save room for smaller orders
        var marginShare = pace > 1.1 ? 0.35 : 0.6; // rich in capacity -> bid keener
        return clampBid(state, o.cost + Math.max(1, Math.round((o.priceCap - o.cost) * marginShare)));
      },
    },
    {
      id: "taktik-v2",
      name: "Taktik v2",
      tagline: "Adaptive, profit-per-capacity",
      description:
        "Taktik v1 plus profit-per-capacity pricing and an endgame rule: it prices keener only when capacity would otherwise be stranded after order 30.",
      color: "#b07bff",
      bid: function (state) {
        var o = state.order;
        var pace = state.myCapacity / Math.max(1, state.ordersRemaining);
        var late = state.ordersRemaining <= 8;
        if (!late && pace < 0.55 && o.size >= 4) return null;
        var marginShare = late ? 0.5 : pace > 1.1 ? 0.55 : 0.68;
        // In the endgame, never leave capacity stranded: take any profit.
        if (late && state.myCapacity >= o.size && o.priceCap > o.cost) {
          return clampBid(state, o.cost + Math.max(1, Math.round((o.priceCap - o.cost) * marginShare)));
        }
        return clampBid(state, o.cost + Math.max(1, Math.round((o.priceCap - o.cost) * marginShare)));
      },
    },
    {
      id: "zufall-fix",
      name: "Zufall-fix",
      tagline: "Seeded pseudo-random",
      description:
        "Draws its bid from a PRNG seeded by (duel seed, seat, order index), so it is random-looking but perfectly replayable.",
      color: "#ff6b81",
      bid: function (state) {
        var o = state.order;
        var rng = rngFor(state.seed, "zufall:" + state.seat + ":" + o.index);
        if (rng() < 0.18) return null; // sometimes sits out
        var span = o.priceCap - o.cost;
        if (span < 1) return null;
        return clampBid(state, o.cost + 1 + Math.floor(rng() * span));
      },
    },
  ];

  function botById(id) {
    for (var i = 0; i < BOTS.length; i++) if (BOTS[i].id === id) return BOTS[i];
    return null;
  }

  /* ---------- bid validation & explanation ---------- */

  function validateBid(bid, order, capacity) {
    if (bid === null || bid === undefined) return { valid: false, reason: "pass" };
    if (!Number.isInteger(bid)) return { valid: false, reason: "not an integer bid" };
    if (order.size > capacity)
      return { valid: false, reason: "not enough capacity (" + capacity + " left, needs " + order.size + ")" };
    if (bid <= order.cost)
      return { valid: false, reason: "bid " + bid + "¢ is not above cost " + order.cost + "¢" };
    if (bid > order.priceCap)
      return { valid: false, reason: "bid " + bid + "¢ exceeds price cap " + order.priceCap + "¢" };
    return { valid: true, reason: "valid" };
  }

  function explainEntry(entry, nameSeat0, nameSeat1) {
    var a = entry.bids[0];
    var b = entry.bids[1];
    function fmt(x) {
      return x.bid === null ? "pass" : x.bid + "¢";
    }
    if (!a.valid && !b.valid)
      return (
        "No winner: neither bot placed a valid bid (" + nameSeat0 + ": " + fmt(a) +
        (a.reason === "pass" ? "" : ", " + a.reason) + "; " + nameSeat1 + ": " + fmt(b) +
        (b.reason === "pass" ? "" : ", " + b.reason) + ")."
      );
    if (a.valid && !b.valid)
      return nameSeat0 + " wins unopposed at " + fmt(a) + " — " + nameSeat1 + " bid " + fmt(b) + " (" + b.reason + ").";
    if (!a.valid && b.valid)
      return nameSeat1 + " wins unopposed at " + fmt(b) + " — " + nameSeat0 + " bid " + fmt(a) + " (" + a.reason + ").";
    if (a.bid === b.bid)
      return (
        "Tie at " + a.bid + "¢: fixed seat priority gives the order to seat 0 (" + nameSeat0 + ")."
      );
    var winner = entry.winnerSeat === 0 ? nameSeat0 : nameSeat1;
    var loser = entry.winnerSeat === 0 ? nameSeat1 : nameSeat0;
    return (
      winner + " wins with the lower valid bid " + entry.bids[entry.winnerSeat].bid +
      "¢ against " + loser + "'s " + entry.bids[1 - entry.winnerSeat].bid + "¢."
    );
  }

  /* ---------- duel simulation ---------- */

  function playLeg(seed, orders, seatBots, legIndex) {
    var capacities = [START_CAPACITY, START_CAPACITY];
    var profits = [0, 0];
    var entries = [];
    for (var i = 0; i < orders.length; i++) {
      var order = orders[i];
      var bids = [];
      for (var seat = 0; seat < 2; seat++) {
        var state = {
          order: { index: order.index, size: order.size, priceCap: order.priceCap, cost: order.cost },
          orderIndex: i,
          ordersRemaining: orders.length - i,
          myCapacity: capacities[seat],
          startCapacity: START_CAPACITY,
          costPerUnit: COST_PER_UNIT,
          seed: seed,
          seat: seat,
          leg: legIndex,
        };
        var raw = seatBots[seat].bid(state);
        var bid = raw === undefined ? null : raw;
        var v = validateBid(bid, order, capacities[seat]);
        bids.push({ botId: seatBots[seat].id, bid: bid, valid: v.valid, reason: v.reason });
      }
      var winnerSeat = null;
      if (bids[0].valid && bids[1].valid) winnerSeat = bids[0].bid <= bids[1].bid ? 0 : 1; // tie -> seat 0
      else if (bids[0].valid) winnerSeat = 0;
      else if (bids[1].valid) winnerSeat = 1;

      var profit = 0;
      if (winnerSeat !== null) {
        profit = bids[winnerSeat].bid - order.cost;
        capacities[winnerSeat] -= order.size;
        profits[winnerSeat] += profit;
      }
      entries.push({
        leg: legIndex,
        orderIndex: i,
        order: { size: order.size, priceCap: order.priceCap, cost: order.cost },
        bids: bids,
        winnerSeat: winnerSeat,
        winnerBotId: winnerSeat === null ? null : seatBots[winnerSeat].id,
        profit: profit,
        capacitiesAfter: capacities.slice(),
        profitsAfter: profits.slice(),
      });
    }
    return {
      leg: legIndex,
      seats: [seatBots[0].id, seatBots[1].id],
      entries: entries,
      profits: profits,
      capacitiesLeft: capacities,
    };
  }

  function runDuel(seed, botIdA, botIdB) {
    var botA = botById(botIdA);
    var botB = botById(botIdB);
    if (!botA || !botB) throw new Error("Unknown bot: " + botIdA + " / " + botIdB);
    var orders = generateOrders(seed);
    var leg1 = playLeg(seed, orders, [botA, botB], 0);
    var leg2 = playLeg(seed, orders, [botB, botA], 1); // seats swapped, same orders
    var totalA = leg1.profits[0] + leg2.profits[1];
    var totalB = leg1.profits[1] + leg2.profits[0];
    var log = {
      format: "botarena-duel-log",
      version: 1,
      seed: String(seed),
      bots: [botA.id, botB.id],
      orders: orders,
      legs: [leg1, leg2],
      totals: { a: totalA, b: totalB },
      winnerBotId: totalA === totalB ? null : totalA > totalB ? botA.id : botB.id,
      result: totalA === totalB ? "draw" : totalA > totalB ? "A" : "B",
    };
    log.hash = duelHash(log);
    return log;
  }

  /* ---------- canonical hash ---------- */

  function canonical(value) {
    if (value === null || typeof value !== "object") return JSON.stringify(value);
    if (Array.isArray(value)) return "[" + value.map(canonical).join(",") + "]";
    var keys = Object.keys(value)
      .filter(function (k) { return k !== "hash"; })
      .sort();
    return "{" + keys.map(function (k) { return JSON.stringify(k) + ":" + canonical(value[k]); }).join(",") + "}";
  }

  // cyrb53 -> short readable hash, e.g. "9f3ac21b07e4"
  function duelHash(log) {
    var str = canonical(log);
    var h1 = 0xdeadbeef;
    var h2 = 0x41c6ce57;
    for (var i = 0; i < str.length; i++) {
      var ch = str.charCodeAt(i);
      h1 = Math.imul(h1 ^ ch, 2654435761);
      h2 = Math.imul(h2 ^ ch, 1597334677);
    }
    h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
    h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
    var hex = (h2 >>> 0).toString(16).padStart(8, "0") + (h1 >>> 0).toString(16).padStart(8, "0");
    return hex.slice(0, 12);
  }

  /* ---------- leaderboard (round robin) ---------- */

  function runLeaderboard(seed) {
    var table = {};
    BOTS.forEach(function (b) {
      table[b.id] = { botId: b.id, name: b.name, played: 0, wins: 0, draws: 0, losses: 0, points: 0, totalProfit: 0 };
    });
    var duels = [];
    for (var i = 0; i < BOTS.length; i++) {
      for (var j = i + 1; j < BOTS.length; j++) {
        var duelSeed = String(seed) + ":" + BOTS[i].id + "-vs-" + BOTS[j].id;
        var log = runDuel(duelSeed, BOTS[i].id, BOTS[j].id);
        duels.push(log);
        var ra = table[BOTS[i].id];
        var rb = table[BOTS[j].id];
        ra.played++; rb.played++;
        ra.totalProfit += log.totals.a;
        rb.totalProfit += log.totals.b;
        if (log.result === "draw") {
          ra.draws++; rb.draws++; ra.points += 1; rb.points += 1;
        } else if (log.result === "A") {
          ra.wins++; rb.losses++; ra.points += 3;
        } else {
          rb.wins++; ra.losses++; rb.points += 3;
        }
      }
    }
    var rows = Object.keys(table).map(function (id) {
      var r = table[id];
      r.avgProfit = r.played ? r.totalProfit / r.played : 0;
      return r;
    });
    rows.sort(function (x, y) {
      return y.points - x.points || y.avgProfit - x.avgProfit || y.wins - x.wins || x.name.localeCompare(y.name);
    });
    return { seed: String(seed), rows: rows, duels: duels };
  }

  /* ---------- version comparison ---------- */

  function compareVersions(versionX, versionY, opponentIds, seeds) {
    var perOpponent = [];
    var changedOrders = [];
    var agg = {
      x: { wins: 0, draws: 0, losses: 0, profit: 0 },
      y: { wins: 0, draws: 0, losses: 0, profit: 0 },
    };
    opponentIds.forEach(function (oppId) {
      var row = { opponentId: oppId, matches: [] };
      seeds.forEach(function (seed) {
        var logX = runDuel(seed, versionX, oppId);
        var logY = runDuel(seed, versionY, oppId);
        row.matches.push({ seed: String(seed), x: logX, y: logY });
        [["x", logX], ["y", logY]].forEach(function (pair) {
          var a = agg[pair[0]];
          var log = pair[1];
          a.profit += log.totals.a;
          if (log.result === "draw") a.draws++;
          else if (log.result === "A") a.wins++;
          else a.losses++;
        });
        // Orders whose outcome changed between the two versions.
        for (var leg = 0; leg < 2; leg++) {
          for (var i = 0; i < ORDERS_PER_LEG; i++) {
            var ex = logX.legs[leg].entries[i];
            var ey = logY.legs[leg].entries[i];
            var xWon = ex.winnerBotId === versionX;
            var yWon = ey.winnerBotId === versionY;
            var xProfit = xWon ? ex.profit : 0;
            var yProfit = yWon ? ey.profit : 0;
            if (xWon !== yWon || xProfit !== yProfit) {
              changedOrders.push({
                opponentId: oppId,
                seed: String(seed),
                leg: leg + 1,
                orderIndex: i,
                order: ex.order,
                x: { won: xWon, profit: xProfit, winnerBotId: ex.winnerBotId },
                y: { won: yWon, profit: yProfit, winnerBotId: ey.winnerBotId },
              });
            }
          }
        }
      });
      perOpponent.push(row);
    });
    return {
      versionX: versionX,
      versionY: versionY,
      opponentIds: opponentIds.slice(),
      seeds: seeds.map(String),
      perOpponent: perOpponent,
      changedOrders: changedOrders,
      aggregate: agg,
    };
  }

  /* ---------- export / import ---------- */

  function exportLog(log) {
    return JSON.stringify(log, null, 2);
  }

  function importLog(text) {
    var log = JSON.parse(text);
    if (!log || log.format !== "botarena-duel-log") throw new Error("Not a BotArena duel log.");
    if (!Array.isArray(log.orders) || log.orders.length !== ORDERS_PER_LEG)
      throw new Error("Duel log must contain exactly " + ORDERS_PER_LEG + " orders.");
    if (!Array.isArray(log.legs) || log.legs.length !== 2) throw new Error("Duel log must contain 2 legs.");
    var recomputed = duelHash(log);
    return { log: log, hashMatches: recomputed === log.hash, recomputedHash: recomputed };
  }

  var api = {
    ORDERS_PER_LEG: ORDERS_PER_LEG,
    START_CAPACITY: START_CAPACITY,
    COST_PER_UNIT: COST_PER_UNIT,
    BOTS: BOTS,
    botById: botById,
    generateOrders: generateOrders,
    validateBid: validateBid,
    explainEntry: explainEntry,
    runDuel: runDuel,
    duelHash: duelHash,
    runLeaderboard: runLeaderboard,
    compareVersions: compareVersions,
    exportLog: exportLog,
    importLog: importLog,
  };

  if (typeof module !== "undefined" && module.exports) module.exports = api;
  global.BotArena = api;
})(typeof window !== "undefined" ? window : globalThis);
