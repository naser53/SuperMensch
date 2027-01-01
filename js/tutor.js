// The in-game guide (owner, 2026-12-25; issues #147 to #152; texts in js/tutor-strings.js from the
// owner's tutorial doc «مفاد آموزش سوپرمنش»):
//   - moment lessons: when a rule first comes up, or first becomes possible, for the player at this
//     device, a spotlight falls on that part of the board or the panel and a bubble explains it,
//     with «Got it» and «Stop teaching me» (and «Show me» for what the player could do now);
//     at most one lesson per turn; only the player concerned sees it;
//   - the "i" in a bubble opens the full rule card;
//   - "?" in the top bar: tap any part of the board or the panel to hear what it is (game taps do
//     nothing meanwhile), and the lesson list (understood ticks, read again, turn one back on,
//     start the guide again);
//   - a short intro of five cards the first time this device opens a game.
// The page has no rules engine (handoff 12.3): every lesson only reads what the server sent (the
// decision, its click-by-click sequences with the states after each step, the walls and castles of
// each state, what stops a piece). Numbers come from the room's own rules (game.cfg).
// What a player has understood is kept on this device (localStorage "supermensch-guide"), since
// the temporary users have no lasting account.

import { TUTOR } from "./tutor-strings.js";
import { RTL, num, shape } from "./i18n.js";
import { COLORS, WALL_SVG, castleSvg, tunnelSvg } from "./render3d.js";

const YARD = -1, TUN = -2;
const KEY = "supermensch-guide";
const CHECK_MS = 250;              // how often the guide looks for a lesson
const OPP_MS = 6000;               // an opponent's lesson closes by itself after this long
const OPP_STALE_MS = 9000;         // ... and is dropped if it could not show for this long
const OWN_STALE_MS = 60000;        // the player's own waits longer (another bubble may be open)
const OWN_PER_MOVE = 2;            // at most this many lessons on what one move of the player brought
const SNOOZE_TURNS = 2;            // a bubble closed without «Got it» comes again after this many rounds

// lessons: key, group (for the list), rule card behind its "i", and what must be on in the room
// (one: also in the one-color game). The order in LESSONS is the order of the list.
const L = (key, group, card, need) => ({ key, group, card, need });
const two = g => g.mode === "two";
const walls = g => !!g.cfg.walls, castles = g => !!(g.cfg.walls && g.cfg.castles);
const ranks = g => !!g.cfg.ranks, tunnels = g => !!g.cfg.tunnels_on;
export const LESSONS = [
  L("three_dice", "start", "gift_six", two), L("keep_two", "start", "double", two), L("retry", "start", "gift_six", two),
  L("gift_six", "start", "gift_six", two), L("two_dice", "start", "dice", two), L("one_die", "start", "dice", two), L("burnt", "start", null, null),
  L("double_six", "start", "double", two), L("double", "start", "double", two),
  L("card", "start", "card", g => two(g) && g.cfg.triple_dice_cards > 0),
  L("capture", "move", "capture", null), L("own_block", "move", null, two), L("six_first", "move", null, two),
  L("nest_near", "move", null, null), L("clean", "move", null, g => g.cfg.clean_piece_bonus > 0),
  L("nest_full", "move", "hunter", two),
  L("wall_own", "walls", "wall", walls), L("wall_opp", "walls", "wall", walls), L("wall_break", "walls", "wall", walls),
  L("castle_own", "walls", "castle", castles), L("castle_opp", "walls", "castle", castles), L("gate_right", "walls", "castle", walls),
  L("piece_points", "ranks", "ranks", ranks), L("near_general", "ranks", "ranks", ranks), L("general", "ranks", "ranks", ranks),
  L("marshal", "ranks", "ranks", ranks), L("ranked_enemy", "ranks", "ranks", ranks), L("demoted", "ranks", "ranks", ranks),
  L("nest_swap", "ranks", "ranks", g => ranks(g) && !!g.cfg.nest_swap),
  L("tunnel", "tunnel", "tunnel", tunnels), L("tunnel_pick", "tunnel", "tunnel", tunnels), L("debt", "tunnel", "tunnel", tunnels),
  L("hunter", "tunnel", "hunter", two), L("hunter_dir", "tunnel", "hunter", two),
  L("opp_wall", "opp", "wall", walls), L("opp_castle", "opp", "castle", castles), L("opp_tunnel", "opp", "tunnel", tunnels),
  L("opp_rank", "opp", "ranks", ranks), L("opp_hunter", "opp", "hunter", two),
  L("can_wall", "can", "wall", walls), L("can_castle", "can", "castle", castles),
  L("first_rooms", "first", null, null), L("first_search", "first", null, null), L("first_new", "first", null, null),
  L("first_passkey", "first", null, null), L("first_colors", "first", null, null),
];
const BY_KEY = new Map(LESSONS.map(l => [l.key, l]));
const GROUPS = ["first", "start", "move", "walls", "ranks", "tunnel", "opp", "can"];
// the first page (#153): which lesson, on which part, while that part shows; in this order
const FIRST = [
  ["first_colors", ".mini-board"], ["first_new", ".make .mk-seat"], ["first_passkey", '.make [data-mk="passkey"]'],
  ["first_rooms", "#roomlist .room-name"], ["first_search", "#rsearch"],
];
// the practice scenes (#154), in the order of SCENES in server/practice.js
const SCENES = ["out", "split", "hit", "pair", "wall", "castle", "general", "tunnel", "hunter"];
const CARDS = ["dice", "wall", "castle", "tunnel", "ranks", "hunter", "card", "double", "gift_six", "capture"];
// lessons with a small picture in their bubble, and the intro's cards on how the dice move the pieces
const PICTURES = new Set(["two_dice", "one_die", "nest_full", "general", "marshal"]);
const DICE_CARDS = ["intro_out", "intro_2", "intro_one", "intro_must"];
// these come even right after another lesson of the same decision: they explain what just opened
const FOLLOW_UP = new Set(["hunter_dir", "tunnel_pick"]);
// rewritten in v3.10.0 and shown at the moment itself: shown once more to who understood the old ones
const RENEWED = ["nest_full", "general", "marshal", "demoted", "burnt"];
// an opponent's lesson stays away once its own lesson is understood
const OWN_OF = { opp_wall: "wall_own", opp_castle: "castle_own", opp_tunnel: "tunnel", opp_rank: "general", opp_hunter: "hunter" };

function loadStore() {
  try {
    const s = JSON.parse(localStorage.getItem(KEY) || "{}");
    const seen = s.seen && typeof s.seen === "object" ? s.seen : {};
    if (s.dice === undefined) for (const k of RENEWED) delete seen[k];
    return { seen, off: !!s.off, intro: !!s.intro, dice: !!s.dice };      // dice: the intro's cards on the dice were shown
  } catch { return { seen: {}, off: false, intro: false, dice: false }; }
}

const esc = s => String(s).replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const pawnSvg = (c, x, y, s = 1) => `<g transform="translate(${x} ${y}) scale(${s})"><path d="M-7 14h14l-3-12h-8z" fill="${c}" stroke="#333" stroke-width="1"/><circle cy="-2" r="5.5" fill="${c}" stroke="#333" stroke-width="1"/></g>`;
const dieSvg = (x, y, v, s = 22) => {
  const P = { 1: [[0, 0]], 2: [[-1, -1], [1, 1]], 3: [[-1, -1], [0, 0], [1, 1]], 4: [[-1, -1], [1, -1], [-1, 1], [1, 1]],
    5: [[-1, -1], [1, -1], [0, 0], [-1, 1], [1, 1]], 6: [[-1, -1], [1, -1], [-1, 0], [1, 0], [-1, 1], [1, 1]] }[v];
  return `<g transform="translate(${x} ${y})"><rect x="${-s / 2}" y="${-s / 2}" width="${s}" height="${s}" rx="4" fill="#fff" stroke="#333" stroke-width="1.5"/>` +
    P.map(([a, b]) => `<circle cx="${a * s * 0.27}" cy="${b * s * 0.27}" r="${s * 0.08}" fill="#333"/>`).join("") + "</g>";
};

