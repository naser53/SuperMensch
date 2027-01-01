// Rule tests. Each test names the rule from the rules document.   npm test
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { Config } from "../js/config.js";
import { Decision, Game, Option, Player, TUN, YARD } from "../js/engine.js";
import { playOne } from "./simulate.mjs";
import { allGames } from "./golden.mjs";
import { playEntries } from "../server/frames.js";

function make(mode = "two") {
  const ps = mode === "two"
    ? [Player("A", [0, 3]), Player("B", [1, 4]), Player("C", [2, 5])]
    : [Player("A", [0]), Player("B", [1])];
  const g = new Game(ps, mode, null, 0);
  g.pending = null;
  g.turn = 0;
  return g;
}
const put = (g, col, i, rel) => { g.state.pos[col][i] = rel; };

test("exit needs a six", () => {
  const g = make();
  assert.deepEqual(g.playsFor(0, [5, 3]), []);
  const plays = g.playsFor(0, [6, 3]);
  assert.ok(plays.length && plays.every(p => p.steps.some(s => s.entered)));
});

test("never land on an own piece", () => {
  const g = make();
  put(g, 0, 0, 5); put(g, 0, 1, 8);
  put(g, 3, 0, 1);                         // color 3 is also player A's, keep it alive
  for (const p of g.playsFor(0, [3, 1])) {
    const cells = p.state.pos[0].filter(r => r >= 0 && r < g.L).map(r => g.absOf(0, r));
    assert.equal(cells.length, new Set(cells).size);
  }
});

test("a capture sends the piece home", () => {
  const g = make();
  put(g, 0, 0, 5); put(g, 3, 0, 1);
  put(g, 1, 0, g.relOf(1, 8));
  assert.ok(g.playsFor(0, [3, 1]).some(p => p.state.pos[1][0] === YARD));
});

test("both dice must be used when possible", () => {
  const g = make();
  put(g, 0, 0, 5); put(g, 3, 0, 1);
  const plays = g.playsFor(0, [3, 2]);
  assert.ok(plays.length && plays.every(p => p.steps.length === 2));
});

test("burnt die: without a 6, a color that alone can move plays one die only", () => {
  const g = make();
  put(g, 0, 0, 5);                         // color 3 (also player A's) is all in the yard
  const plays = g.playsFor(0, [3, 2]);
  assert.ok(plays.length && plays.every(p => p.steps.length === 1));
});

test("six prize: a piece that enters with the 6 goes on with the other die (DUXJ-83 turn 187)", () => {
  const g = make();
  for (let i = 0; i < 4; i++) put(g, 0, i, g.L + i);        // red complete in its nest
  for (let i = 1; i < 4; i++) put(g, 3, i, g.L + i);        // three of the other color home, one in the yard
  const plays = g.playsFor(0, [6, 4]);
  assert.ok(plays.length && plays.every(p => p.steps.length === 2 && p.steps.some(s => s.die === 6 && s.entered)));
});

test("six prize: when only one die can be played, it is the 6", () => {
  const g = make();
  const one = die => ({ steps: [{ die }] });
  assert.deepEqual(g._sixPrize([one(3), one(6), one(3)], [6, 3]).map(p => p.steps[0].die), [6]);
  assert.equal(g._sixPrize([one(3)], [6, 3]).length, 1);      // a 6 that cannot be played burns
});

test("burnt die: a die burns only when no play uses both; then the choice is free", () => {
  const g = make();
  put(g, 0, 0, g.L - 3);                   // +5 or +3 alone fit into the nest, the sum overshoots
  const plays = g.playsFor(0, [5, 3]);
  assert.deepEqual(plays.map(p => p.steps.length + ":" + p.steps[0].die).sort(), ["1:3", "1:5"]);
});

test("sum move: the field in between counts and captures", () => {
  const g = make();
  put(g, 0, 0, 5); put(g, 3, 0, 1);
  put(g, 1, 0, g.relOf(1, 8));
  assert.ok(g.playsFor(0, [3, 4]).some(p => p.state.pos[0][0] === 12 && p.state.pos[1][0] === YARD));
});

test("six first: within the same color, and only when a piece on its own gate takes part", () => {
  const g = make();
  put(g, 0, 0, 0);
  put(g, 3, 0, g.cfg.track_len + 3);       // yellow finished, not alive
  for (const p of g.playsFor(0, [6, 5])) {
    const [a, b] = p.steps;
    if (b && a.mover.join() !== b.mover.join() && a.mover[1] === b.mover[1]) assert.equal(a.die, 6);
  }
  // six first only when one of the two pieces stands on the gate
  {
    // red on its gate (stays), two other red pieces move: the 3 first, then the 6, is allowed
    const g = make();
    put(g, 0, 0, 0); put(g, 0, 1, 10); put(g, 0, 2, 20);
    const ok = g.playsFor(0, [6, 3]).some(p => p.steps.length === 2 && p.steps[0].die === 3
      && p.steps[0].mover.join() === "p,0,1" && p.steps[1].mover.join() === "p,0,2");
    assert.ok(ok);
    // the gate piece takes part: the 6 must come first
    for (const p of g.playsFor(0, [6, 3])) {
      const [x, y] = p.steps;
      if (y && x.mover[1] === 0 && y.mover[1] === 0 && x.mover.join() !== y.mover.join()
          && [x, y].some(s => s.mover[2] === 0)) assert.equal(x.die, 6);
    }
  }
  // six first only when an own piece stands on the gate
  {
    // blue piece on the board (not on its gate), 6 and 5: the 5 for that piece, then the 6 brings a new one in
    const g = make();
    put(g, 1, 0, 7); put(g, 4, 0, 3);
    g.turn = 1;
    const seqOk = g.playsFor(1, [6, 5]).some(p => p.steps.length === 2 && p.state.pos[1][0] === 12 && p.state.pos[1].includes(0));
    assert.ok(seqOk);
    // in click order too: 5 first, then the 6 brings the piece in
    g.manual = true;
    g.pending = new Decision("pre_roll", 1, [new Option("r", "roll")]);
    g.choose(g.pending.options[0]);
    g.choose(new Option(null, ["dice", [6, 5]]));
    const fiveFirst = g.sequences().some(q => q.steps[0].die === 5 && q.steps[0].mover.join() === "p,1,0"
      && q.steps[1].die === 6 && q.steps[1].entered);
    assert.ok(fiveFirst);
  }
});

