// Practice scenes of the in-game guide (issue #154; the owner's tutorial doc, section 4): small set
// positions with known dice, where a player tries one rule. Nothing is stored: the page sends the
// scene and every pick made so far (POST /api/practice {scene, picks}), and the scene is built again
// and played up to there, so the rules stay on the server. Seat 0 is the player, seat 1 the rival.
import { Table } from "../js/table.js";
import { M } from "../js/i18n.js";
import { FrameRecorder, gameView } from "./frames.js";

const Y = -1, MAX_PICKS = 40;
const YARD4 = [Y, Y, Y, Y];
const RIVAL = [1, 2, 4];                    // a rival with every piece in the yard passes with these dice

// me, rival: the two colors of each · pos: color -> its pieces, counted from its own gate (0)
// (the other colors wait in the yard) · points: [[color, piece, points]] · score: the player's points
// (with one color on the track only one die is played, so most scenes have a piece of each)
// dice: the player's throws, in order · rounds: the rival's turn passes and the player goes on
// done(t): the goal is reached · lost(t): it can no longer be reached (else: the turn or the dice ended)
export const SCENES = [
  { key: "out", dice: [[6, 3, 2], [6, 3, 2]], done: t => t.pos(0).includes(3) },
  { key: "split", pos: { 0: [2, Y, Y, Y], 3: [2, Y, Y, Y] }, dice: [[4, 2], [4, 2]], rounds: true,
    // once a die for each of two pieces, once both dice with one piece, in any order
    done: t => t.plays.some(p => movers(p) === 2) && t.plays.some(p => movers(p) === 1) },
  { key: "hit", pos: { 0: [3, Y, Y, Y], 3: [10, Y, Y, Y], 1: [58, Y, Y, Y] }, dice: [[5, 1]], done: t => t.captures.length > 0 },
  { key: "pair", pos: { 0: [2, Y, Y, Y], 3: [10, Y, Y, Y] }, dice: [[3, 3], [3], [1]], done: t => t.game.turn !== 0 && !t.left.length },
  { key: "wall", me: [1, 4], rival: [0, 3], pos: { 1: [5, 6, Y, Y], 4: [5, Y, Y, Y], 0: [19, 20, Y, Y] }, dice: [[3, 5]],
    done: t => t.captures.length === 2 },
  { key: "castle", pos: { 3: [26, Y, Y, Y], 1: [48, 49, 50, Y] }, dice: [[6, 4]],
    done: t => t.captures.some(c => c.gate_right) },
  { key: "general", pos: { 0: [21, Y, Y, Y], 3: [10, Y, Y, Y], 1: [15, Y, Y, Y] }, points: [[0, 0, 60]], dice: [[4, 2]],
    done: t => t.game.rank(t.game.state.kills[0][0]) === 1 },
  { key: "tunnel", tunnels: true, pos: { 0: [11, Y, Y, Y], 3: [10, Y, Y, Y] }, score: 120, dice: [[5, 2], [4, 2], [5, 3]], rounds: true,
    done: t => t.game.state.tmark[0][0] && t.pos(0)[0] >= 0 && !t.game.state.tunnels.length,
    lost: t => t.plays.length > 0 && !t.game.state.tunnels.length && !t.game.state.tmark[0][0] },
  { key: "hunter", pos: { 0: [60, 61, 62, 63], 3: [10, Y, Y, Y], 1: [54, Y, Y, Y] }, dice: [[6, 4]],
    done: t => t.captures.length > 0 },
];

const movers = play => new Set(play.steps.map(s => s.mover.join())).size;

// a table whose dice come from the scene
class SceneTable extends Table {
  constructor(scene) {
    const me = scene.me || [0, 3], rival = scene.rival || [1, 4];
    super({ players: [{ name: M("practice_you"), colors: me }, { name: M("practice_rival"), colors: rival, isAi: true }],
      mode: "two", colors: 6, level: "beginner", autoRetry: true,
      rules: { triple_dice_cards: 0, tunnels_on: !!scene.tunnels, break_decl_on: false } }, { autoDice: false });
    const g = this.game;
    this.scene = scene;
    this.left = scene.dice.map(d => d.slice());
    this.plays = [];                       // the player's moves
    this.captures = [];                    // ... and the captures in them
    if (scene.score) g.state.scores[0] = scene.score;
    g.place(g.state.pos.map((_, c) => ((scene.pos || {})[c] || YARD4).slice()), scene.points || []);
    this._settle();
  }

  pos(c) { return this.game.state.pos[c]; }

  apply(ev) {
    const dec = this.game.pending, opt = ev.pick !== undefined && dec ? dec.options[ev.pick] : null;
    if (opt && dec.kind === "play" && dec.player === 0) {
      this.plays.push(opt.payload);
      for (const s of opt.payload.steps) this.captures.push(...s.captures);
    }
    super.apply(ev);
  }

  // "go": the player plays on · "done" · "fail"
  get status() {
    const g = this.game, s = this.scene, dec = g.pending;
    if (s.done(this)) return "done";
    if (s.lost && s.lost(this)) return "fail";
    if (g.over || !dec || (g.turn !== 0 && !s.rounds)) return "fail";
    if (g.turn === 0 && dec.kind === "dice" && !(this.left[0] && this.left[0].length === dec.dice.length)) return "fail";
    return "go";
  }

  _settle() {
    if (!this.scene) return;               // still being built
    const g = this.game;
    if (!g.pending || g.pending.kind !== "dice" || this.status !== "go") return;
    this.apply({ dice: g.turn === 0 ? this.left.shift() : RIVAL.slice() });
  }
}

// The scene after these picks. The last pick comes back as the new events with their frames, as a
// room's {t:"events"}; without picks, the whole view, as a room's {t:"state"}.
export function practice(k, picks = []) {
  const scene = Number.isInteger(k) ? SCENES[k] : null;
  if (!scene) throw new Error("no such scene");
  if (!Array.isArray(picks) || picks.length > MAX_PICKS || !picks.every(Number.isInteger)) throw new Error("bad picks");
  const t = new SceneTable(scene);
  t.events = [];
  let from = 0, frames = null;
  picks.forEach((pick, n) => {
    if (t.status !== "go") throw new Error("the scene is over");
    from = t.events.length;
    const rec = n === picks.length - 1 ? new FrameRecorder() : null;
    t.observer = rec;
    t.apply({ pick });
    t.observer = null;
    if (rec) frames = rec.finish();
  });
  const head = { scene: k, key: scene.key, scenes: SCENES.length, status: t.status };
  return frames ? { ...head, from, events: t.events.slice(from), frames }
    : { ...head, setup: t.setup, events: t.events.slice(), game: gameView(t.game) };
}