const cellSvg = (x, y, c = "#a8a294", fill = false) => `<circle cx="${x}" cy="${y}" r="7" fill="${fill ? c : "#fff"}" stroke="${c}" stroke-width="1.5"/>`;
const yardSvg = (x, y, c, r = 20) => `<circle cx="${x}" cy="${y}" r="${r}" fill="#f0e6c8" stroke="${c}" stroke-width="2" stroke-dasharray="4 3"/>`;
const crossSvg = (x, y) => `<path d="M${x - 9} ${y - 9}l18 18M${x + 9} ${y - 9}l-18 18" stroke="#d22" stroke-width="3.5" stroke-linecap="round"/>`;
const starSvg = (x, y, c) => `<path transform="translate(${x} ${y - 12})" d="M0 0l3.6 7.4 8.1 1.2-5.9 5.7 1.4 8.1L0 18.6l-7.2 3.8 1.4-8.1-5.9-5.7 8.1-1.2z" fill="${c}" stroke="#6b5600"/>`;
let arrowId = 0;
const arrowSvg = (d, c = "#666") => { const id = `tu-ar${arrowId++}`; return `<marker id="${id}" viewBox="0 0 8 8" refX="6" refY="4" markerWidth="5" markerHeight="5" orient="auto"><path d="M0 0l8 4-8 4z" fill="${c}"/></marker><path d="${d}" fill="none" stroke="${c}" stroke-width="2" marker-end="url(#${id})"/>`; };

export class Tutor {
  constructor(app) {
    this.app = app;
    this.store = loadStore();
    this.root = document.createElement("div");
    this.root.id = "tutor";
    document.body.appendChild(this.root);
    this.root.addEventListener("click", e => this.onClick(e));
    this.bubble = null;            // { key, anchor, el, ... } the open bubble
    this.helpOn = false;
    this.queue = [];               // lessons waiting for a move to land: { key, anchor, at, opp }
    this.pageSnooze = {};          // first-page lessons closed without «Got it»: not again on this visit
    this.newGame();
    this.lastCheck = 0;
  }

  newGame() {
    this.hide(false);
    this.turnShown = null;         // the turn that had its lesson
    this.decShown = null;          // ... and the decision
    this.snooze = {};              // lesson -> round before which it does not come again
    this.queue = [];
    this.suggested = null;         // a «you can build a wall now» that was shown: { key, cols }
    this.preview = null;           // «Show me»: the play drawn on the board
    this.cache = null;
  }

  save() { try { localStorage.setItem(KEY, JSON.stringify(this.store)); } catch { /* private mode */ } }

  get lang() { return this.app.lang; }
  get rtl() { return RTL.has(this.lang); }

  // a text of the guide with the room's numbers
  text(key, extra = {}) {
    const tab = TUTOR[this.lang] || TUTOR.en;
    const tmpl = tab[key] ?? TUTOR.en[key] ?? key;
    const p = { ...this.params(), ...extra };
    return shape(tmpl.replace(/\{(\w+)\}/g, (_, k) => (k in p ? num(this.lang, p[k]) : `{${k}}`)));
  }

  // the numbers in the texts: the room's rules (defaults of the 6-color board outside a game)
  params() {
    const g = this.app.game, c = g ? g.cfg : null;
    const d = { gift_six_turns: 4, triple_dice_cards: 3, clean_piece_bonus: 5, color_bonus: 60, wall_break: 15,
      general_points: 70, marshal_points: 100, general_mult: 2, marshal_mult: 3, general_bounty: 35, marshal_bounty: 50,
      tunnel_declare_range: 6, tunnel_costs: [80, 120, 160], gate_points: 6, threshold_extra: 20, track_len: 60, pushback_min: 7,
      corridor_points: [1, 3, 6, 10, 15, 23], gift_six_n: 6 };
    const v = k => (c && c[k] !== undefined ? c[k] : d[k]);
    const sep = this.lang === "fa" ? "، " : ", ", or = { fa: " یا ", de: " oder ", en: " or " }[this.lang] || " or ";
    const costs = v("tunnel_costs").slice(0, c ? Math.max(1, c.tunnel_max_skip || 3) : 3);
    const cp = v("corridor_points");
    return {
      gift: g && g.mode === "one" ? v("gift_six_n") : v("gift_six_turns"), cards: v("triple_dice_cards"),
      clean: v("clean_piece_bonus"), colorb: v("color_bonus"), wb: v("wall_break"),
      gp: v("general_points"), mp: v("marshal_points"), gm: v("general_mult"), mm: v("marshal_mult"),
      gb: v("general_bounty"), mb: v("marshal_bounty"), range: v("tunnel_declare_range"),
      costs: costs.length > 1 ? costs.slice(0, -1).map(x => num(this.lang, x)).join(sep) + or + num(this.lang, costs[costs.length - 1]) : String(costs[0]),
      back: v("pushback_min"), gate: v("gate_points"), thr: v("track_len") + v("threshold_extra"), c0: cp[0], cn: cp[cp.length - 1],
    };
  }

  // ------------------------------------------------------------ what this device is shown
  mine(p) { const o = this.app.online; return !!(o && o.seats.includes(p)); }

  allowed(key) {
    const g = this.app.game, l = BY_KEY.get(key);
    if (l && l.group === "first") return !this.store.seen[key] && !this.store.off && !this.pageSnooze[key];
    if (!g || !l || this.store.seen[key]) return false;
    if (l.need && !l.need(g)) return false;
    if (this.snooze[key] !== undefined && g.turnNo < this.snooze[key]) return false;
    if (OWN_OF[key] && this.store.seen[OWN_OF[key]]) return false;
    return true;
  }

  // every 40 ms from App.tick: keep the bubble on its anchor; now and then look for a lesson
  tick() {
    if (this.app.practice) { this.practiceTick(); return; }     // a practice scene has no moment lessons
    this.place();
    const now = performance.now();
    if (now - this.lastCheck < CHECK_MS) return;
    this.lastCheck = now;
    this.check(now);
  }

  check(now) {
    const app = this.app, g = app.game;
    if (!g) { this.checkFirstPage(); return; }
    if (!g || this.store.off || app.rp || this.helpOn || this.card || this.list || this.intro) return;
    // what the player's own last move brought does not wait for an opponent's bubble to close
    if (this.bubble && this.bubble.opp && this.queue.some(x => !x.opp && now >= x.at && this.allowed(x.key))) this.hide(false);
    if (this.bubble) {
      // the decision moved on under an open bubble of the player's own: closed without «Got it»
      if (!this.bubble.opp && this.bubble.dec !== g.pending && !this.bubble.keep) this.hide(true);
      return;
    }
    if (g.over || app.scoresMode) return;
    // lessons on what a move just did, once it has landed: shown at that moment, whoever's turn it is
    this.queue = this.queue.filter(q => now - q.at < (q.opp || q.key === "burnt" ? OPP_STALE_MS : OWN_STALE_MS));
    const ready = x => now >= x.at && this.allowed(x.key);
    let q = this.queue.findIndex(x => !x.opp && ready(x));
    if (q < 0) q = this.queue.findIndex(ready);
    if (q >= 0) { this.show(this.queue.splice(q, 1)[0]); return; }
    const dec = g.pending;
    if (!dec || dec.kind === "dice" || !this.mine(dec.player) || app.busy() || app.paused()) return;
    const sig = [dec, app.tunnelOpen, this.hunterPick(), JSON.stringify(this.store.seen).length].join("|");
    if (this.cache && this.cache.sig === sig) return;
    this.cache = { sig };
    // one lesson per decision about what can be done now; what the pieces already are, once per turn
    const found = this.detect(dec).find(x => this.allowed(x.key) &&
      (x.state ? this.turnShown !== this.turnKey() : this.decShown !== dec || FOLLOW_UP.has(x.key)));
    if (found) this.show({ ...found, dec });
  }