test("wall protects; two pieces break it", () => {
  const g = make();
  const b = 1;
  put(g, b, 0, g.relOf(b, 20)); put(g, b, 1, g.relOf(b, 21));
  put(g, 0, 0, 17); put(g, 0, 1, 16); put(g, 3, 0, 1);
  for (const p of g.playsFor(0, [3, 1])) assert.notEqual(p.state.pos[b][0], YARD);
  assert.ok(g.playsFor(0, [3, 5]).some(p => p.state.pos[b][0] === YARD && p.state.pos[b][1] === YARD));
});

test("no wall across the threshold: threshold and gate are not next to each other", () => {
  const g = make();
  const b = 1, L = g.L;
  put(g, b, 0, L - 1); put(g, b, 1, 0);                    // Blue on its threshold and on its gate
  assert.equal(g.structures(g.state).size, 0);
  put(g, b, 2, 1);                                          // gate + next field: a wall
  assert.deepEqual([...g.structures(g.state).keys()].sort((x, y) => x - y), [g.absOf(b, 0), g.absOf(b, 1)].sort((x, y) => x - y));
});

test("castle: no passing", () => {
  const g = make();
  [20, 21, 22].forEach((a, i) => put(g, 1, i, g.relOf(1, a)));
  put(g, 0, 0, 18); put(g, 3, 0, 1);
  for (const p of g.playsFor(0, [6, 1])) {
    const r = p.state.pos[0][0];
    assert.ok(!(r >= 20 && r <= 30 && r > 22));
  }
});

test("gate right: a piece left alone by it may be captured with the other die (owner, 2027-01-01)", () => {
  // game BAPN-59: a yellow wall on red's fields 1 and 2, red has a 6 and a 1
  const g = make();
  put(g, 1, 0, g.relOf(1, 0)); put(g, 1, 1, g.relOf(1, 1));
  put(g, 3, 0, 20);                                          // the other color can play both dice
  const both = g.playsFor(0, [1, 6]).filter(p => p.state.pos[1][0] === YARD && p.state.pos[1][1] === YARD);
  assert.equal(both.length, 1);
  assert.equal(both[0].state.pos[0].filter(r => r === 1).length, 1);
  const before = g.state.scores[0], pts = g.piecePoints(1, g.relOf(1, 0)) + g.piecePoints(1, g.relOf(1, 1));
  g.pending = new Decision("play", 0, [new Option("", both[0])], [1, 6]);
  const q = g.sequences();                                   // the page can click it: 6 first, then 1
  assert.ok(q.length && q.every(x => x.steps[0].die === 6));
  const e = playEntries(g, both[0]);
  assert.equal(e.length, 2);
  assert.ok(e[0].after.scores[0] > before);                  // each capture shows its own points
  g._applyPlay(both[0]);
  assert.equal(g.state.scores[0] - before, pts);             // two captures, no wall bonus
  // without the capture on the gate the wall still holds
  const h = make();
  put(h, 1, 0, h.relOf(1, 0)); put(h, 1, 1, h.relOf(1, 1)); put(h, 3, 0, h.relOf(3, h.L - 1));
  assert.ok(!h.playsFor(0, [2, 3]).some(p => p.state.pos[1].slice(0, 2).includes(YARD)));
});

test("gate right on a castle: the two left are a wall, safe but passable", () => {
  const g = make();
  [0, 1, 2].forEach((a, i) => put(g, 1, i, g.relOf(1, a)));
  for (const d of [1, 2]) assert.ok(!g.playsFor(0, [6, d]).some(p => p.state.pos[1].filter(r => r === YARD).length > 2));
  assert.ok(g.playsFor(0, [6, 4]).some(p => p.state.pos[0].includes(4) && p.state.pos[1][0] === YARD));
  put(g, 1, 3, g.relOf(1, 3));                               // four in a row: three left, still a castle
  assert.ok(!g.playsFor(0, [6, 5]).some(p => p.state.pos[0].includes(5)));
});

test("castle break with three dice", () => {
  const g = make();
  [20, 21, 22].forEach((a, i) => put(g, 1, i, g.relOf(1, a)));
  put(g, 0, 0, 18); put(g, 0, 1, 17); put(g, 3, 0, g.relOf(3, 19));
  const plays = g.breakPlays(0, [2, 4, 3]);
  assert.ok(plays.length);
  for (const p of plays) assert.equal([0, 1, 2].filter(i => p.state.pos[1][i] === YARD).length, 3);
});

test("stuck definition; finished pieces are not alive", () => {
  const g = make();
  assert.ok(g.stuck(0));
  put(g, 0, 0, 5);
  assert.ok(!g.stuck(0));
  // finished pieces are not alive
  {
    const g = make();
    const L = g.L;
    put(g, 0, 0, L + 3); put(g, 0, 1, L + 2);
    assert.ok(g.finished(g.state, 0, 0) && g.finished(g.state, 0, 1));
    put(g, 0, 2, L);
    assert.ok(g.alive(g.state, 0, 2));
  }
});

test("no overshooting the nest", () => {
  const g = make();
  put(g, 0, 0, g.L); put(g, 3, 0, 1);
  for (const p of g.playsFor(0, [5, 6])) assert.ok(p.state.pos[0][0] <= g.L + 3);
});

test("points by field number (SQUARE_POINTS)", () => {
  const g = make();
  assert.equal(g.piecePoints(1, 0), 6);           // gate
  assert.equal(g.piecePoints(1, 1), 2);
  assert.equal(g.piecePoints(1, 45), 46);
  assert.equal(g.piecePoints(1, g.L - 2), g.L - 1);
  assert.equal(g.piecePoints(1, g.L - 1), g.L + 20);   // threshold: its number + 20
});

