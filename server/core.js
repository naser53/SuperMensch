// Server logic with no storage or sockets, so Node tests can run it: game ids, setup checks,
// and a room (one online game) that throws the dice and answers for the computer players.

import { ENGINE_LEVELS, engineFor } from "../js/ai.js";
import { Config } from "../js/config.js";
import { tr } from "../js/i18n.js";
import { Table, fingerprint } from "../js/table.js";
import { TUN } from "../js/engine.js";
import { FrameRecorder, gameView } from "./frames.js";

export const USERS = 10;                 // user1 .. user10 at the first start
export const NAME_MAX = 24;
// rooms one browser may make (owner, 2026-12-25: anyone makes rooms from the first page)
export const ROOMS_PER_CREATOR = 30;

const ID_CHARS = "ABCDEFGHJKMNPQRSTUVWXYZ";   // no I, L, O: easy to read out loud

// a fresh game id such as K7QX-42 (four letters, two digits)
// A room's passkey (owner, 2026-11-07): digits a player types to play in it. Since 2026-12-25 the
// room's creator types it, 4 to 6 digits, so it can be told over the phone; never made up by the
// server except for the admin (no passkey given: four random digits).
export function newPasskey(rand = cryptoRandom) { return String(Math.floor(rand() * 10000)).padStart(4, "0"); }
export function cleanPasskey(k) { const s = plainText(k ?? "").trim(); return /^\d{4,6}$/.test(s) ? s : null; }

// Wrong passkeys: after PASSKEY_TRIES wrong ones within PASSKEY_WAIT_MS a room takes no passkey
// for PASSKEY_WAIT_MS, so the 10 000 keys cannot be tried one after another.
export const PASSKEY_TRIES = 5, PASSKEY_WAIT_MS = 5 * 60e3;
export class PasskeyGate {
  constructor() { this.fails = []; }
  // "ok", "wrong" or "wait"
  check(given, key, now = Date.now()) {
    this.fails = this.fails.filter(t => now - t < PASSKEY_WAIT_MS);
    if (this.fails.length >= PASSKEY_TRIES) return "wait";
    if (cleanPasskey(given) === key) return "ok";
    this.fails.push(now);
    return "wrong";
  }
}

export function newGameId(rand = cryptoRandom) {
  let s = "";
  for (let i = 0; i < 4; i++) s += ID_CHARS[Math.floor(rand() * ID_CHARS.length)];
  return `${s}-${String(Math.floor(rand() * 100)).padStart(2, "0")}`;
}

// Which of the wanted seats a device gets. A seat held by a connected device of another
// token stays with it until that device leaves (Exit, or its connection closes); the same
// token (the same browser, reconnecting) takes its seats back.
//   humans: the seats of people; others: [{ token, seats }] of the other connected devices
export function claimSeats(want, humans, others, token) {
  const held = new Map();
  for (const o of others) for (const s of o.seats || []) held.set(s, o.token);
  const seats = [], taken = [];
  for (const s of new Set(want)) {
    if (!humans.includes(s)) continue;
    if (held.has(s) && !(token && held.get(s) === token)) taken.push(s); else seats.push(s);
  }
  return { seats, taken };
}

export function isGameId(s) { return typeof s === "string" && /^[A-Z]{4}-\d\d$/.test(s); }

export function cryptoRandom() {
  const a = new Uint32Array(1);
  crypto.getRandomValues(a);
  return a[0] / 4294967296;
}

// Where a room's dice come from (owner, 2026-12-26, #172, #174): setup.dice, picked by the admin per
// room, from the next throw on. "standard" (default, not stored) is cryptoRandom; "clock" is the system's
// time in microseconds. Two dice thrown together get nearly the same time, so it is mixed with a counter that
// moves on with every call; without it about half of all throws were pairs. Only dice use this:
// passkeys and game ids stay on cryptoRandom.
export const DICE_SOURCES = ["standard", "clock"];
export function diceRng(setup) { return setup.dice === "clock" ? clockRandom : cryptoRandom; }
export function withDice(setup, source) {
  if (!DICE_SOURCES.includes(source)) throw new Error("bad dice source");
  const { dice: _, ...rest } = setup;
  return source === "clock" ? { ...rest, dice: source } : rest;
}