  // The first page (#153): the room list and the search, then the new room's form and its passkey,
  // then the colors of a picked name. One bubble at a time; the next comes once it is closed.
  checkFirstPage() {
    const setup = document.querySelector("#setup");
    if (this.store.off || this.intro || this.card || this.list) return;
    if (this.bubble) {
      if (!this.bubble.first || !setup || setup.hidden || !this.where(this.bubble.anchor)) this.hide(true);
      return;
    }
    if (!setup || setup.hidden || !Array.isArray(this.app.rooms)) return;   // the rooms first
    for (const [key, el] of FIRST) {
      if (!this.allowed(key)) continue;
      const e = document.querySelector(el);
      if (!e || !e.getBoundingClientRect().width) continue;
      this.show({ key, anchor: { el }, first: true });
      return;
    }
  }

  turnKey() { const g = this.app.game; return `${g.turnNo}:${g.turn}`; }

  hunterPick() {
    const sel = this.app.sel;
    return !!(sel && sel.ambig && sel.ambig.every(c => c.cand.step.mover[0] === "hn"));
  }

  // ------------------------------------------------------------ the lessons of a decision
  // Candidates for the player whose decision it is, most important first: what can be done now,
  // then what the dice brought, then what the player's pieces have become.
  detect(dec) {
    const g = this.app.game, p = dec.player, st = g.state, Ln = g.L, cfg = g.cfg;
    const cols = g.players[p].colors, own = new Set(cols);
    const out = [], add = (key, anchor, more = {}) => out.push({ key, anchor, ...more });
    const structs = g.structures(st);
    const dice = { board: { dice: true } };
    const pieceAt = m => (m[0] === "p" ? { board: { piece: [m[1], m[2]] } } : { board: { hunter: m[1] } });

    if (dec.kind === "play") {
      if (this.hunterPick()) add("hunter_dir", { board: { hunter: p } });
      const seqs = g.sequences(dec) || [];
      // a wall or castle the player could build with these dice
      if (cfg.walls) {
        const before = new Map();
        for (const [, s] of structs) if (own.has(s[1])) for (const a of s[2]) before.set(a, s[2].length);
        let wall = null, castle = null;
        for (const q of seqs) {
          const last = q.states[q.states.length - 1];
          if (!last) continue;
          for (const [, s] of g.structures(last)) {
            if (!own.has(s[1])) continue;
            const was = Math.max(0, ...s[2].map(a => before.get(a) || 0));
            const n = s[2].length, step = q.steps[q.steps.length - 1];
            const hit = { anchor: pieceAt(step.mover), q, cells: s[2] };
            if (n >= 3 && was < 3 && cfg.castles && !castle) castle = hit;
            else if (n >= 2 && was < 2 && !wall) wall = hit;
          }
        }
        if (castle) add("can_castle", castle.anchor, { rings: castle.cells, play: castle.q.option && castle.q.option.payload, cols });
        if (wall) add("can_wall", wall.anchor, { rings: wall.cells, play: wall.q.option && wall.q.option.payload, cols });
      }
      // captures the dice allow
      const caps = [];
      for (const q of seqs) for (const s of q.steps) for (const c of s.captures || []) caps.push(s.freed ? { ...c, freed: true } : c);
      const opp = c => { const x = structs.get(c.abs); return x && !own.has(x[1]) ? x : null; };
      const brk = caps.find(c => !c.gate_right && !c.freed && opp(c) && opp(c)[2].length === 2);
      if (brk) add("wall_break", { board: { cells: opp(brk)[2] } });
      const gr = caps.find(c => c.gate_right && opp(c));
      if (gr) add("gate_right", pieceAt(gr.victim));
      const rk = caps.find(c => g.rank(c.vkills) > 0);
      if (rk) add("ranked_enemy", pieceAt(rk.victim));
      if (caps.length) add("capture", pieceAt(caps[0].victim));
      const sw = seqs.find(q => q.steps.some(s => s.swap !== undefined && s.swap !== null));
      if (sw) add("nest_swap", pieceAt(sw.steps.find(s => s.swap !== undefined && s.swap !== null).mover));
      // opponents' walls and castles in the way
      const b = st.x && st.x.b ? Object.values(st.x.b) : [];
      const cb = b.find(x => x.castle), wb = b.find(x => !x.castle);
      if (cb) add("castle_opp", { board: { cells: cb.cells } });
      if (wb) add("wall_opp", { board: { cells: wb.cells } });
      // the dice themselves
      const d = dec.dice || [];
      // two dice, but only one color can move: only one die is played (rules 4.2), and why
      if (d.length === 2 && !d.includes(6) && seqs.length && seqs.every(q => q.steps.length === 1)) {
        const done = st.x && st.x.cc ? st.x.cc[p] : null;
        const movers = new Set(seqs.map(q => { const m = q.steps[0].mover; return m[0] === "p" ? m[1] : done; }));
        if (movers.size === 1 && cols.length > 1) {
          const can = [...movers][0];
          // the picture crosses out the second die: the one that cannot be played, if there is one
          const plays = v => seqs.some(q => q.steps[0].die === v), shown = plays(d[0]) ? d : [d[1], d[0]];
          out.unshift({ key: "one_die", anchor: dice, pic: { dice: shown, can, cannot: cols.find(c => c !== can) } });
        }
      }
      if (d.length === 2 && d[0] === d[1]) add(d[0] === 6 ? "double_six" : "double", dice);
      if (d.length === 2 && d[0] !== d[1] && seqs.some(q => q.steps.length === 2)) add("two_dice", dice);
      if (d.length >= 2 && seqs.length && seqs.every(q => q.steps.length < d.length)) add("burnt", dice);
    } else if (dec.kind === "keep") {
      const keep = dec.options.some(o => Array.isArray(o.payload));
      if (keep && cols.every(c => st.pos[c].every(r => r === YARD))) add("three_dice", dice);
      if (keep) add("keep_two", dice);
      if (dec.options.some(o => o.payload === "retry")) add("retry", { el: ".rb-retry" });
      if (g.stuck(p) && !(dec.dice || []).includes(6)) add("gift_six", dice);
    } else if (dec.kind === "pre_roll") {
      if (this.app.tunnelOpen !== null && this.app.tunnelOpen !== undefined) add("tunnel_pick", { el: ".tunc.on" });
      if (dec.options.some(o => Array.isArray(o.payload) && o.payload[0] === "tunnel")) add("tunnel", { el: ".rb-actions .tunc:not([disabled])" });
      if (g.turnNo >= 3 && dec.options.some(o => o.payload === "triple")) add("card", { el: ".rb-card" });
    }

    const he = g.hunterEligible(p, st);
    if (he !== null && he !== undefined) add("hunter", { board: { field: g.gate(he) } });
    for (const x of this.owned(st, p)) out.push({ ...x, state: true });
    return out;
  }