test("points by corridor (SQUARE_POINTS off)", () => {
  const g = make(); g.cfg.square_points = false;
  assert.equal(g.piecePoints(1, 0), 1 + 5);
  assert.equal(g.piecePoints(1, g.L - 1), 23 + 20);
  assert.equal(g.piecePoints(1, 45), 15);
});

test("full games finish", () => {
  for (let s = 0; s < 2; s++) {
    assert.ok(playOne(s, "two", 3).over);
    assert.ok(playOne(s, "one", 4).over);
  }
});

test("tunnel list: default, up to corridor 5, and why a color has none", () => {
  const c = new Config();
  assert.deepEqual(c.tunnels(), [[1, 2], [1, 3], [1, 4], [2, 3], [2, 4], [3, 4]]);
  c.tunnel_last_corridor = 5;
  const t = c.tunnels().map(x => x.join());
  assert.ok(t.includes("2,5") && t.includes("3,5") && t.includes("4,5") && !t.includes("1,5"));
  // tunnel list says why a color has no tunnel
  {
    const g = make();                        // player A plays colors 0 and 3
    put(g, 0, 0, 0);                         // color 0: before the corridor 1 entrance
    assert.deepEqual(g.tunnelBlockers(0), { all: null, colors: { 3: "tun_why_none" } });
    put(g, 3, 0, 6);                         // color 3: just past the corridor 1 entrance
    assert.deepEqual(g.tunnelBlockers(0).colors, { 3: "tun_why_range" });
    put(g, 3, 0, 9);                         // color 3: before the corridor 2 entrance
    assert.deepEqual(g.tunnelBlockers(0).colors, {});
    g.state.tunnels.push([0, 0, 1, 1, 2, null], [0, 0, 2, 1, 2, null]);
    assert.equal(g.tunnelBlockers(0).all, "tun_why_max");
    g.state.tunnels = [];
    g.state.scores[0] = -1;
    assert.equal(g.tunnelBlockers(0).all, "tun_why_debt");
  }
});

test("4-color board: 40 fields, tunnels skip 1 or 2 corridors, points 1/4/8/10", () => {
  const c = Config.forBoard(4);
  assert.equal(c.track_len, 40);
  assert.deepEqual(c.tunnels(), [[1, 2], [1, 3], [2, 3]]);
  assert.deepEqual(c.corridor_points, [1, 4, 8, 10]);
  for (let s = 0; s < 1; s++) {
    assert.ok(playOne(s, "two", 2, 4).over);
    assert.ok(playOne(s, "one", 4, 4).over);
  }
});

test("8-color board: 80 or 112 fields, the 6-color rules, corridor points go on, tunnels up to corridor 6", () => {
  const c = Config.forBoard(8);
  assert.equal(c.n_colors, 8);
  assert.equal(c.track_len, 80);
  assert.equal(Config.forBoard(8, "beginner", "two", 14).track_len, 112);
  assert.deepEqual(c.corridor_points, [1, 3, 6, 10, 15, 21, 28, 36]);
  const t = c.tunnels().map(x => x.join());
  assert.ok(t.includes("3,6") && t.includes("5,6") && !t.includes("5,7") && !t.includes("1,5") && !t.includes("6,8"));
  // everything else as on the 6-color board
  const six = Config.forBoard(6);
  for (const k of ["color_bonus", "finish_bonus", "gate_bonus", "threshold_bonus", "wall_break", "castle_break",
    "tunnel_costs", "tunnel_max_skip", "general_points", "marshal_points", "ranks", "walls", "castles", "tunnels_on"])
    assert.deepEqual(c[k], six[k], k);
  assert.equal(Config.forBoard(8, "beginner", "one").tunnels_on, false);
  for (let s = 0; s < 1; s++) {
    assert.ok(playOne(s, "two", 4, 8).over);
    assert.ok(playOne(s, "one", 8, 8).over);
  }
});

test("8-color board geometry: every field apart, yards and dice clear of the fields", async () => {
  const { boardFor } = await import("../js/boards.js");
  for (const cl of [10, 14]) {
    const b = boardFor(8, cl), f = b.track.concat(b.home.flat());
    assert.equal(b.track.length, 8 * cl);
    const D = (p, q) => Math.hypot(p[0] - q[0], p[1] - q[1]);
    for (let i = 0; i < f.length; i++) for (let j = i + 1; j < f.length; j++) assert.ok(D(f[i], f[j]) > 0.99);
    for (const q of b.yard.flat().concat(b.dice.map(d => d.at))) assert.ok(Math.min(...f.map(p => D(p, q))) > 0.9);
    assert.equal(b.yard.length, 8);
    assert.equal(b.label.length, 8);
  }
});

// ---------------------------------------------------------------- §13 tunnels
function declare(g, col, i, a, b) {
  g.pending = new Decision("pre_roll", 0, [new Option("t", ["tunnel", col, i, a, b])]);
  g.choose(g.pending.options[0]);
  g.pending = null;
}

test("tunnel geometry, options and cost", () => {
  const g = make();
  assert.deepEqual(g.tunnelGeom(1, 2), [4, 14, 2]);
  assert.deepEqual(g.tunnelGeom(1, 3), [4, 24, 5]);
  assert.deepEqual(g.tunnelGeom(1, 4), [4, 34, 7]);
  // tunnel options and cost
  {
    const g = make();
    put(g, 0, 0, 0);
    const has = (col, i, a, b) => g.tunnelOptions(0).some(o => o.join() === [col, i, a, b].join());
    assert.ok(has(0, 0, 1, 2) && has(0, 0, 1, 4));
    put(g, 0, 0, 5);
    assert.ok(g.tunnelOptions(0).every(o => !(o[1] === 0 && o[2] === 1)));
    g.state.scores[0] = -1;
    assert.deepEqual(g.tunnelOptions(0), []);
  }
});