const mix = x => {
  x ^= x >>> 16; x = Math.imul(x, 0x85ebca6b);
  x ^= x >>> 13; x = Math.imul(x, 0xc2b2ae35);
  return (x ^ x >>> 16) >>> 0;
};
let clockCalls = 0;
export function clockRandom(us) {
  if (us === undefined) us = (performance.timeOrigin + performance.now()) * 1000;
  clockCalls = (clockCalls + 0x9e3779b9) | 0;
  return mix(mix(Math.floor(us) % 4294967296 | 0) ^ clockCalls) / 4294967296;
}

// The admin's piece colors: one entry per color of Config.PIECE_COLORS, "#rrggbb" or null (the
// default). A color equal to its default is stored as null, so a later default change reaches it.
export function cleanColors(list, defaults = Config.PIECE_COLORS) {
  if (!Array.isArray(list) || list.length !== defaults.length) throw new Error("bad colors");
  return list.map((c, i) => {
    if (c === null || c === "") return null;
    if (typeof c !== "string" || !/^#[0-9a-f]{6}$/i.test(c)) throw new Error("bad colors");
    c = c.toLowerCase();
    return c === defaults[i] ? null : c;
  });
}

// the board's own colors, [surface, edge], checked the same way (defaults Config.BOARD_COLORS)
export const cleanBoard = list => cleanColors(list, Config.BOARD_COLORS);
// the points ring and bar per pawn color, checked the same way (defaults Config.RING_COLORS)
export const cleanRings = list => cleanColors(list, Config.RING_COLORS);

// The admin's game rules for the whole server (owner, 2026-11-06), as stored:
//   { all: { key: value }, 6: { ... }, 8: { ... }, 4: { ... } }
// "all" holds the rules of Config.RULES without `board`, the boards the rest. A value equal to
// its default is left out, so a later default change reaches it. Throws on a bad value.
export const RULE_BOARDS = [6, 8, 4];
const ruleDefault = (n, key) => Config.forBoard(n)[key];

export function cleanRules(input) {
  const src = input && typeof input === "object" ? input : {};
  const out = { all: {} };
  for (const n of RULE_BOARDS) out[n] = {};
  const value = (r, v, n) => {
    const bad = () => { throw new Error(`bad value for ${r.key}`); };
    const int = x => (Number.isInteger(x) && x >= r.min && x <= r.max ? x : bad());
    if (r.kind === "bool") return typeof v === "boolean" ? v : bad();
    if (r.kind === "int") return int(v);
    const len = r.len === "n" ? n : r.len;
    return Array.isArray(v) && v.length === len ? v.map(int) : bad();
  };
  for (const r of Config.RULES) {
    for (const where of r.board ? RULE_BOARDS : ["all"]) {
      const v = (src[where] || {})[r.key];
      if (v === undefined || v === null) continue;
      const n = where === "all" ? 6 : where, clean = value(r, v, n);
      if (JSON.stringify(clean) !== JSON.stringify(ruleDefault(n, r.key))) out[where][r.key] = clean;
    }
  }
  // what must hold together on every board
  for (const n of RULE_BOARDS) {
    const c = Config.forBoard(n, "beginner", "two", 10, rulesFor(out, n));
    if (c.marshal_points <= c.general_points) throw new Error("a marshal needs more points than a general");
    if (c.diamond_points <= c.marshal_points) throw new Error("a diamond needs more points than a marshal");
    if (c.crown_points <= c.diamond_points) throw new Error("a crown needs more points than a diamond");
    if (c.tunnel_last_corridor > n - 1) throw new Error(`${n}-color board: tunnels reach corridor ${n - 1} at most`);
    if (c.tunnel_max_skip > n - 2) throw new Error(`${n}-color board: a tunnel skips ${n - 2} corridors at most`);
  }
  return out;
}

// the rules of one board (n colors) for a new room's setup: the admin's values only, or null
export function rulesFor(stored, n) {
  const r = { ...((stored && stored.all) || {}), ...((stored && stored[n]) || {}) };
  return Object.keys(r).length ? r : null;
}

// every rule's default per board, for the admin page
export function ruleDefaults() {
  const out = {};
  for (const n of RULE_BOARDS) out[n] = Object.fromEntries(Config.RULES.map(r => [r.key, ruleDefault(n, r.key)]));
  return out;
}

export function cleanName(s) {
  if (typeof s !== "string") return null;
  s = s.replace(/\s+/g, " ").trim().slice(0, NAME_MAX);
  return s || null;
}

// Check a setup sent by a device; returns a clean copy or throws.
// seats: [{ user: id } | { ai: true }], each with its colors.
// The colors of seat i: two colors each (the seat's own and the one opposite) or one.
export function seatColors(mode, colors, i) { return mode === "two" ? [i, i + colors / 2] : [i]; }

// The admin changes who plays in a room (a test aid). Board, game type and dice stay. The same
// number of seats keeps the game going (only who sits there changes); another number starts
// the game again. seats: [{ user } | { ai: true }]
export function editSetup(old, seats, users) {
  const setup = checkSetup({ mode: old.mode, colors: old.colors, level: old.level, corridor: old.corridor, engine: old.engine,
    seats: (seats || []).map((s, i) => ({ ...(s.ai ? { ai: true } : { user: s.user }), colors: seatColors(old.mode, old.colors, i) })) }, users);
  if (old.rules) setup.rules = old.rules;          // the room keeps the rules it was made with
  if (old.dice) setup.dice = old.dice;             // where its dice come from
  if (old.type) setup.type = old.type;             // friendly or tournament
  if (old.byUser) setup.byUser = true;             // and who made it (no voice chat in a player's room)
  const keep = setup.players.length === old.players.length;
  if (keep && !old.autoRetry) delete setup.autoRetry;   // its moves were made without it
  return { setup, keep };
}

// A child picks the colors of a seat on the first page, until the first move of a person
// (owner, 2026-11-01). First come, first served: a color picked by another seat is taken; a
// color of a seat that has not picked yet (or of a computer) is swapped with the one given up.
// In the two-color game the seat names both its colors. Returns the new setup (the seat is
// marked `picked`) or throws.
export function pickColors(setup, seat, colors) {
  const players = setup.players.map(p => ({ ...p, colors: p.colors.slice() }));
  const me = players[seat];
  if (!Number.isInteger(seat) || !me || me.isAi) throw new Error("no such seat");
  const n = setup.mode === "two" ? 2 : 1;
  if (!Array.isArray(colors) || colors.length !== n || new Set(colors).size !== n ||
      colors.some(c => !Number.isInteger(c) || c < 0 || c >= setup.colors)) throw new Error("bad colors");
  const give = me.colors.filter(c => !colors.includes(c));
  for (const c of colors) {
    if (me.colors.includes(c)) continue;
    const j = players.findIndex((p, k) => k !== seat && p.colors.includes(c));
    if (j >= 0) {
      if (players[j].picked) throw new Error("color taken");
      players[j].colors[players[j].colors.indexOf(c)] = give.shift();
    } else give.shift();                                  // a free color: the given-up one stays free
  }
  me.colors = colors.slice();
  me.picked = true;
  return { ...setup, players };
}

// How many events stay when the colors change: those before the first move (a pick) of
// anybody; or -1 when a person has moved already and the colors are fixed.
export function colorsKeep(setup, events) {
  const t = new Table(setup, { autoDice: false });
  let keep = -1;
  for (let i = 0; i < events.length; i++) {
    const ev = events[i];
    if (ev.pick !== undefined) {
      if (keep < 0) keep = i;
      if (!setup.players[t.game.pending.player].isAi) return -1;
    }
    t.apply(ev);
  }
  return keep < 0 ? events.length : keep;
}

export function checkSetup(su, users) {
  if (!su || typeof su !== "object") throw new Error("no setup");
  const mode = su.mode === "one" ? "one" : su.mode === "two" ? "two" : null;
  const colors = Config.BOARDS.includes(su.colors) ? su.colors : null;
  const level = Object.keys(Config.LEVELS).includes(su.level) ? su.level : "beginner";
  if (!mode || !colors) throw new Error("bad mode or board");
  const corridor = (colors === 6 || colors === 8) && Config.CORRIDORS.includes(su.corridor) ? su.corridor : 10;
  const seats = Array.isArray(su.seats) ? su.seats : [];
  const max = mode === "two" ? colors / 2 : colors;
  if (seats.length < 2 || seats.length > max) throw new Error("bad number of players");
  const used = new Set(), seen = new Set();
  const engines = seats.filter(s => s && s.ai).length;
  let engineNo = 0;
  const players = seats.map((s, i) => {
    const cols = Array.isArray(s.colors) ? s.colors : [];
    if (cols.length !== (mode === "two" ? 2 : 1)) throw new Error("bad colors");
    for (const c of cols) {
      if (!Number.isInteger(c) || c < 0 || c >= colors || used.has(c)) throw new Error("bad colors");
      used.add(c);
    }
    // Engine players (owner): "Engine" alone, or "Engine 1", "Engine 2" ... when there are several.
    if (s.ai) return { name: engines > 1 ? `Engine ${++engineNo}` : "Engine", colors: cols, isAi: true, user: null };
    // a temporary player (owner, 2026-12-25): any name typed by the room's creator; the Lobby makes
    // the user (Lobby.createRoom) and puts its id in `user`
    if (s.user === undefined && typeof s.name === "string") {
      const name = cleanName(s.name);
      if (!name) throw new Error("bad player");
      return { name, colors: cols, isAi: false, user: null, temp: true };
    }
    const u = users.find(x => x.id === s.user);
    if (!u || seen.has(u.id)) throw new Error("bad player");
    seen.add(u.id);
    return { name: u.name, colors: cols, isAi: false, user: u.id, ...(u.temp ? { temp: true } : {}) };
  });
  if (!players.some(p => !p.isAi)) throw new Error("no human player");
  // the names of one room differ, so a child finds their own
  const names = players.filter(p => !p.isAi).map(p => p.name.toLowerCase());
  if (new Set(names).size !== names.length) throw new Error("same name twice");
  // autoRetry: rooms made from v3.2.14 on pass a useless stuck first try by themselves (Config auto_retry)
  return withEngine({ players, mode, colors, level, ...(corridor !== 10 ? { corridor } : {}), ...(mode === "two" ? { autoRetry: true } : {}) }, su.engine);
}

// The computer's level of a room (owner, 2026-11-07): beginner, intermediate or hard
// (ENGINE_LEVELS in js/ai.js). Kept in the setup only when it is not beginner, so the rooms made
// before it read as beginner, which is how their computer played. Returns a new setup.
export function withEngine(setup, engine) {
  const { engine: _, ...rest } = setup;
  return engine && engine !== "beginner" && Object.keys(ENGINE_LEVELS).includes(engine) ? { ...rest, engine } : rest;
}

// The numbers of one game for the room's stats (owner, 2026-12-25), per player:
//   points (the score now or at the end), place (0 = first, null = still playing), tunnel (a piece
//   of theirs went through a tunnel), hit (times a piece or hunter of theirs was captured), hits
//   (captures they made), generals and marshals (times a piece or hunter of theirs rose to that rank)
// Worked out by playing the events again; every move goes through Game._applyPlay.
export function gameStats(setup, events) {
  const t = new Table(setup, { autoDice: false }), g = t.game;
  const out = setup.players.map(p => ({ name: p.name, user: p.user, isAi: !!p.isAi, points: 0, place: null,
    tunnel: false, hit: 0, hits: 0, generals: 0, marshals: 0, dice: [0, 0, 0, 0, 0, 0] }));   // dice: how often 1 .. 6 came (#180)
  const apply = g._applyPlay.bind(g);
  g._applyPlay = play => {
    const p = g.turn, st = g.state;
    const kills = st.kills.map(a => a.slice()), hunt = st.hunters.map(h => (h ? h[3] : null));
    for (const s of play.steps || []) for (const c of s.captures || []) {
      out[p].hits++;
      out[g.ownerOf(c.victim)].hit++;
    }
    apply(play);
    const up = (q, before, after) => {
      if (before === null || after === null) return;
      const r0 = g.rank(before), r1 = g.rank(after);
      if (r0 < 1 && r1 >= 1) out[q].generals++;
      if (r0 < 2 && r1 >= 2) out[q].marshals++;
    };
    g.state.kills.forEach((a, col) => a.forEach((k, i) => up(g.owner[col], kills[col][i], k)));
    g.state.hunters.forEach((h, q) => up(q, hunt[q], h ? h[3] : null));
    g.state.pos.forEach((a, col) => a.forEach((r, i) => { if (r === TUN || g.state.tmark[col][i]) out[g.owner[col]].tunnel = true; }));
  };
  for (const ev of events) {
    if (ev.dice && g.pending) for (const v of ev.dice) out[g.pending.player].dice[v - 1]++;   // every die thrown; a gift six is not a throw
    t.apply(ev);
  }
  g.state.scores.forEach((s, p) => { out[p].points = s; });
  if (g.over) g.places.forEach((p, k) => { out[p].place = k; });
  return out;
}

// A room's stats over all its games (gameStats of each; owner, 2026-12-25), per player name:
// games, wins, the sums, tunnel in any game, and the rank in the room by points (ties share a rank).
export function roomStats(games) {
  const by = new Map();
  for (const gs of games) for (const s of gs) {
    const k = s.isAi ? s.name : s.name.toLowerCase();
    const o = by.get(k) || { name: s.name, isAi: s.isAi, games: 0, wins: 0, points: 0, tunnel: false, hit: 0, hits: 0, generals: 0, marshals: 0, dice: [0, 0, 0, 0, 0, 0] };
    if (s.dice) s.dice.forEach((n, i) => { o.dice[i] += n; });     // none: a game that ended before v3.12.0
    o.games++;
    if (s.place === 0) o.wins++;
    o.points += s.points;
    o.tunnel = o.tunnel || s.tunnel;
    for (const f of ["hit", "hits", "generals", "marshals"]) o[f] += s[f];
    by.set(k, o);
  }
  const list = [...by.values()].sort((a, b) => b.points - a.points || b.wins - a.wins);
  list.forEach((o, i) => { o.rank = i && list[i - 1].points === o.points && list[i - 1].wins === o.wins ? list[i - 1].rank : i + 1; });
  return list;
}

// One online game. The setup and the events are all that is stored.
// The admin's "place" (a test aid): the pieces as text, a line per color or per piece, e.g.
//   R: 5 y y y        B: z1 z2 z3 z4        R2 23        R2z 3  (or R2 z3)
// A piece in a tunnel shows as "t"; it may stay ("t"), but none is put into one.
// Track fields 1..L as on the board, z1.. the color's own nest (z1 just inside, the last one at the
// back; L+1.. still works), y (or 0) the yard. A line per piece moves that piece only (R2 = red 2).
// R2 p85 gives red 2 rank points 85 (its general / marshal look; owner, 2026-11-09): pushed to points
// as [color, piece, points]; the piece stays where it is.
const LETTERS = "RBGYNKPT";            // as js/debugcmd.js
// the admin's text as typed on a Persian phone keyboard: Persian and Arabic digits become 0-9, and the
// invisible direction marks and joiners go (owner, 2026-11-10: "G4 p۳۵" said "no such field")
export const plainText = t => String(t || "")
  .replace(/[\u06F0-\u06F9]/g, d => String(d.charCodeAt(0) - 0x6F0))
  .replace(/[\u0660-\u0669]/g, d => String(d.charCodeAt(0) - 0x660))
  .replace(/[\u200B-\u200F\u202A-\u202E\u2066-\u2069\uFEFF]/g, "");
export function placeText(g) {
  const L = g.L;
  return g.state.pos.map((a, col) => `${LETTERS[col]}: ` + a.map(r => (r === -1 ? "y" : r === TUN ? "t" : r >= L ? "z" + (r - L + 1) : String(g.absOf(col, r) + 1))).join(" ")).join("\n");
}

// the characters of w that are not plain ASCII, to show in an error ("p35 (U+0440)")
const odd = w => { const c = [...w].filter(x => x.charCodeAt(0) > 126); return c.length ? ` (${c.map(x => "U+" + x.charCodeAt(0).toString(16).toUpperCase().padStart(4, "0")).join(" ")})` : ""; };
export function parsePlace(text, g, points = []) {
  const L = g.L, pos = g.state.pos.map(a => a.slice());
  const field = (col, w) => {
    if (/^y$/i.test(w) || w === "0") return -1;
    if (/^t$/i.test(w)) return TUN;            // stays in its tunnel (Game.place refuses a new one)
    const z = /^z(\d+)$/i.exec(w);
    if (z) {
      const k = Number(z[1]);
      if (k < 1 || k > pos[col].length) throw new Error(`no such nest field: ${w}`);
      return L + k - 1;
    }
    const n = Number(w);
    if (!Number.isInteger(n) || n < 1 || n > L + pos[col].length) throw new Error(`no such field: ${w}${odd(w)}`);
    return n <= L ? g.relOf(col, n - 1) : n - 1;
  };
  const colorOf = (c, line) => {
    const col = LETTERS.indexOf(c.toUpperCase());
    if (col < 0 || col >= pos.length) throw new Error(`no such color: ${line.trim()}`);
    return col;
  };
  for (const line of plainText(text).split(/[\n;]+/)) {
    if (!line.trim()) continue;
    const pts = /^\s*([a-z])\s*(\d+)\s*:?\s*p\s*(\d+)\s*$/i.exec(line);   // R2 p85
    if (pts) {
      const col = colorOf(pts[1], line), i = Number(pts[2]) - 1;
      if (i < 0 || i >= pos[col].length) throw new Error(`no such piece: ${line.trim()}`);
      points.push([col, i, Number(pts[3])]);
      continue;
    }
    const one = /^\s*([a-z])\s*(\d+)\s*(z?)\s*:?\s*(\S+)\s*$/i.exec(line);   // R2 23 · R2z 3 · R2 z3
    if (one) {
      const col = colorOf(one[1], line), i = Number(one[2]) - 1;
      if (i < 0 || i >= pos[col].length) throw new Error(`no such piece: ${line.trim()}`);
      pos[col][i] = field(col, one[3] ? "z" + one[4] : one[4]);
      continue;
    }
    const m = /^\s*([a-z])\s*:?\s*(.*)$/i.exec(line);
    if (!m) throw new Error(`no such color: ${line.trim()}`);
    const col = colorOf(m[1], line);
    const ws = m[2].trim().split(/[\s,]+/).filter(Boolean);
    if (ws.length !== pos[col].length) throw new Error(`${LETTERS[col]} needs ${pos[col].length} fields`);
    pos[col] = ws.map(w => field(col, w));
  }
  return pos;
}

// The admin's debug commands for a room (a test aid), on the dice turns of the game. A dice turn
// is one turn of throwing: a second try (retry) belongs to the turn of the first throw.
//   rewind N         the game goes back to dice turn N (0 = the first) and throws it again with
//                    the same dice (a computer keeps its moves with them); N < 0 counts back
//                    from the last turn (-1: the one before it); "go drop N" is the old name
//   roll dice 3,6    the last dice turn is thrown again with these dice (as many as it had);
//                    "drop dice" is the old name
//   reset            the game starts again from the beginning, with the same players
export function parseDebug(text) {
  const s = plainText(text).trim().toLowerCase();
  if (s === "reset") return { reset: true };
  let m = /^(?:rewind|go\s+drop)\s+(-?\d+)$/.exec(s);
  if (m) return { go: +m[1] };
  m = /^(?:roll|drop)\s+dice\s+([1-6](?:[\s,]+[1-6])*)$/.exec(s);
  if (m) return { dice: m[1].split(/[\s,]+/).map(Number) };
  throw new Error("commands: rewind N · roll dice 3,6 · reset");
}

// the dice turns of a game: [{ at, player, dice }], at = index of the turn's first throw event
export function diceTurns(setup, events) {
  const t = new Table(setup, { autoDice: false }), out = [];
  let retry = false;
  for (const ev of events) {
    const g = t.game;
    if (ev.dice) {
      if (retry && out.length) out[out.length - 1].dice.push(ev.dice.slice());
      else out.push({ at: t.events.length, player: g.pending.player, dice: [ev.dice.slice()] });
      retry = false;
    } else if (ev.pick !== undefined) retry = g.pending.options[ev.pick].payload === "retry";
    else retry = false;
    const logFrom = g.log.length;
    t.apply(ev);
    // a stuck first try with nothing to keep throws the second try by itself (auto_retry)
    if (ev.dice && t.game.log.slice(logFrom).some(m => m && m.key === "log_autoretry")) retry = true;
  }
  return out;
}

// The room's type (owner, 2026-12-29, #179), picked by the admin: "friendly" (default, not stored) or
// "tournament", whose own rules the owner writes later; until then it plays like a friendly room.
export const ROOM_TYPES = ["friendly", "tournament"];
export function withType(setup, type) {
  if (!ROOM_TYPES.includes(type)) throw new Error("bad room type");
  const { type: _, ...rest } = setup;
  return type === "friendly" ? rest : { ...rest, type };
}

export class Room {
  // held: the game has not begun, nothing is thrown or moved until start() (not everyone is in, #177);
  // subs: people's seats the computer plays for now (their player left, #178)
  constructor(setup, events = [], rng = diceRng(setup), { held = false, subs = [] } = {}) {
    this.setup = setup;
    this.held = held;
    this.subs = subs;
    this.table = Table.replay(setup, events);
    this.table.game.rng = rng;
    this.ais = {};
    this._engines();
    this._go();
  }

  _go() {
    if (this.held) return;
    this.table.autoDice = true;
    this.table._settle();
    this._advance();
  }

  // everyone is in: the first throw. Returns { from, events, frames } like move()
  start() { return this._run(() => { this.held = false; this._go(); }); }

  // the computer plays these seats of people (and moves at once when it is their turn)
  setSubs(subs) { return this._run(() => { this.subs = subs; this._engines(true); if (!this.held) this._advance(); }); }

  _run(fn) {
    const from = this.events.length, frames = this._record(fn);
    return { from, events: this.events.slice(from), frames };
  }

  // the same room with other events or another setup
  _again(setup, events) { return new Room(setup, events, this.table.game.rng, { held: this.held, subs: this.subs }); }

  _auto(p) { return !!this.setup.players[p].isAi || this.subs.includes(p); }

  _engines(keep = false) {
    const old = keep ? this.ais : {};
    this.ais = {};
    this.setup.players.forEach((p, i) => { if (this._auto(i)) this.ais[i] = old[i] || engineFor(this.setup.engine); });
  }

  // the admin changes the computer's level: the moves made stay, the next ones use the new level
  setEngine(engine) {
    this.setup = withEngine(this.setup, engine);
    this._engines();
    return this.setup;
  }

  // the admin changes where the dice come from (DICE_SOURCES), from the next throw on
  setDice(source) {
    this.setup = withDice(this.setup, source);
    this.table.game.rng = diceRng(this.setup);
    return this.setup;
  }

  get events() { return this.table.events; }

  // may the seats still pick their colors? (no person has moved yet)
  colorsOpen() { return colorsKeep(this.setup, this.events) >= 0; }

  // A seat picks its colors (pickColors). Returns a new room with the new setup and the events
  // before the first move; the server answers the new throws and the computer's moves again.
  recolor(seat, colors) {
    const keep = colorsKeep(this.setup, this.events);
    if (keep < 0) throw new Error("the game has started");
    return this._again(pickColors(this.setup, seat, colors), this.events.slice(0, keep));
  }

  // A device's move. `seq` is the number of events the device has seen; `seats` the seats it
  // holds. Returns { from, events } (the new events) or throws with the reason.
  move(seq, ev, seats) {
    const g = this.table.game, from = this.events.length;
    if (seq !== from) throw new Error("stale");
    if (!g.pending || g.over) throw new Error("no decision");
    if (this.held) throw new Error("paused");
    if (!seats.includes(g.pending.player) || this._auto(g.pending.player)) throw new Error("not your turn");
    if (!ev || !Number.isInteger(ev.pick)) throw new Error("dice come from the server");
    if (!g.pending.options[ev.pick]) throw new Error("no such option");
    const frames = this._record(() => { this.table.apply({ pick: ev.pick }); this._advance(); });
    return { from, events: this.events.slice(from), frames };
  }

  // run fn and collect one frame per event it makes (server/frames.js)
  _record(fn) {
    const rec = new FrameRecorder();
    this.table.observer = rec;
    try { fn(); } finally { this.table.observer = null; }
    return rec.finish();
  }

  // the game as a device's page reads it (server/frames.js)
  gameView() { return gameView(this.table.game); }

  // The game after the first n events (n = null: now), and the frames of the events from n to
  // m, for the admin's replay mode on a page that has no rules engine.
  history(n, m) {
    const all = this.events, end = all.length;
    n = Math.max(0, Math.min(end, Number.isInteger(n) ? n : end));
    m = Math.max(n, Math.min(end, Number.isInteger(m) ? m : n));
    const t = Table.replay(this.setup, all.slice(0, n));
    const view = gameView(t.game);
    const rec = new FrameRecorder();
    t.observer = rec;
    for (let k = n; k < m; k++) {
      if (all[k].place) break;
      t.apply(all[k]);
    }
    return { at: n, view, frames: rec.finish() };
  }

  // where each turn starts in the events, and whose it is: [{ at, player, dice }] (replay mode)
  turns() {
    const t = Table.replay(this.setup, []), out = [{ at: 0, player: t.game.turn }];
    this.events.forEach((ev, k) => {
      const before = t.game.turn;
      t.apply(ev);
      if (t.game.turn !== before || ev.place || k === this.events.length - 1) out.push({ at: k + 1, player: t.game.turn });
    });
    return out;
  }

  // the admin puts the pieces somewhere else (text as in parsePlace); the turn starts again
  place(text) {
    const from = this.events.length;
    const points = [], place = parsePlace(text, this.table.game, points);
    this.table.apply({ place, ...(points.length ? { points } : {}) });
    if (!this.held) this._advance();
    return { from, events: this.events.slice(from) };
  }

  placeText() { return placeText(this.table.game); }

  // the admin's debug command (parseDebug): a new room from the events before that dice turn
  // and the turn's throw again (the same dice, or the given ones)
  debug(text) {
    const cmd = parseDebug(text);
    if (cmd.reset) return { turn: null, room: this._again(this.setup, []) };
    const turns = diceTurns(this.setup, this.events);
    if (!turns.length) throw new Error("no dice thrown yet");
    const k = cmd.dice ? turns.length - 1 : cmd.go < 0 ? turns.length - 1 + cmd.go : cmd.go;
    if (k < 0 || k >= turns.length) throw new Error(`no dice turn ${cmd.go} (0..${turns.length - 1})`);
    const first = turns[k].dice[0];
    if (cmd.dice && cmd.dice.length !== first.length) throw new Error(`this throw has ${first.length} dice`);
    let events = this.events.slice(0, turns[k].at).concat([{ dice: cmd.dice || first.slice() }]);
    if (!cmd.dice) {             // the same dice: the computers play on as before, up to a person
      const t = Table.replay(this.setup, events);
      for (let j = events.length; j < this.events.length; j++) {
        const ev = this.events[j], g = t.game;
        if ((ev.pick === undefined && !ev.dice) || !g.pending || !this.setup.players[g.pending.player].isAi) break;
        t.apply(ev);
      }
      events = t.events;
    }
    return { turn: k, room: this._again(this.setup, events) };
  }

  // replay (debug) mode's Continue (owner, 2026-11-05): the game goes on from the first n events;
  // the events after them are dropped and the next throw is a new one
  rewind(n) {
    if (!Number.isInteger(n) || n < 0 || n > this.events.length) throw new Error("no such position");
    return this._again(this.setup, this.events.slice(0, n));
  }

  // the dice turns as text, one per line: "#3 Naser 6 2 / 5 5" (a second try after the slash)
  turnsText() {
    return diceTurns(this.setup, this.events).map((t, i) =>
      `#${i} ${this.setup.players[t.player].name} ${t.dice.map(d => d.join(" ")).join(" / ")}`).join("\n");
  }

  // the computer players move at once; the devices show their moves one by one
  _advance() {
    const g = this.table.game;
    for (let k = 0; k < 5000 && g.pending && !g.over && g.pending.kind !== "dice" && this._auto(g.pending.player); k++)
      this.table.choose(this.ais[g.pending.player].choose(g));
  }

  fingerprint() { return fingerprint(this.table.game); }

  // this game's numbers for the room's stats (gameStats), worked out again only after a change
  stats() {
    if (this._statsFor !== this.events.length) { this._stats = gameStats(this.setup, this.events); this._statsFor = this.events.length; }
    return this._stats;
  }

  // what a plain page shows: whose decision, its options in English, the dice
  view(lang = "en") {
    const g = this.table.game, d = g.pending;
    const label = l => (Array.isArray(l) ? l.map(x => tr(lang, x)).join(" / ") : tr(lang, l));
    return {
      over: g.over, places: g.places, scores: g.state.scores, round: g.turnNo,
      pending: d && !g.over ? { player: d.player, kind: d.kind, dice: d.dice, options: d.options.map(o => label(o.label)) } : null,
      log: g.log.slice(-8).map(m => tr(lang, m)),
    };
  }

  result() {
    const g = this.table.game;
    return { places: g.places, scores: g.state.scores, names: this.setup.players.map(p => p.name), users: this.setup.players.map(p => p.user) };
  }
}