  // What the pieces of player p are in a state, most important first. id tells two of a kind
  // apart, so afterMove sees what a move brought.
  owned(st, p) {
    const g = this.app.game, Ln = g.L, cfg = g.cfg, cols = g.players[p].colors, own = new Set(cols);
    const out = [], add = (key, anchor, id = "", more = {}) => out.push({ key, anchor, id: `${key}|${id}`, ...more });
    const structs = g.structures(st);
    const full = st.x && st.x.cc ? st.x.cc[p] : null;
    if (full !== null && full !== undefined) add("nest_full", { board: { nest: full } }, full, { pic: { can: cols.find(c => c !== full), cannot: full } });
    const pieces = [];
    for (const c of cols) st.pos[c].forEach((r, i) => pieces.push({ c, i, r, k: st.kills[c][i] }));
    const pc = x => ({ board: { piece: [x.c, x.i] } });
    const h = st.hunters[p], hr = h ? g.rank(h[3]) : 0;
    for (const [key, rank] of [["marshal", 2], ["general", 1]]) {
      for (const x of pieces) if (g.rank(x.k) === rank) add(key, pc(x), [x.c, x.i], { pic: { can: x.c } });
      if (hr === rank) add(key, { board: { hunter: p } }, "hunter", { pic: { can: h[0] } });
    }
    for (const [, s] of structs) if (own.has(s[1])) add(s[2].length >= 3 ? "castle_own" : "wall_own", { board: { cells: s[2] } }, s[2]);
    if (st.scores[p] < 0) add("debt", { el: `.rb-players .chip[data-val="${p}"]` });
    for (const x of pieces) if (x.r >= Ln && !st.hit[x.c][x.i]) add("clean", pc(x), [x.c, x.i]);
    const near = pieces.find(x => g.rank(x.k) === 0 && x.k >= cfg.general_points - 20 && x.r >= 0 && x.r < Ln);
    if (near) add("near_general", pc(near));
    const pts = pieces.find(x => x.k > 0 && x.r !== YARD);
    if (pts) add("piece_points", pc(pts));
    const nn = pieces.find(x => x.r >= Ln - cfg.corridor_len && x.r < Ln);
    if (nn) add("nest_near", pc(nn));
    return out;
  }

  // ------------------------------------------------------------ hooks from the game (js/main.js)
  // An event has been applied (App.choose). dec: the decision it answered, before/after: the
  // states, entries: the steps that are being animated, end: when they have landed.
  afterMove(dec, opt, before, entries, end) {
    const g = this.app.game;
    if (!g || !dec || this.store.off || this.app.practice) return;
    const after = g.state, now = performance.now();
    // keep: the player's own stays open while the game goes on, until it is closed
    const queue = (key, anchor, opp = false, more = {}) => {
      if (!this.allowed(key) || this.queue.some(q => q.key === key)) return;
      this.queue.push({ key, anchor, opp, auto: opp ? OPP_MS : 0, keep: !opp, pic: more.pic, at: Math.max(now, more.at ?? end) + 150 });
    };
    // the player's own move built what the guide suggested: a short «well done» instead of the lesson
    if (this.mine(dec.player) && this.suggested && dec.kind === "play") {
      const own = new Set(this.suggested.cols), had = new Map();
      for (const [, s] of g.structures(before)) if (own.has(s[1])) for (const a of s[2]) had.set(a, s[2].length);
      for (const [, s] of g.structures(after)) {
        if (!own.has(s[1])) continue;
        const was = Math.max(0, ...s[2].map(a => had.get(a) || 0)), castle = s[2].length >= 3;
        if (castle ? was < 3 : was < 2) {
          this.store.seen[this.suggested.key] = true;
          this.store.seen[castle ? "castle_own" : "wall_own"] = true;
          this.save();
          const t = Math.max(0, end - now) + 300;
          setTimeout(() => this.app.flash(esc(this.text(castle ? "well_castle" : "well_wall"))), t);
          break;
        }
      }
      this.suggested = null;
    }
    // what the player's own move brought (a rank, a complete color, a wall, points ...): at the
    // moment that step lands, not at the player's next decision
    if (this.mine(dec.player) && !g.over) {
      const steps = entries && entries.length ? entries : [{ before, after }], ends = this.app.board.stepEnds || [], fresh = [];
      steps.forEach((e, k) => {
        const had = new Set(this.owned(e.before, dec.player).map(x => x.id));
        for (const x of this.owned(e.after, dec.player))
          if (!had.has(x.id) && this.allowed(x.key) && !fresh.some(f => f.key === x.key)) fresh.push({ ...x, at: entries && entries.length ? ends[k] ?? end : end });
      });
      for (const x of fresh.slice(0, OWN_PER_MOVE)) queue(x.key, x.anchor, false, x);
    }
    // a throw with no move at all for this device's player: burnt dice
    if (g.noMove && this.mine(g.noMove.player)) queue("burnt", { board: { dice: true } });
    // the player's own piece was hit and only lost a rank
    for (const e of entries || []) for (const c of e.step.captures || [])
      if (c.demoted && c.victim[0] === "p" && this.mine(g.owner[c.victim[1]])) queue("demoted", { board: { piece: [c.victim[1], c.victim[2]] } });
    // an opponent's first time: shown to the others around those pieces, the game goes on
    if (this.mine(dec.player) || !this.app.online || !this.app.online.seats.length) return;
    const pl = opt && opt.payload;
    if (Array.isArray(pl) && pl[0] === "tunnel") { queue("opp_tunnel", { board: { piece: [pl[1], pl[2]] } }, true); return; }
    if (dec.kind !== "play") return;
    const own = new Set(g.players[dec.player].colors), had = new Map();
    for (const [, s] of g.structures(before)) if (own.has(s[1])) for (const a of s[2]) had.set(a, s[2].length);
    for (const [, s] of g.structures(after)) {
      if (!own.has(s[1])) continue;
      const was = Math.max(0, ...s[2].map(a => had.get(a) || 0)), castle = s[2].length >= 3;
      if (castle && was < 3) { queue("opp_castle", { board: { cells: s[2] } }, true); return; }
      if (!castle && was < 2) { queue("opp_wall", { board: { cells: s[2] } }, true); return; }
    }
    for (const c of own) for (let i = 0; i < after.kills[c].length; i++)
      if (g.rank(after.kills[c][i]) > g.rank(before.kills[c][i])) { queue("opp_rank", { board: { piece: [c, i] } }, true); return; }
    if (after.hunters[dec.player] && !before.hunters[dec.player]) queue("opp_hunter", { board: { hunter: dec.player } }, true);
  }

  // A piece the player tapped cannot move (App.forbidMove): say why when the guide knows it.
  onForbid(pc, dice) {
    const g = this.app.game, dec = g && g.pending;
    if (!dec || !pc || pc[0] !== "p" || this.bubble || this.store.off || this.app.practice || !this.mine(dec.player)) return;
    const p = dec.player, st = g.state, cols = g.players[p].colors, r = st.pos[pc[1]][pc[2]];
    const anchor = { board: { piece: [pc[1], pc[2]] } };
    // a 6 must be played first by the piece on its gate (handoff 8: «six first»)
    if (dice.includes(6) && cols.some(c => st.pos[c].some(x => x === 0)) && !(r === 0) && this.allowed("six_first")) {
      this.show({ key: "six_first", anchor, dec, keep: true }); return;
    }
    // the field it would land on holds a piece of the same player
    if (r >= 0 && r < g.L) {
      const busy = new Set();
      for (const c of cols) st.pos[c].forEach(x => { if (x >= 0 && x < g.L) busy.add(g.absOf(c, x)); });
      if (dice.some(d => r + d < g.L && busy.has(g.absOf(pc[1], r + d))) && this.allowed("own_block"))
        this.show({ key: "own_block", anchor, dec, keep: true });
    }
  }

  // ------------------------------------------------------------ the spotlight and the bubble
  show(item) {
    const app = this.app, g = app.game;
    this.hide(false);
    if (item.key === "can_wall" || item.key === "can_castle") this.suggested = { key: item.key, cols: item.cols };
    const el = document.createElement("div");
    el.className = "tu-bubble" + (item.opp ? " opp" : "");
    el.dir = this.rtl ? "rtl" : "ltr";
    const l = BY_KEY.get(item.key);
    const info = l && l.card ? `<button class="tu-i" data-tu="card" data-card="${l.card}" title="${esc(this.text("more"))}">i</button>` : "";
    const show = item.play ? `<button class="btn" data-tu="show">${esc(this.text("show"))}</button>` : "";
    el.innerHTML = `<button class="tu-x" data-tu="close" aria-label="${esc(this.text("close"))}">×</button>${info}` +
      (PICTURES.has(item.key) ? `<div class="tu-pic">${this.lessonPic(item.key, item.pic)}</div>` : "") +
      `<p>${esc(this.text("b_" + item.key))}</p>` +
      (item.opp ? "" : `<div class="tu-btns"><button class="btn primary" data-tu="got">${esc(this.text("got"))}</button>${show}` +
        `<button class="btn link" data-tu="stop">${esc(this.text("stop"))}</button></div>`);
    const spot = document.createElement("div");
    spot.className = "tu-spot" + (item.opp ? " soft" : "");
    const rings = (item.rings || []).map(() => { const r = document.createElement("div"); r.className = "tu-ring"; return r; });
    this.root.append(spot, ...rings, el);
    this.bubble = { ...item, el, spot, ringEls: rings, until: item.opp ? performance.now() + (item.auto || OPP_MS) : 0 };
    if (!item.opp && g) {
      this.turnShown = this.turnKey();
      if (item.dec) this.decShown = item.dec;
    }
    this.place();
    if (g) app.render();
  }