test("a tunnel declared this turn can be taken back before the roll, with its cost", () => {
  const g = make();
  g.cfg.tunnels_on = true;
  put(g, 0, 0, 0);
  g.state.scores[0] = 500;
  g.turn = 0; g._startTurn();
  assert.equal(g.pending.kind, "pre_roll");
  const decl = g.pending.options.find(o => o.payload[0] === "tunnel");
  g.choose(decl);
  assert.equal(g.state.tunnels.length, 1);
  assert.ok(g.state.scores[0] < 500);
  const undo = g.pending.options.find(o => o.payload[0] === "untunnel");
  assert.deepEqual(undo.payload.slice(1), decl.payload.slice(1));
  g.choose(undo);
  assert.equal(g.state.tunnels.length, 0);
  assert.equal(g.state.scores[0], 500);
  assert.ok(!g.pending.options.some(o => o.payload[0] === "untunnel"));
  assert.ok(g.pending.options.some(o => String(o.payload) === String(decl.payload)));   // can be declared again
});

test("tunnel: enter, move inside, exit like a normal piece (a wall breaks only together)", () => {
  const g = make();
  put(g, 0, 0, 2); put(g, 3, 0, 1);
  declare(g, 0, 0, 1, 2);
  assert.equal(g.state.scores[0], -g.cfg.tunnel_costs[0]);
  assert.equal(g.step(g.state, 0, ["p", 0, 0], 1, new Map()), null);
  const [ns] = g.step(g.state, 0, ["p", 0, 0], 4, new Map());
  assert.equal(ns.pos[0][0], TUN);
  assert.equal(ns.tunnels[0][5], 2);
  g.state = ns;
  const inside = g.state.copy();
  // a lone piece at the exit is hit
  put(g, 1, 0, g.relOf(1, 15));
  let hit = g.playsFor(0, [2, 5]).filter(p => p.state.pos[1][0] === YARD && p.state.pos[0][0] === 15);
  assert.ok(hit.length);
  assert.equal(hit[0].state.tunnels.length, 0);
  assert.ok(hit[0].state.tmark[0][0]);
  // a wall piece is not hit by the exit alone (owner, 2026-11-09, game YJET-19)
  g.state = inside.copy();
  put(g, 1, 0, g.relOf(1, 15)); put(g, 1, 1, g.relOf(1, 16));
  assert.ok(!g.playsFor(0, [2, 5]).some(p => p.state.pos[1][0] === YARD));
  // ... but the exit and another piece break it together
  put(g, 0, 1, 11);
  hit = g.playsFor(0, [2, 5]).filter(p => p.state.pos[1][0] === YARD && p.state.pos[1][1] === YARD);
  assert.ok(hit.some(p => p.state.pos[0][0] === 15 && p.state.pos[0][1] === 16));
  // the rest of the die after the exit cannot jump a castle
  g.state = inside.copy();
  for (let k = 0; k < 3; k++) put(g, 1, k, g.relOf(1, 15 + k));
  assert.ok(!g.playsFor(0, [6]).some(p => p.state.pos[0][0] === 19));
});

test("tunnel: no sum move", () => {
  const g = make();
  put(g, 0, 0, 3); put(g, 3, 0, 1);
  declare(g, 0, 0, 1, 3);
  for (const p of g.playsFor(0, [2, 3])) assert.ok(p.steps.filter(s => s.mover.join() === "p,0,0").length <= 1);
});

test("a piece inside a tunnel is safe", () => {
  const g = make();
  put(g, 0, 0, TUN);
  g.state.tunnels.push([0, 0, 0, 1, 3, 2]);
  assert.ok(!g.occupancy(g.state).has(g.absOf(0, 4)));
});

test("debt: a tunnel piece laps again", () => {
  const g = make();
  const L = g.L;
  put(g, 0, 0, L - 2); put(g, 3, 0, 1);
  g.state.tmark[0][0] = true;
  g.state.scores[0] = -10;
  assert.equal(g.step(g.state, 0, ["p", 0, 0], 4, new Map())[0].pos[0][0], 2);
  g.state.scores[0] = 0;
  assert.equal(g.step(g.state, 0, ["p", 0, 0], 4, new Map())[0].pos[0][0], L + 2);
});

// ---------------------------------------------------------------- debug mode
test("debug mode: every throw waits for the dice set by the player, a double for the bonus die", () => {
  const g = new Game([Player("A", [0, 3]), Player("B", [1, 4]), Player("C", [2, 5])], "two", null, 1, true);
  assert.equal(g.pending.kind, "dice");
  assert.equal(g.pending.dice.length, 3);                 // stuck: three dice
  g.choose(new Option(null, ["dice", [6, 2, 3]]));
  assert.deepEqual(g.lastDice, [6, 2, 3]);
  assert.equal(g.pending.kind, "keep");
  g.choose(g.pending.options.find(o => Array.isArray(o.payload) && o.payload[1].join() === "2,6"));
  assert.equal(g.pending.kind, "play");
  g.choose(g.pending.options[0]);
  const inYard = g.state.pos[0].filter(r => r === YARD).length + g.state.pos[3].filter(r => r === YARD).length;
  assert.equal(inYard, 7);
  // debug mode: a double asks for the bonus die
  {
    const g = make();
    g.manual = true;
    put(g, 0, 0, 5); put(g, 3, 0, 1);
    g.pending = new Decision("pre_roll", 0, [new Option("r", "roll")]);
    g.choose(g.pending.options[0]);
    assert.equal(g.pending.kind, "dice");
    assert.equal(g.pending.dice.length, 2);
    g.choose(new Option(null, ["dice", [3, 3]]));
    g.choose(g.pending.options[0]);
    assert.equal(g.pending.kind, "dice");
    assert.equal(g.pending.dice.length, 1);
  }
});

// ---------------------------------------------------------------- regression
test("fixed games still play exactly as recorded (tests/golden.json)", () => {
  const want = JSON.parse(fs.readFileSync(new URL("./golden.json", import.meta.url), "utf8"));
  assert.deepEqual(allGames(), want);
});

// ---------------------------------------------------------------- §11 end bonuses
test("end bonuses: clean piece, complete color, finishing places; the game goes on", () => {
  const g = make();
  const L = g.L, c = g.cfg;
  // red: three pieces home, the fourth one step before Z1; yellow already complete
  [L + 3, L + 2, L + 1].forEach((r, i) => put(g, 0, i, r));
  put(g, 0, 3, L - 1);
  [0, 1, 2, 3].forEach(i => put(g, 3, i, L + i));
  g.state.hit[0][3] = false;
  const before = g.state.copy();
  g.state.pos[0][3] = L;                     // red 4 reaches Z1: red complete, player A done
  g._finalBonuses(0, before);
  assert.equal(g.state.scores[0], c.clean_piece_bonus + c.color_bonus + c.finish_bonus[0]);
  assert.deepEqual(g.places, [0]);
  assert.equal(g.winner, 0);
  assert.ok(!g.over);                        // B and C play on
  // B finishes second: game over, C last
  const b0 = g.state.copy();
  [1, 4].forEach(col => [0, 1, 2, 3].forEach(i => put(g, col, i, L + i)));
  b0.hit[1] = [true, true, true, true]; g.state.hit[1] = [true, true, true, true];
  g.state.hit[4] = [true, true, true, true];
  g._finalBonuses(1, b0);
  assert.equal(g.state.scores[1], 2 * c.color_bonus + c.finish_bonus[1]);
  assert.deepEqual(g.places, [0, 1, 2]);
  assert.ok(g.over);
});

test("a captured piece gets no clean-piece bonus", () => {
  const g = make();
  put(g, 0, 0, 5); put(g, 3, 0, 1);
  put(g, 1, 0, g.relOf(1, 8));
  const p = g.playsFor(0, [3, 1]).find(x => x.state.pos[1][0] === YARD);
  assert.ok(p.state.hit[1][0]);
});

test("finished players are skipped", () => {
  const g = make();
  g.places = [1];
  g.turn = 0;
  g.pending = null;
  g._endTurn();
  assert.equal(g.turn, 2);
});

// ---------------------------------------------------------------- §5 single six
function bonusChain(g, first, rolls) {
  // play: "first" dice, then answer every bonus die from "rolls"; returns how many bonus dice were asked for
  g.manual = true;
  g.pending = new Decision("pre_roll", 0, [new Option("r", "roll")]);
  g.choose(g.pending.options[0]);
  g.choose(new Option(null, ["dice", first]));
  let asked = 0;
  for (;;) {
    while (g.pending && g.pending.kind === "play" && g.turn === 0) g.choose(g.pending.options[0]);
    if (!g.pending || g.pending.kind !== "dice" || g.turn !== 0 || g.pending.dice.length !== 1 || asked >= rolls.length) break;
    g.choose(new Option(null, ["dice", [rolls[asked++]]]));
  }
  return asked;
}

test("bonus die after a pair: a 6 goes on, then only 6; a 6 with another number gives none", () => {
  const g = make();
  put(g, 0, 0, 5); put(g, 3, 0, 1); put(g, 0, 1, 20);
  // 1-1, then bonus 6 (goes on), then 1 (stops: after a 6 only 6 continues)
  assert.equal(bonusChain(g, [1, 1], [6, 1, 3]), 2);
  const h = make();
  put(h, 0, 0, 5); put(h, 3, 0, 1); put(h, 0, 1, 20);
  // 1-1, then 1 (goes on), then 6 (goes on), then 6 (goes on), then 2 (stops)
  assert.equal(bonusChain(h, [1, 1], [1, 6, 6, 2, 4]), 4);
  // 6 with another number in a normal throw: no bonus
  {
    const g = make();
    put(g, 0, 0, 5); put(g, 3, 0, 1);
    assert.equal(bonusChain(g, [6, 3], [6]), 0);
  }
});

test("single-color game: a 6 throws again, as long as 6 comes", () => {
  const g = make("one");
  put(g, 0, 0, 5);
  g.manual = true;
  g._startTurn();
  const throwOne = v => {
    g.choose(new Option(null, ["dice", [v]]));
    while (g.pending && g.pending.kind === "play") g.choose(g.pending.options[0]);
  };
  throwOne(6);
  assert.equal(g.turn, 0);                 // again
  throwOne(6);
  assert.equal(g.turn, 0);                 // and again
  throwOne(4);
  assert.equal(g.turn, 1);                 // next player
});

test("ranks and tunnel costs: general from 70 points, marshal from 100; bounties 35 / 50; tunnels 80 / 120 / 160", () => {
  const g = make();
  assert.equal(g.rankName(69).key, "soldier");
  assert.equal(g.rankName(70).key, "general");
  assert.equal(g.rankName(99).key, "general");
  assert.equal(g.rankName(100).key, "marshal");
  assert.equal(g.bounty(70), 35);
  assert.equal(g.bounty(100), 50);
  assert.equal(g.tunnelCost(1, 2), 80);
  assert.equal(g.tunnelCost(1, 3), 120);
  assert.equal(g.tunnelCost(1, 4), 160);
});

test("dice levels: fair for beginners, a 6 one time in ten for intermediate", () => {
  const count = level => {
    const g = new Game([Player("A", [0, 3]), Player("B", [1, 4])], "two", Config.forBoard(6, level), 7);
    const n = 60000, c = [0, 0, 0, 0, 0, 0, 0];
    for (let k = 0; k < n; k++) c[g._die()]++;
    return c.map(x => x / n);
  };
  const fair = count("beginner"), mid = count("intermediate");
  for (let v = 1; v <= 6; v++) assert.ok(Math.abs(fair[v] - 1 / 6) < 0.01);
  assert.ok(Math.abs(mid[6] - 0.1) < 0.01);
  for (let v = 1; v <= 5; v++) assert.ok(Math.abs(mid[v] - 0.18) < 0.01);
});