  // gotIt: the lesson counts as understood. Closed otherwise, it comes again after a while.
  hide(snooze, gotIt = false) {
    const b = this.bubble;
    if (!b) return;
    b.el.remove(); b.spot.remove(); b.ringEls.forEach(r => r.remove());
    this.bubble = null;
    const g = this.app.game;
    if (gotIt) { this.store.seen[b.key] = true; this.save(); }
    else if (b.first) this.pageSnooze[b.key] = true;
    else if (snooze && g) this.snooze[b.key] = g.turnNo + SNOOZE_TURNS;
    if (b.opp && !gotIt && g) this.store.seen[b.key] = true;    // an opponent's lesson is shown once
    if (b.opp) this.save();
    if (this.preview) { this.preview = null; if (g) this.app.render(); }
  }

  // the screen circle of an anchor: { x, y, r }
  where(anchor) {
    if (!anchor) return null;
    if (anchor.board) return this.app.board.screenOf(anchor.board);
    if (anchor.el) {
      const e = document.querySelector(anchor.el);
      if (!e) return null;
      const r = e.getBoundingClientRect();
      if (!r.width) return null;
      // a part of the page: a rounded box round it, not a circle (a wide box would make a huge one)
      return { x: r.left + r.width / 2, y: r.top + r.height / 2, r: r.height / 2 + 6, w: r.width / 2 + 6 };
    }
    if (anchor.at) return { x: anchor.at[0], y: anchor.at[1], r: 0 };
    return null;
  }

  place() {
    const b = this.bubble;
    if (b) {
      if (b.until && !this.card && performance.now() > b.until) { this.hide(false); return; }
      const w = this.where(b.anchor);
      const vw = innerWidth, vh = innerHeight;
      if (w && w.r) {
        const hw = w.w || w.r;
        b.spot.style.display = "";
        b.spot.style.left = `${w.x - hw}px`; b.spot.style.top = `${w.y - w.r}px`;
        b.spot.style.width = `${2 * hw}px`; b.spot.style.height = `${2 * w.r}px`;
        b.spot.style.borderRadius = w.w ? "14px" : "50%";
      } else b.spot.style.display = "none";
      (b.rings || []).forEach((a, k) => {
        const s = this.app.board.screenOf({ field: a }), el = b.ringEls[k];
        if (!s) { el.style.display = "none"; return; }
        const r = s.r * 0.8;
        el.style.display = "";
        el.style.left = `${s.x - r}px`; el.style.top = `${s.y - r}px`; el.style.width = el.style.height = `${2 * r}px`;
      });
      const bw = b.el.offsetWidth, bh = b.el.offsetHeight;
      const cx = w ? w.x : vw / 2, cy = w ? w.y : vh / 2, r = w ? w.r : 0;
      let top = cy - r - bh - 12;
      if (top < 70) top = cy + r + 12;
      if (top + bh > vh - 8) top = Math.max(8, vh - bh - 8);
      const left = Math.min(Math.max(8, cx - bw / 2), vw - bw - 8);
      b.el.style.left = `${left}px`; b.el.style.top = `${top}px`;
    }
    if (this.say && performance.now() > this.say.until) { this.say.el.remove(); this.say = null; }
  }

  // ------------------------------------------------------------ clicks on the guide's own parts
  onClick(e) {
    const b = e.target.closest("[data-tu]");
    if (!b) {
      if (this.bubble && this.bubble.opp && e.target.closest(".tu-bubble")) this.hide(false);
      return;
    }
    const act = b.dataset.tu, g = this.app.game;
    e.stopPropagation();
    if (act === "got") this.hide(false, true);
    else if (act === "close") this.hide(true);
    else if (act === "stop") { this.store.off = true; this.save(); this.hide(false); }
    else if (act === "show") {
      const bb = this.bubble;
      if (bb && bb.play) {
        this.preview = bb.play;
        // the piece is selected as by a tap: its target fields light up with the die, ready to play
        const m = bb.play.steps && bb.play.steps[0] && bb.play.steps[0].mover, sel = this.app.sel;
        if (m && m[0] === "p" && sel && !sel.picks.length) sel.piece = m;
        bb.spot.classList.add("soft");          // no dimming: the targets must show
        this.app.render();
        clearTimeout(this.previewTimer);
        this.previewTimer = setTimeout(() => { this.preview = null; if (this.app.game) this.app.render(); }, 3500);
      }
    }
    else if (act === "card") this.openCard(b.dataset.card);
    else if (act === "card_close") this.closeCard();
    else if (act === "help_close") this.toggleHelp(false);
    else if (act === "list") this.openList();
    else if (act === "list_close") this.closeList();
    else if (act === "lesson") this.openLesson(b.dataset.key);
    else if (act === "again") { delete this.store.seen[b.dataset.key]; delete this.snooze[b.dataset.key]; this.save(); this.cache = null; this.openList(); }
    else if (act === "reset") this.openList(true);
    else if (act === "reset_yes") { this.store = { seen: {}, off: false, intro: false, dice: false }; this.save(); this.snooze = {}; this.cache = null; this.turnShown = null; this.openList(); }
    else if (act === "reset_no") this.openList();
    else if (act === "on") { this.store.off = false; this.save(); this.openList(); }
    else if (act === "scene") this.openPractice(+b.dataset.k);
    else if (act === "pr_close") this.leavePractice();
    else if (act === "pr_again") this.app.practiceScene(this.app.practice.scene);
    else if (act === "pr_next") this.app.practiceScene(this.app.practice.scene + 1);
    else if (act === "intro_next") this.introStep(1);
    else if (act === "intro_skip") this.closeIntro();
    if (g && act !== "show") this.app.render();
  }

  // ------------------------------------------------------------ rule cards (#149)
  cardHtml(card) {
    const p = this.params(), g = this.app.game;
    const rules = card === "capture" && g && !g.cfg.square_points ? "c_capture_rules_old" : `c_${card}_rules`;
    void p;
    return `<h3>${esc(this.text("c_" + card))}</h3>` +
      `<p><b>${esc(this.text("c_what"))}:</b> ${esc(this.text(`c_${card}_what`))}</p>` +
      `<p><b>${esc(this.text("c_rules"))}:</b> ${esc(this.text(rules))}</p>` +
      `<p class="tu-tip"><b>${esc(this.text("c_tip"))}:</b> ${esc(this.text(`c_${card}_tip`))}</p>`;
  }

  openCard(card, extra = "") {
    if (!CARDS.includes(card)) return;
    this.closeCard();
    const el = document.createElement("div");
    el.className = "tu-modal";
    el.dir = this.rtl ? "rtl" : "ltr";
    el.innerHTML = `<div class="tu-card">${extra}${this.cardHtml(card)}<div class="tu-btns"><button class="btn primary" data-tu="card_close">${esc(this.text("close"))}</button></div></div>`;
    el.addEventListener("click", e => { if (e.target === el) this.closeCard(); });
    this.root.appendChild(el);
    this.card = el;
  }

  closeCard() {
    if (!this.card) return;
    this.card.remove();
    this.card = null;
    if (this.bubble && this.bubble.until) this.bubble.until = performance.now() + OPP_MS;   // it stayed open with the card
  }