test("ranks come from the points the piece wins with its own captures", () => {
  const g = make();
  put(g, 0, 0, 5); put(g, 3, 0, 1);
  g.state.kills[0][0] = 10;                       // a soldier with 10 points
  put(g, 1, 0, g.relOf(1, 8));                    // blue on abs 8 = its corridor... worth piecePoints
  const p = g.playsFor(0, [3, 1]).find(x => x.state.pos[1][0] === YARD && x.steps[0].mover.join() === "p,0,0");
  const pts = g.piecePoints(1, g.relOf(1, 8));
  g._applyScore(0, p);
  assert.equal(p.state.kills[0][0], 10 + pts);    // soldier: no multiplier
  // a general doubles its capture points
  const h = make();
  put(h, 0, 0, 5); put(h, 3, 0, 1);
  h.state.kills[0][0] = h.cfg.general_points;
  put(h, 1, 0, h.relOf(1, 8));
  const q = h.playsFor(0, [3, 1]).find(x => x.state.pos[1][0] === YARD && x.steps[0].mover.join() === "p,0,0");
  h._applyScore(0, q);
  assert.equal(q.state.scores[0], 2 * pts);
});

// ---------------------------------------------------------------- §11 ranked pieces survive a hit
test("a hit general becomes a soldier pushed back 7+ fields; a marshal a general; no room: yard with its points", () => {
  // red (0) at rel x hits with 3+1 the piece standing on red's rel x+4
  const setup = (vrel, vkills) => {
    const g = make();
    put(g, 3, 0, 1);
    const at = g.absOf(1, vrel);
    put(g, 0, 0, g.relOf(0, at) - 4);
    put(g, 1, 0, vrel);
    g.state.kills[1][0] = vkills;
    return g;
  };
  const hit = g => g.playsFor(0, [3, 1]).find(x => x.steps.some(s => s.captures.some(c => c.victim[1] === 1)));
  const g = setup(20, 0);
  g.state.kills[1][0] = g.cfg.general_points;
  put(g, 2, 0, g.relOf(2, g.absOf(1, 13)));           // 7 fields behind is taken (green)
  const hitPlay = hit(g);
  assert.ok(hitPlay);
  const st = hitPlay.state;
  assert.equal(st.pos[1][0], 12);                       // first free field 7+ behind
  assert.equal(st.kills[1][0], 0);                      // now a soldier
  const before = g.state.scores.slice();
  g._applyScore(0, hitPlay);
  assert.equal(hitPlay.state.scores[1], before[1] - g.cfg.general_bounty);   // the owner still loses the bounty
  // a marshal becomes a general with GENERAL_POINTS
  const h = setup(20, 0);
  h.state.kills[1][0] = h.cfg.marshal_points;
  const q = hit(h);
  assert.equal(q.state.kills[1][0], h.cfg.general_points);
  assert.equal(q.state.pos[1][0], 13);
  // close to its gate with every field behind taken: yard, rank and points kept
  const k = setup(5, 0);
  k.state.kills[1][0] = k.cfg.marshal_points + 3;
  put(k, 1, 1, 0);                                      // its own gate is taken
  const y = hit(k);
  assert.equal(y.state.pos[1][0], YARD);
  assert.equal(y.state.kills[1][0], k.cfg.marshal_points + 3);
  // a soldier still goes to the yard with 0
  const m = setup(20, 0);
  m.state.kills[1][0] = 4;
  const z = hit(m);
  assert.equal(z.state.pos[1][0], YARD);
  assert.equal(z.state.kills[1][0], 0);
});

test("the yard piece with the most points enters first", () => {
  const g = make();
  put(g, 3, 0, 1);
  g.state.kills[0][2] = 30;
  const plays = g.playsFor(0, [6, 1]);
  assert.ok(plays.some(x => x.steps.some(s => s.mover.join() === "p,0,2" && s.entered)));
  assert.ok(!plays.some(x => x.steps.some(s => s.mover[1] === 0 && s.mover[2] !== 2)));
});

// ---------------------------------------------------------------- §11 nest swap
test("nest swap: with a 6 a soldier in the nest with points comes out with them, a yard piece takes its place", () => {
  const g = make();
  put(g, 3, 0, 1);
  put(g, 0, 0, g.L + 3);                          // deepest nest field
  g.state.kills[0][0] = 9;                        // a soldier with points
  const p = g.playsFor(0, [6, 2]).find(x => x.steps.some(s => s.swap != null));
  assert.ok(p, "a swap is offered");
  const s = p.steps.find(x => x.swap != null);
  assert.equal(p.state.pos[0][0], 0);             // on its gate
  assert.equal(p.state.pos[0][s.swap], g.L + 3);  // the yard piece is in its nest place
  assert.equal(p.state.kills[0][0], 9);
  assert.ok(p.state.hit[0][0] && p.state.hit[0][s.swap]);   // no clean-piece bonus from a swap
  // not for a general, not without points, not without a yard piece, not without a 6
  g.state.kills[0][0] = g.cfg.general_points;
  assert.ok(!g.playsFor(0, [6, 2]).some(x => x.steps.some(s => s.swap != null)));
  g.state.kills[0][0] = 0;
  assert.ok(!g.playsFor(0, [6, 2]).some(x => x.steps.some(s => s.swap != null)));
  g.state.kills[0][0] = 9;
  assert.ok(!g.playsFor(0, [5, 2]).some(x => x.steps.some(s => s.swap != null)));
  for (let i = 1; i < 4; i++) put(g, 0, i, g.L - 1 + i - 1);   // no piece left in the yard
  assert.ok(!g.playsFor(0, [6, 2]).some(x => x.steps.some(s => s.swap != null)));
});

// ---------------------------------------------------------------- debug console
test("debug commands: score, move (with color letter), dice now and for the next throw", async () => {
  const { runCommand } = await import("../js/debugcmd.js");
  const g = make();
  put(g, 0, 0, 5);
  g._startTurn();                                       // player A (Red, Yellow) before the roll
  assert.equal(runCommand(g, "score 1 50").key, "cmd_score");
  assert.equal(g.state.scores[0], 50);
  runCommand(g, "score 1 -20");
  assert.equal(g.state.scores[0], 30);
  assert.equal(runCommand(g, "move 1 s2R 33").key, "cmd_moved");
  assert.equal(g.absOf(0, g.state.pos[0][1]), 32);
  assert.equal(runCommand(g, "move 1 s1B 10").key, "cmd_not_yours");   // Blue is player B's
  assert.equal(runCommand(g, "move 1 s1R 33").key, "cmd_taken");
  assert.equal(runCommand(g, `move 1 s3R ${g.L + 2}`).key, "cmd_moved");
  assert.equal(g.state.pos[0][2], g.L + 1);                             // nest field 2
  assert.equal(runCommand(g, "move 1 s3R y").key, "cmd_moved");
  assert.equal(g.state.pos[0][2], YARD);
  assert.equal(runCommand(g, "jump").key, "cmd_usage");
  // dice before the roll: thrown at once
  assert.equal(g.pending.kind, "pre_roll");
  runCommand(g, "dice 6 3", o => g.choose(o));
  assert.deepEqual(g.lastDice, [6, 3]);
  // while moving: kept for the next throw
  assert.equal(runCommand(g, "dice 4 4").key, "cmd_dice_next");
  assert.deepEqual(g.queuedDice, [4, 4]);
  assert.deepEqual(g.roll(2).length, 2);
  let got = null;
  g._withDice(2, d => { got = d; });
  assert.deepEqual(got, [4, 4]);
  assert.equal(g.queuedDice, null);
});

test("stuck, second try with no 6 and no pair: the turn passes by itself", () => {
  const mk = () => new Game([Player("A", [0, 3]), Player("B", [1, 4]), Player("C", [2, 5])], "two", null, 1, true);
  const g = mk();
  g.choose(new Option(null, ["dice", [1, 2, 3]]));
  assert.equal(g.pending.kind, "keep");                   // first try: keep or try again
  g.choose(g.pending.options.find(o => o.payload === "retry"));
  g.choose(new Option(null, ["dice", [2, 4, 5]]));
  assert.equal(g.turn, 1);                                // nothing to keep: next player
  assert.deepEqual(g.lastDice, [2, 4, 5]);
  // a pair still waits for the choice (it brings a bonus throw)
  const h = mk();
  h.choose(new Option(null, ["dice", [1, 2, 3]]));
  h.choose(h.pending.options.find(o => o.payload === "retry"));
  h.choose(new Option(null, ["dice", [2, 2, 5]]));
  assert.equal(h.turn, 0);
  assert.equal(h.pending.kind, "keep");
});

test("one-color game: no generals or marshals, no nest swap, no tunnels, no castles", () => {
  const c = Config.forBoard(4, "beginner", "one");
  assert.equal(c.ranks, false);
  assert.equal(c.nest_swap, false);
  const g = new Game([Player("A", [0]), Player("B", [2])], "one", c, 1);
  assert.equal(g.rank(100), 0);
  assert.equal(g.bounty(100), 0);
  assert.equal(g.rankName(100).key, "soldier");
  // both boards in the one-color game; the game with several colors per player keeps everything
  for (const n of [4, 6]) {
    const one = Config.forBoard(n, "beginner", "one"), two = Config.forBoard(n, "beginner", "two");
    for (const k of ["ranks", "nest_swap", "tunnels_on", "walls", "castles", "break_decl_on"]) {
      assert.equal(one[k], false, `${n} one ${k}`);
      assert.equal(two[k], true, `${n} two ${k}`);
    }
  }
  for (let s = 0; s < 1; s++) {
    const done = playOne(s, "one", 4, 4);
    assert.ok(done.over);
    assert.ok(done.state.kills.flat().every(k => done.rank(k) === 0));
  }
});

test("the game version matches package.json", async () => {
  const { VERSION } = await import("../js/version.js");
  assert.equal(VERSION, JSON.parse(fs.readFileSync(new URL("../package.json", import.meta.url), "utf8")).version);
});

test("castle-break declaration before the roll; BREAK_DECL off removes it", () => {
  const g = make();
  put(g, 0, 0, 5); put(g, 1, 0, 20); put(g, 1, 1, 21); put(g, 1, 2, 22);   // a blue castle ahead
  g._startTurn();
  assert.ok(g.opponentCastles(0).size > 0);
  assert.ok(g.pending.options.some(o => o.payload === "break"));
  g.cfg.break_decl_on = false;
  g._startTurn();
  assert.ok(!g.pending.options.some(o => o.payload === "break"));
});

test("CASTLES off: a wall of two and a lone piece; WALLS off: two in a row protect nothing", () => {
  const g = make();
  g.cfg.castles = false;
  put(g, 1, 0, 20); put(g, 1, 1, 21); put(g, 1, 2, 22);
  const st = g.structures(g.state);
  const sizes = [20, 21, 22].map(r => st.get(g.absOf(1, r))?.[2].length ?? 1);
  assert.deepEqual(sizes, [2, 2, 1]);
  assert.equal(g.opponentCastles(0).size, 0);
  // WALLS off (one-color game): two in a row protect nothing
  {
    const g = make();
    g.cfg.walls = false;
    put(g, 1, 0, 20); put(g, 1, 1, 21);
    assert.equal(g.structures(g.state).size, 0);
    put(g, 0, 0, g.relOf(0, g.absOf(1, 20)) - 3);
    assert.ok(g.playsFor(0, [3, 1]).some(x => x.state.pos[1][0] === YARD));   // a single die hits it
  }
});