  // ------------------------------------------------------------ "?": tap a part to hear what it is (#150)
  toggleHelp(on = !this.helpOn) {
    this.helpOn = on;
    this.hide(false);
    if (this.say) { this.say.el.remove(); this.say = null; }
    if (this.helpBar) { this.helpBar.remove(); this.helpBar = null; }
    if (this.catcher) { this.catcher.remove(); this.catcher = null; }
    if (!on) { this.closeList(); this.app.render(); return; }
    // a clear layer over the game takes every tap, so nothing is played (greyed buttons too)
    const c = document.createElement("div");
    c.className = "tu-catch";
    c.addEventListener("click", e => this.helpTap(e));
    this.root.appendChild(c);
    this.catcher = c;
    const el = document.createElement("div");
    el.className = "tu-helpbar";
    this.root.appendChild(el);
    this.helpBar = el;
    this.drawHelpBar();
    this.app.render();
  }

  drawHelpBar() {
    const el = this.helpBar;
    if (!el) return;
    const g = this.app.game, dec = g && g.pending;
    const turn = !!(dec && dec.kind !== "dice" && this.mine(dec.player) && !g.over);
    el.dir = this.rtl ? "rtl" : "ltr";
    const html = `<span>${esc(turn ? this.text("help_turn") : this.text("help_start"))}</span>` +
      `<button class="btn" data-tu="list">${esc(this.text("lessons"))}</button>` +
      `<button class="btn${turn ? " primary hot" : ""}" data-tu="help_close">${esc(this.text("close"))}</button>`;
    if (el.innerHTML !== html) el.innerHTML = html;
    el.classList.toggle("turn", turn);
  }

  // a short explanation next to where the player tapped
  explain(html, x, y) {
    if (this.say) this.say.el.remove();
    const el = document.createElement("div");
    el.className = "tu-say";
    el.dir = this.rtl ? "rtl" : "ltr";
    el.innerHTML = html;
    this.root.appendChild(el);
    const w = el.offsetWidth, h = el.offsetHeight;
    el.style.left = `${Math.min(Math.max(8, x - w / 2), innerWidth - w - 8)}px`;
    el.style.top = `${y - h - 16 < 60 ? y + 18 : y - h - 16}px`;
    this.say = { el, until: performance.now() + 2500 + 60 * el.textContent.length };
  }

  // a tap in "?" mode: what is under it, on the panel or on the board
  helpTap(e) {
    const g = this.app.game;
    if (!g) { this.toggleHelp(false); return; }
    const under = document.elementsFromPoint(e.clientX, e.clientY).filter(x => !x.closest("#tutor"));
    const t = under[0];
    if (!t) return;
    if (t.closest(".tu-help-btn")) { this.toggleHelp(false); return; }    // the "?" button closes the mode
    if (!t.closest("#ribbon") && !t.closest(".hchoice") && !t.closest("#drop")) {   // the board
      if (t.tagName === "CANVAS") this.helpBoard(this.app.board.pick(e), e);
      return;
    }
    const me = this.me();
    let key = "none_here", extra = {};
    if (t.closest(".rb-roll")) key = "h_roll";
    else if (t.closest(".rb-retry")) key = "h_retry";
    else if (t.closest(".rb-card")) { key = "h_card"; extra = { n: g.cards[me] ?? 0 }; }
    else if (t.closest(".tunc")) key = "h_tun_btn";
    else if (t.closest(".undo")) key = "h_undo";
    else if (t.closest('[data-pay="gift"]') || t.closest(".chip .stuck")) ({ key, extra } = this.giftHelp(me));
    else if (t.closest(".chip")) key = "h_score";
    else if (t.closest('[data-act="scores"]')) key = "h_scores_btn";
    else if (t.closest('[data-act="hud"]') || t.closest(".hudpop")) key = "h_menu";
    this.explain(esc(this.text(key, extra)), e.clientX, e.clientY);
  }

  giftHelp(p) {
    const g = this.app.game;
    if (!g || p === null || !g.stuck(p) || !g.gift) return { key: "h_gift_none", extra: {} };
    const n = (g.mode === "one" ? g.cfg.gift_six_n : g.cfg.gift_six_turns) - (g.gift[p] || 0);
    return { key: "h_gift", extra: { n: Math.max(1, n) } };
  }

  // the first player this device plays (or null)
  me() {
    const o = this.app.online;
    return o && o.seats.length ? o.seats[0] : null;
  }

  // a tap on the board in "?" mode (App.boardClick)
  helpBoard(hit, ev) {
    const g = this.app.game, st = g.state, Ln = g.L, cl = g.cfg.corridor_len, me = this.me();
    const myCol = me !== null ? g.players[me].colors[0] : 0;
    let html = esc(this.text("none_here"));
    const structOf = a => { const s = g.structures(st).get(a); return s || null; };
    const structText = s => {
      const mine = me !== null && g.players[me].colors.includes(s[1]), castle = s[2].length >= 3;
      return esc(this.text(castle ? (mine ? "b_castle_own" : "b_castle_opp") : (mine ? "b_wall_own" : "b_wall_opp")));
    };
    if (hit.die !== undefined) html = esc(this.text("h_dice"));
    else if (hit.target !== undefined) html = esc(this.text("h_target"));
    else if (hit.tunnel) {
      const [, col, , a, b] = hit.tunnel, [, , T] = g.tunnelGeom(a, b);
      html = esc(this.text("h_tunnel", { owner: this.app.S(g.players[g.owner[col]].name), cost: g.tunnelCost(a, b), len: T }));
    } else if (hit.piece) html = this.pieceHelp(hit.piece);
    else if (hit.field !== undefined) {
      const a = hit.field, s = structOf(a);
      if (s) html = structText(s);
      else if (a % cl === 0) html = esc(this.text("h_gate"));
      else if (a % cl === cl - 1) html = esc(this.text("h_threshold"));
      else html = esc(this.text("h_field", { n: ((a - g.gate(myCol)) % Ln + Ln) % Ln + 1 }));
    } else if (hit.part) html = esc(this.text(hit.part.kind === "yard" ? "h_yard" : "h_nest"));
    const x = ev && ev.clientX !== undefined ? ev.clientX : innerWidth / 2, y = ev && ev.clientY !== undefined ? ev.clientY : innerHeight / 2;
    this.explain(html, x, y);
  }

  // a piece: its owner, rank, own points, and what capturing it is worth now
  pieceHelp(m) {
    const g = this.app.game, st = g.state, c = g.cfg, Ln = g.L;
    const rankName = k => this.text(["h_soldier", "h_general", "h_marshal"][g.rank(k)]);
    if (m[0] === "hn") {
      const h = st.hunters[m[1]];
      const k = h ? h[3] : 0;
      return esc(`${this.app.S(g.players[m[1]].name)} · ${this.text("h_hunter_piece")} · ${rankName(k)} · ${num(this.lang, k)}`);
    }
    const [, col, i] = m, r = st.pos[col][i], k = st.kills[col][i];
    const owner = this.app.S(g.players[g.owner[col]].name);
    if (r === YARD || r === TUN || r >= Ln) return esc(this.text("h_piece_safe", { owner, rank: rankName(k), pts: k }));
    let worth;
    if (c.square_points) worth = r === 0 ? c.gate_points : r === Ln - 1 ? Ln + c.threshold_extra : r + 1;
    else {
      const cp = c.corridor_points;
      worth = cp[Math.min(Math.floor(r / c.corridor_len), cp.length - 1)] + (r === 0 ? c.gate_bonus : 0) + (r === Ln - 1 ? c.threshold_bonus : 0);
    }
    worth += g.bounty(k);
    return esc(this.text("h_piece", { owner, rank: rankName(k), pts: k, worth }));
  }