// the scores view: a soldier sent to the yard shows no points; a ranked piece keeps them
test("scores view: a captured soldier's points and captures go back to 0", () => {
  const g = make();
  put(g, 3, 0, 1);
  const at = g.absOf(1, 20);
  put(g, 0, 0, g.relOf(0, at) - 4);
  put(g, 1, 0, 20);
  g.state.kills[1][0] = 50; g.state.earned[1][0] = 50; g.state.hits[1][0] = 2;
  const p = g.playsFor(0, [3, 1]).find(x => x.state.pos[1][0] === YARD);
  assert.ok(p);
  assert.equal(p.state.earned[1][0], 0);
  assert.equal(p.state.hits[1][0], 0);
  assert.equal(g.state.earned[1][0], 50);              // the state before the move is untouched
  // a general pushed back as a soldier loses them too
  const h = make();
  put(h, 3, 0, 1);
  put(h, 0, 0, h.relOf(0, h.absOf(1, 20)) - 4);
  put(h, 1, 0, 20);
  h.state.kills[1][0] = h.state.earned[1][0] = h.cfg.general_points; h.state.hits[1][0] = 3;
  const q = h.playsFor(0, [3, 1]).find(x => x.state.pos[1][0] === 13);
  assert.ok(q);
  assert.equal(q.state.earned[1][0], 0);
  assert.equal(q.state.hits[1][0], 0);
});

test("gift six (two colors): counted per stuck turn without a 6", () => {
  const g = make();                                    // every piece at home: player A is stuck
  const N = g.cfg.gift_six_turns;
  g.noSix[0] = 0;
  for (let k = 1; k < N; k++) {
    g._attempt = 1; assert.equal(g._countSix(0, [1, 2, 3]), false);
    g._attempt = 2; assert.equal(g._countSix(0, [4, 5, 1]), false);   // the second try is not counted again
    assert.equal(g.noSix[0], k);
  }
  g._attempt = 1; assert.equal(g._countSix(0, [1, 2, 3]), true);       // the Nth turn: the gift
  g._attempt = 2; assert.equal(g._countSix(0, [1, 6, 3]), false);      // ... unless the second try throws a 6
  assert.equal(g.noSix[0], 0);
});

test("hunter enters only while the other color has a piece out on the way", () => {
  const g = make();
  const L = g.L;
  g.state.pos[3] = [L, L + 1, L + 2, L + 3];                // yellow complete
  g.state.pos[0] = [YARD, L, L + 2, L + 3];                  // red: one in the yard, one free in the nest
  assert.equal(g.hunterEligible(0, g.state), null);
  assert.ok(!g.playsFor(0, [6, 2]).some(p => p.steps.some(s => s.mover[0] === "hn")));
  g.state.pos[0][0] = 5;                                     // a red piece on the track
  assert.equal(g.hunterEligible(0, g.state), 3);
});

test("hunter leaves when the other color has no piece out on the way, even with nest moves left", () => {
  const g = make();
  const L = g.L;
  g.state.pos[3] = [L, L + 1, L + 2, L + 3];                // yellow complete
  g.state.pos[0] = [5, L, L + 2, L + 3];                     // red: one on the track, one free in the nest
  g.state.hunters[0] = [3, 20, 1, 0];
  g._cleanupHunters(g.state);
  assert.ok(g.state.hunters[0]);                             // stays while a red piece is on the track
  g.state.pos[0][0] = YARD;                                  // only the nest piece can still move
  assert.ok(g.colorHasAlive(g.state, 0));
  g._cleanupHunters(g.state);
  assert.equal(g.state.hunters[0], null);
});

test("a 6 into the nest may be played alone; the other die burns", () => {
  const g = make();
  const L = g.L;
  g.state.pos[0] = [L - 3, YARD, YARD, YARD];               // red 1 reaches nest 4 with a 6
  g.state.pos[3] = [YARD, YARD, YARD, YARD];
  const plays = g.playsFor(0, [1, 6]);
  const alone = plays.filter(p => p.steps.length === 1);
  assert.equal(alone.length, 1);
  assert.equal(alone[0].state.pos[0][0], L + 3);
  assert.equal(plays.indexOf(alone[0]), plays.length - 1);    // after the two-dice plays
  g.cfg.six_into_nest = false;
  assert.equal(g.playsFor(0, [1, 6]).filter(p => p.steps.length === 1).length, 0);
});

test("difficult dice: half the 6s and half the pairs of intermediate", () => {
  const ps = [Player("A", [0, 3]), Player("B", [1, 4]), Player("C", [2, 5])];
  const g = new Game(ps, "two", Config.forBoard(6, "difficult"), 7);
  const N = 200000;
  let six = 0, pair = 0, sixPair = 0;
  for (let k = 0; k < N; k++) {
    const [a, b] = g.roll(2);
    assert.ok(a >= 1 && a <= 6 && b >= 1 && b <= 6);
    if (a === 6 || b === 6) six++;
    if (a === b) pair++;
    if (a === 6 && b === 6) sixPair++;
  }
  const t = g.cfg.two_dice;
  assert.ok(Math.abs(six / N - t.six_any) < 0.004);
  assert.ok(Math.abs(pair / N - (t.six_pair + 5 * t.pair)) < 0.004);   // 8.6%, half of intermediate's 17.2%
  assert.ok(Math.abs(sixPair / N - t.six_pair) < 0.001);
  assert.equal(g.cfg.six_chance, 0.05);                                // a single die
  assert.equal(Config.forBoard(6, "nonsense").level, "beginner");
});

test("six first only when the 6 brings a new piece in from the yard", () => {
  const g = make();
  put(g, 0, 0, 0); put(g, 0, 1, 10);              // red 1 on its gate, red 2 on the way
  // the 3 for red 2 first, then the 6 for red 1 off the gate: same result, so any order
  assert.ok(g._valid(0, [g.step(g.state, 0, ["p", 0, 1], 3, g.structures(g.state))[1],
    g.step(g.step(g.state, 0, ["p", 0, 1], 3, g.structures(g.state))[0], 0, ["p", 0, 0], 6, g.structures(g.state))[1]],
    g.structures(g.state), false, null, g.state));
  // the 3 clears the gate, then the 6 brings red 3 in: not allowed
  const s1 = g.step(g.state, 0, ["p", 0, 0], 3, g.structures(g.state));
  const s2 = g.step(s1[0], 0, ["p", 0, 2], 6, g.structures(g.state));
  assert.ok(s2[1].entered);
  assert.ok(!g._valid(0, [s1[1], s2[1]], g.structures(g.state), false, null, g.state));
});