  // ------------------------------------------------------------ the lesson list (#151)
  openList(asking = false) {
    this.closeList();
    const g = this.app.game;
    const el = document.createElement("div");
    el.className = "tu-modal";
    el.dir = this.rtl ? "rtl" : "ltr";
    const usable = LESSONS.filter(l => !g || !l.need || l.need(g));
    const item = l => {
      const seen = !!this.store.seen[l.key];
      return `<li class="${seen ? "seen" : ""}"><button class="tu-lesson" data-tu="lesson" data-key="${l.key}">${seen ? "✓ " : ""}${esc(this.text("l_" + l.key))}</button>` +
        (seen ? `<button class="btn small" data-tu="again" data-key="${l.key}" title="${esc(this.text("again"))}">↺</button>` : "") + "</li>";
    };
    const group = (title, list) => list.length ? `<h4>${esc(title)}</h4><ul>${list.map(item).join("")}</ul>` : "";
    const seen = usable.filter(l => this.store.seen[l.key]), notYet = usable.filter(l => !this.store.seen[l.key]);
    const byGroup = list => GROUPS.map(gr => group(this.text("g_" + gr), list.filter(l => l.group === gr))).join("");
    el.innerHTML = `<div class="tu-card tu-list">` +
      `<div class="tu-head"><h3>${esc(this.text("lessons"))}</h3><button class="btn" data-tu="list_close">${esc(this.text("close"))}</button></div>` +
      (this.store.off ? `<p class="tu-off">${esc(this.text("guide_off"))} <button class="btn primary" data-tu="on">${esc(this.text("guide_on"))}</button></p>` : "") +
      (g && g.mode === "one" ? "" : `<h3 class="tu-sub">${esc(this.text("practice"))}</h3><p class="muted small">${esc(this.text("practice_hint"))}</p>` +
        `<div class="tu-scenes">${SCENES.map((k, i) => `<button class="btn" data-tu="scene" data-k="${i}">${num(this.lang, i + 1)}. ${esc(this.text("p_" + k))}</button>`).join("")}</div>`) +
      (seen.length ? `<h3 class="tu-sub">${esc(this.text("understood"))}</h3>${byGroup(seen)}` : "") +
      (notYet.length ? `<h3 class="tu-sub">${esc(this.text("not_yet"))}</h3>${byGroup(notYet)}` : "") +
      `<div class="tu-btns">` + (asking
        ? `<span>${esc(this.text("reset_ask"))}</span><button class="btn primary" data-tu="reset_yes">${esc(this.text("yes"))}</button><button class="btn" data-tu="reset_no">${esc(this.text("no"))}</button>`
        : `<button class="btn" data-tu="reset">${esc(this.text("reset"))}</button>`) + "</div></div>";
    el.addEventListener("click", e => { if (e.target === el) this.closeList(); });
    this.root.appendChild(el);
    this.list = el;
  }

  closeList() { if (this.list) { this.list.remove(); this.list = null; } }

  // a lesson from the list: its rule card with the bubble's text on top, or the bubble's text alone
  openLesson(key) {
    const l = BY_KEY.get(key);
    if (!l) return;
    const top = (PICTURES.has(key) ? `<div class="tu-pic">${this.lessonPic(key)}</div>` : "") + `<p class="tu-lead">${esc(this.text("b_" + key))}</p>`;
    if (l.card) { this.openCard(l.card, top); return; }
    this.closeCard();
    const el = document.createElement("div");
    el.className = "tu-modal";
    el.dir = this.rtl ? "rtl" : "ltr";
    el.innerHTML = `<div class="tu-card"><h3>${esc(this.text("l_" + key))}</h3>${top}<div class="tu-btns"><button class="btn primary" data-tu="card_close">${esc(this.text("close"))}</button></div></div>`;
    el.addEventListener("click", e => { if (e.target === el) this.closeCard(); });
    this.root.appendChild(el);
    this.card = el;
  }

  // ------------------------------------------------------------ practice scenes (#154)
  // A scene opens over the page in a frame of its own (?practice=<n>), so a game that is going on
  // stays as it is behind it. Inside the frame the game page runs the scene (App.startPractice) with
  // a bar that says what to do, and a card at the end.
  openPractice(k) {
    if (this.frame) return;
    const el = document.createElement("iframe");
    el.className = "tu-frame";
    el.title = this.text("practice");
    el.src = `${location.pathname}?practice=${k + 1}`;
    this.root.appendChild(el);
    this.frame = el;
    this.onFrame = e => { if (e.origin === location.origin && e.source === el.contentWindow && e.data === "practice-close") this.closePractice(); };
    addEventListener("message", this.onFrame);
  }

  closePractice() {
    if (!this.frame) return;
    removeEventListener("message", this.onFrame);
    this.frame.remove();
    this.frame = null;
  }

  // inside the frame: back to the page under it (opened on its own: the first page)
  leavePractice() {
    if (parent !== window) parent.postMessage("practice-close", location.origin);
    else location.href = location.pathname;
  }

  practiceBar(error = false) {
    const pr = this.app.practice;
    if (!this.prBar) { this.prBar = document.createElement("div"); this.root.appendChild(this.prBar); }
    this.prBar.className = "tu-prbar" + (error ? " err" : "");
    this.prBar.dir = this.rtl ? "rtl" : "ltr";
    const key = pr.key || SCENES[pr.scene];
    this.prBar.innerHTML = `<div><b>${num(this.lang, pr.scene + 1)}. ${esc(this.text("p_" + key))}</b><p>${esc(this.text(error ? "practice_error" : "q_" + key))}</p></div>` +
      `<div class="tu-btns"><button class="btn small" data-tu="pr_again">${esc(this.text("pr_again"))}</button>` +
      `<button class="btn small" data-tu="pr_close">${esc(this.text("close"))}</button></div>`;
    document.body.style.setProperty("--pr-bar", `${this.prBar.offsetHeight}px`);      // the board's hints come under it
    if (pr.status === "go" && this.prEnd) { this.prEnd.remove(); this.prEnd = null; }
  }

  practiceError() { this.practiceBar(true); }

  // the scene is over and its last move has landed: the card with «again» and «next»
  practiceTick() {
    const app = this.app, pr = app.practice;
    if (!this.prBar) this.practiceBar();
    if (pr.status === "go" || pr.shown || !app.game || app.online.queue.length || app.busy()) { pr.idle = 0; return; }
    if (!pr.idle) { pr.idle = performance.now(); return; }
    if (performance.now() - pr.idle < 900) return;               // the points over the piece first
    pr.shown = true;
    const ok = pr.status === "done", more = ok && pr.scene + 1 < (pr.scenes || SCENES.length);
    const el = document.createElement("div");
    el.className = "tu-prend" + (ok ? " ok" : "");
    el.dir = this.rtl ? "rtl" : "ltr";
    el.innerHTML = `<p>${ok ? "✓ " : ""}${esc(this.text(ok ? "pr_done" : "pr_fail"))}</p><div class="tu-btns">` +
      `<button class="btn${ok ? "" : " primary"}" data-tu="pr_again">${esc(this.text("pr_again"))}</button>` +
      (more ? `<button class="btn primary" data-tu="pr_next">${esc(this.text("pr_next"))}</button>` : "") +
      `<button class="btn${ok && !more ? " primary" : ""}" data-tu="pr_close">${esc(this.text("close"))}</button></div>`;
    this.root.appendChild(el);
    this.prEnd = el;
  }

  // ------------------------------------------------------------ the short intro (#152)
  // Eight cards the first time this device opens a game (the one-color game: the first card and
  // «every 6 throws again»). The cards on the dice (v3.10.0) also come once to who saw the older intro. Reset in the lesson list brings it back.
  maybeIntro() {
    const g = this.app.game;
    if (!g || this.store.off || this.intro || this.app.practice) return;
    if (this.store.intro && (this.store.dice || g.mode === "one")) return;
    this.introCards = g.mode === "one" ? ["intro_1", "intro_six"] : this.store.intro ? DICE_CARDS
      : ["intro_1", ...DICE_CARDS, "intro_3", "intro_4", "intro_5"];
    this.introAt = 0;
    const el = document.createElement("div");
    el.className = "tu-modal tu-intro";
    this.root.appendChild(el);
    this.intro = el;
    this.introStep(0);
  }

  introStep(d) {
    this.introAt += d;
    if (this.introAt >= this.introCards.length) { this.closeIntro(); return; }
    const el = this.intro, k = this.introCards[this.introAt], last = this.introAt === this.introCards.length - 1;
    el.dir = this.rtl ? "rtl" : "ltr";
    el.innerHTML = `<div class="tu-card"><div class="tu-pic">${this.introPic(k)}</div><p>${esc(this.text(k))}</p>` +
      `<div class="tu-dots">${this.introCards.map((_, i) => `<i class="${i === this.introAt ? "on" : ""}"></i>`).join("")}</div>` +
      `<div class="tu-btns"><button class="btn link" data-tu="intro_skip">${esc(this.text("skip"))}</button>` +
      `<button class="btn primary" data-tu="intro_next">${esc(this.text(last ? "start" : "next"))}</button></div></div>`;
  }

  closeIntro() {
    if (!this.intro) return;
    this.intro.remove();
    this.intro = null;
    this.store.intro = true;
    if (this.introCards.includes(DICE_CARDS[0])) this.store.dice = true;
    this.save();
  }

  // the picture of a lesson; p: the dice and colors of this moment (from the list: an example)
  lessonPic(key, p) {
    if (key === "two_dice") return this.introPic("intro_2");
    if (key === "one_die") return this.introPic("intro_one", p);
    const C = COLORS, q = { can: 0, cannot: 3, ...p }, s = body => `<svg viewBox="0 0 160 80" width="200" height="100" aria-hidden="true">${body}</svg>`;
    if (key === "nest_full")          // the full nest; one die for the other color; a 6 brings the hunter
      return s([0, 1, 2, 3].map(i => cellSvg(26 + i * 18, 16, C[q.cannot]) + pawnSvg(C[q.cannot], 26 + i * 18, 11, 0.6)).join("") +
        '<path d="M104 16l5 6 10-13" fill="none" stroke="#4f9a2a" stroke-width="3.5"/>' +
        dieSvg(22, 56, 4) + dieSvg(48, 56, 2) + crossSvg(48, 56) + '<path d="M78 34v40" stroke="#ccc"/>' + dieSvg(98, 56, 6) + arrowSvg("M114 56h14") + pawnSvg(C[q.cannot], 143, 53, 0.9));
    // a rank: what it brings, and how far back a hit sends it
    const m = key === "marshal", t = this.text("times", { n: this.params()[m ? "mm" : "gm"] }), back = this.text("minus", { n: this.params().back });
    return s([0, 1, 2, 3, 4, 5].map(i => cellSvg(20 + i * 24, 64)).join("") + pawnSvg(C[q.can], 140, 50, 1.1) + starSvg(140, 26, m ? "#f2c200" : "#cfd3d8") +
      `<text x="112" y="32" text-anchor="middle" font-size="15" font-weight="700" fill="#4f9a2a">${esc(t)}</text>` +
      arrowSvg("M126 52Q76 26 24 54", "#b83b37") + `<text x="66" y="30" text-anchor="middle" font-size="15" font-weight="700" fill="#b83b37">${esc(back)}</text>` +
      `<g opacity=".45">${pawnSvg(C[q.can], 20, 55, 0.8)}</g>`);
  }

  introPic(k, p) {
    const C = COLORS, s = body => `<svg viewBox="0 0 160 80" width="200" height="100" aria-hidden="true">${body}</svg>`;
    if (k === "intro_1") {
      let b = '<circle cx="80" cy="40" r="34" fill="#f0e6c8" stroke="#b59c6c" stroke-width="3"/>';
      for (let a = 0; a < 12; a++) b += `<circle cx="${80 + 26 * Math.cos(a * Math.PI / 6)}" cy="${40 + 26 * Math.sin(a * Math.PI / 6)}" r="3.4" fill="#fff" stroke="#a8a294"/>`;
      return s(b + pawnSvg(C[0], 54, 30, 0.9) + pawnSvg(C[1], 104, 36, 0.9) + pawnSvg(C[2], 78, 54, 0.9));
    }
    if (k === "intro_2") return s(dieSvg(44, 30, 5) + dieSvg(72, 30, 2) + pawnSvg(C[0], 104, 40) + pawnSvg(C[3], 128, 40) +
      '<path d="M44 46q20 26 58 4M72 46q30 30 54 4" fill="none" stroke="#999" stroke-dasharray="3 3"/>');
    // a 6 takes a piece out of the yard to its gate
    if (k === "intro_out") return s(yardSvg(42, 42, C[0]) + pawnSvg(C[0], 42, 38, 0.9) + dieSvg(80, 16, 6) + arrowSvg("M64 42h30") +
      cellSvg(112, 50, C[0], true) + pawnSvg(C[0], 112, 38, 0.9) + cellSvg(131, 50) + cellSvg(150, 50));
    // only one color can move: one die is played, the other burns
    if (k === "intro_one") {
      const q = { dice: [5, 3], can: 0, cannot: 3, ...p };
      return s(dieSvg(20, 26, q.dice[0]) + dieSvg(20, 56, q.dice[1]) + crossSvg(20, 56) +
        pawnSvg(C[q.can], 56, 20, 0.9) + arrowSvg("M70 24h26") + [106, 124, 142].map(x => cellSvg(x, 26)).join("") + '<path d="M44 42h108" stroke="#ddd"/>' +
        yardSvg(56, 61, C[q.cannot], 15) + pawnSvg(C[q.cannot], 56, 58, 0.8) + arrowSvg("M78 61h22", "#bbb") + crossSvg(116, 61));
    }
    // with a 6 one color plays both dice: out with the 6, on with the other
    if (k === "intro_must") return s(dieSvg(48, 14, 6) + dieSvg(108, 14, 4) + yardSvg(20, 54, C[0], 15) + pawnSvg(C[0], 20, 51, 0.8) + arrowSvg("M36 40Q48 28 58 42") +
      cellSvg(64, 60, C[0], true) + arrowSvg("M72 44Q104 20 134 42") + [82, 100, 118].map(x => cellSvg(x, 60)).join("") + cellSvg(140, 60) + pawnSvg(C[0], 140, 50, 0.8));
    if (k === "intro_3") return s(`<svg x="14" y="10" width="64" height="56" viewBox="0 4 46 38">${WALL_SVG}</svg><svg x="88" y="6" width="64" height="64" viewBox="0 0 64 64">${castleSvg(C[1])}</svg>`);
    if (k === "intro_4") return s(pawnSvg(C[0], 80, 46, 2) + '<path d="M80 2l3.6 7.4 8.1 1.2-5.9 5.7 1.4 8.1L80 20.6l-7.2 3.8 1.4-8.1-5.9-5.7 8.1-1.2z" fill="#f2c200" stroke="#8a6d00"/>');
    if (k === "intro_5") return s(`<svg x="30" y="10" width="60" height="60" viewBox="0 0 44 44">${tunnelSvg(C[2])}</svg>` +
      '<circle cx="118" cy="40" r="20" fill="#fff" stroke="#2b2b2b" stroke-width="2.5"/><text x="118" y="49" text-anchor="middle" font-size="26" font-weight="700" fill="#2b2b2b">?</text>');
    return s(dieSvg(64, 40, 6, 34) + '<path d="M96 22a20 20 0 1 1-4 26" fill="none" stroke="#b83b37" stroke-width="3"/><path d="M90 18l8 4-6 6" fill="none" stroke="#b83b37" stroke-width="3"/>');
  }

  // ------------------------------------------------------------ the game's own drawing
  // called at the end of App.render: the help bar follows whose turn it is
  rendered() {
    if (this.helpBar) this.drawHelpBar();
  }
}
