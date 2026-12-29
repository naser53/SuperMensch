// SuperMensch online server, run on Linux by server/node/main.mjs (its storage and sockets come from
// server/node/runtime.mjs).
//   Lobby     one stored object: users, the list of games and their results
//   GameRoom  one stored object per game: setup, events, the devices' WebSockets
// Pages come from server/public: / is the game (built from js/, with the room list on its first
// page), /admin the admin page (its API is in admin.js). Security is light on purpose (family use): no passwords for
// players; only the admin key (secret ADMIN_KEY) renames users and makes and deletes rooms.

import { StoredObject } from "./stored.js";
import { Config } from "../js/config.js";
import { Presence } from "./presence.js";
import { PasskeyGate, ROOMS_PER_CREATOR, Room, USERS, checkSetup, claimSeats, cleanName, cleanPasskey, cleanRules, isGameId, newGameId, newPasskey, roomStats, rulesFor, withType } from "./core.js";
import { adminApi } from "./admin.js";
import { practice } from "./practice.js";
import { cleanId, iceFor, relayReady, sfu, voiceCan, voiceMode, voiceReady, VOICE_MODES } from "./voice.js";

const json = (data, status = 200) => new Response(JSON.stringify(data), {
  status, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", ...CORS } });
// the downloaded game file (file://) asks this server too
const CORS = { "access-control-allow-origin": "*", "access-control-allow-headers": "content-type, x-admin-key",
  "access-control-allow-methods": "GET, POST, OPTIONS" };
// the voice fields a device keeps in its WebSocket attachment (sessions it made, its microphone)
// the points looks a pawn can have (the first is the default)
const POINTS_LOOKS = ["ring", "headring"];
// the rings on the head of the points look "headring": { mode "move" or "stack", from 20..50 %, to
// from+5..100 % of the head ball's height }, each null for the default (Look.HEAD_RING)
const cleanHeadRing = v => {
  const o = v && typeof v === "object" ? v : {};
  const int = (p, lo, hi) => (Number.isInteger(p) && p >= lo && p <= hi ? p : null);
  const from = int(o.from, 20, 50);
  return { mode: ["move", "stack"].includes(o.mode) ? o.mode : null, from,
    to: int(o.to, (from ?? Math.round(Config.HEAD_RING.FROM * 100)) + 5, 100) };
};
// the stacked rings, the bar and the head size are gone (owner, 2026-11-09): a saved one reads as the
// default, the old "headsize" as "headring"
const pointsLook = w => w === "headsize" ? "headring" : POINTS_LOOKS.includes(w) ? w : POINTS_LOOKS[0];
// the rank rings of a general and a marshal: "metal" (silver and gold, the default) or "ring" (the
// pawn's Ring color; owner, 2026-11-09)
const RANK_RINGS = ["metal", "ring"];
const rankRings = w => (RANK_RINGS.includes(w) ? w : RANK_RINGS[0]);
// a player's pawn head: the user's choice (Lobby.animals), the classic ball for a computer
const animalOf = (animals, p) => (!p.isAi && animals[p.user]) || Config.ANIMALS[0];
const VOICE_KEYS = ["sessions", "voice"];
const keepVoice = a => Object.fromEntries(VOICE_KEYS.filter(k => a && a[k] !== undefined).map(k => [k, a[k]]));
const fail = (msg, status = 400) => json({ error: msg }, status);

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    if (url.pathname === "/play") return Response.redirect(new URL("/" + url.search, url).href, 301);   // old links
    if (!url.pathname.startsWith("/api/")) return env.ASSETS.fetch(req);
    if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS });
    try { return await api(req, env, url); }
    catch (e) { return fail(String(e.message || e)); }
  },
};

async function api(req, env, url) {
  const lobby = env.LOBBY.get(env.LOBBY.idFromName("lobby"));
  const parts = url.pathname.split("/").filter(Boolean).slice(1);   // after "api"
  const body = req.method === "POST" ? await req.json().catch(() => ({})) : null;
  const adminOk = !!env.ADMIN_KEY && req.headers.get("x-admin-key") === env.ADMIN_KEY;

  if (parts[0] === "users" && req.method === "GET") return json(await lobby.users());
  if (parts[0] === "practice" && req.method === "POST") return json(practice(body && body.scene, (body && body.picks) || []));   // the guide's scenes; nothing is stored
  // the server-wide settings every game page reads: the admin's piece and board colors (null = default)
  const settings = async () => ({ colors: await lobby.colors(), board: await lobby.board(), rings: await lobby.rings(), hunter: await lobby.hunter(), headAngle: await lobby.headAngle(), points: await lobby.points(), headring: await lobby.headring(), rankrings: await lobby.rankrings(),
    voice: { on: await lobby.voiceOn(), ready: voiceReady(env), relay: relayReady(env), chosen: await lobby.voiceMode(), mode: voiceMode(env, await lobby.voiceMode()) },
    defaults: Config.PIECE_COLORS, boardDefaults: Config.BOARD_COLORS, ringDefaults: Config.RING_COLORS,
    headringDefault: { mode: Config.HEAD_RING.MODE, from: Math.round(Config.HEAD_RING.FROM * 100), to: Math.round(Config.HEAD_RING.TO * 100) } });
  if (parts[0] === "settings" && req.method === "GET") return json(await settings());
  if (parts[0] === "admin") {
    if (!adminOk) return fail("wrong admin key", 403);
    const r = await adminApi(parts[1], body, { env, lobby, settings, json, fail });
    if (r) return r;
  }
  if (parts[0] === "games" && parts.length === 1) {
    // every room, with the seats held right now by a connected device of another browser (a name
    // in play is not offered; token: this browser's, whose own seats stay free for it)
    if (req.method === "GET") {
      const token = (url.searchParams.get("token") || "").slice(0, 64) || null;
      const gs = await lobby.openGames(token), animals = await lobby.animals();
      for (const g of gs) for (const p of g.players) p.animal = animalOf(animals, p);
      await Promise.all(gs.map(async g => {
        const room = env.ROOM.get(env.ROOM.idFromName(g.id));
        g.held = (await room.heldBy(token)).map(Number);
        g.present = await room.presentCount();       // [people in the room, people who play], #177
        g.colorsOpen = await room.colorsOpen();      // the seats may still pick their colors
      }));
      return json(gs);
    }
    // a new room (owner, 2026-12-25: anyone makes one from the first page): a name, the board, the
    // players (permanent users, temporary names, the computer) and a passkey of 4 to 6 digits typed
    // by the creator. The admin's rooms may have no passkey (four random digits) and have voice chat.
    if (req.method === "POST") {
      const name = cleanName(body.name);
      if (!name) return fail("the game needs a name");
      const given = body.passkey === undefined || body.passkey === null || body.passkey === "" ? null : cleanPasskey(body.passkey);
      if (given === null && (!adminOk || (body.passkey !== undefined && body.passkey !== null && body.passkey !== ""))) return fail("passkey: 4 to 6 digits");
      const token = typeof body.token === "string" ? body.token.slice(0, 64) : "";
      if (!adminOk && !token) return fail("no device token");
      let setup = checkSetup(body.setup, await lobby.users());
      if (adminOk && body.setup.type) setup = withType(setup, body.setup.type);
      if (!adminOk) setup.byUser = true;            // no voice chat in a player's room (owner, 2026-12-25)
      const rules = rulesFor(await lobby.rules(), setup.colors);    // the admin's game rules, kept with the room
      if (rules) setup.rules = rules;
      const made = await lobby.createRoom(name, setup, given, adminOk ? null : token);
      const room = env.ROOM.get(env.ROOM.idFromName(made.id));
      await room.init(made.id, name, made.setup);
      return json({ id: made.id, name });
    }
  }
  if (parts[0] === "history" && req.method === "GET") return json(await lobby.history());
  if (parts[0] === "games" && isGameId(parts[1])) {
    if (!(await lobby.setupOf(parts[1]))) return fail("no such game", 404);    // gone, or hidden by the admin
    const room = env.ROOM.get(env.ROOM.idFromName(parts[1]));
    // only the admin and the room's creator delete a room (owner, 2026-12-25)
    if (parts[2] === "delete" && body) {
      const creator = await lobby.creatorOf(parts[1]);
      if (!adminOk && !(creator && typeof body.token === "string" && body.token === creator)) return fail("only the admin or the room's maker", 403);
      await room.remove();
      await lobby.removeGame(parts[1]);
      return json({ ok: true });
    }
    // the room's stats (owner, 2026-12-25): every finished game and the one going on, per player
    if (parts[2] === "stats" && req.method === "GET") {
      await room.fillStats();
      const games = await lobby.resultStats(parts[1]), now = await room.statsNow();
      if (now) games.push(now);
      // diceGames: the games whose dice are counted (#180)
      return json({ games: games.length, diceGames: games.filter(g => g.every(s => s.dice)).length, level: (await lobby.setupOf(parts[1])).level, players: roomStats(games) });
    }
    if (parts[2] === "ws") return room.fetch(req);
    if (parts[2] === "voice" && body) return json(await room.voice(body));   // voice chat (server/voice.js)
    if (parts[2] === "animal" && body) {           // a child picks the head of a seat's pawns (look only, kept per user)
      const ok = await room.passkeyOk(body.passkey);
      if (ok !== "ok") return fail(ok === "wait" ? "passkey wait" : "passkey", 403);
      const user = await room.seatUser(body.seat);
      if (!user) return fail("no such seat");
      if (!Config.ANIMALS.includes(body.animal)) return fail("no such animal");
      await lobby.setAnimal(user, body.animal);
      await room.animalsChanged();
      return json({ ok: true });
    }
    if (parts[2] === "colors" && body) {           // a child picks the colors of a seat, before the first move
      const ok = await room.passkeyOk(body.passkey);
      if (ok !== "ok") return fail(ok === "wait" ? "passkey wait" : "passkey", 403);
      const setup = await room.recolor(body.seat, body.colors);
      await lobby.setSetup(parts[1], setup);
      return json({ ok: true });
    }
    if (req.method === "GET") {
      const s = await room.snapshot();
      return s ? json(s) : fail("no such game", 404);
    }
  }
  return fail("not found", 404);
}

export class Lobby extends StoredObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.sql = ctx.storage.sql;
    this.sql.exec(`CREATE TABLE IF NOT EXISTS users (id INTEGER PRIMARY KEY, name TEXT NOT NULL)`);
    this.sql.exec(`CREATE TABLE IF NOT EXISTS games (id TEXT PRIMARY KEY, name TEXT NOT NULL,
      created INTEGER, updated INTEGER, status TEXT, setup TEXT, result TEXT)`);
    this.sql.exec(`CREATE TABLE IF NOT EXISTS settings (k TEXT PRIMARY KEY, v TEXT)`);
    const cols = this.sql.exec(`PRAGMA table_info(users)`).toArray().map(c => c.name);
    if (!cols.includes("can_create")) this.sql.exec(`ALTER TABLE users ADD COLUMN can_create INTEGER NOT NULL DEFAULT 0`);
    if (!cols.includes("voice")) this.sql.exec(`ALTER TABLE users ADD COLUMN voice INTEGER NOT NULL DEFAULT 0`);
    if (!cols.includes("animal")) this.sql.exec(`ALTER TABLE users ADD COLUMN animal TEXT`);
    // rooms by anyone (owner, 2026-12-25): a temporary user belongs to the room (game id) its creator
    // made it for; hidden: archived by the admin's data reset ("hide but keep")
    if (!cols.includes("room")) this.sql.exec(`ALTER TABLE users ADD COLUMN room TEXT`);
    if (!cols.includes("hidden")) this.sql.exec(`ALTER TABLE users ADD COLUMN hidden INTEGER NOT NULL DEFAULT 0`);
    const gcols = this.sql.exec(`PRAGMA table_info(games)`).toArray().map(c => c.name);
    if (!gcols.includes("passkey")) this.sql.exec(`ALTER TABLE games ADD COLUMN passkey TEXT`);
    // creator: the device token of the browser that made the room (null: the admin); only it and the
    // admin may delete the room
    if (!gcols.includes("creator")) this.sql.exec(`ALTER TABLE games ADD COLUMN creator TEXT`);
    if (!gcols.includes("hidden")) this.sql.exec(`ALTER TABLE games ADD COLUMN hidden INTEGER NOT NULL DEFAULT 0`);
    // every finished game of a room (rooms are played again in place): its result and stats (gameStats)
    this.sql.exec(`CREATE TABLE IF NOT EXISTS results (id INTEGER PRIMARY KEY AUTOINCREMENT, game TEXT NOT NULL,
      at INTEGER, result TEXT, stats TEXT, hidden INTEGER NOT NULL DEFAULT 0)`);
    // counted = 0: a game before the last "play again" of its room. The room stats start from zero with
    // every new game (owner, 2026-12-29); the history keeps it.
    const rcols = this.sql.exec(`PRAGMA table_info(results)`).toArray().map(c => c.name);
    if (!rcols.includes("counted")) this.sql.exec(`ALTER TABLE results ADD COLUMN counted INTEGER NOT NULL DEFAULT 1`);
    this._seed();
  }

  // the permanent users user1 .. user10 when there is none (the first start, or after a data reset)
  _seed() {
    if (this.sql.exec(`SELECT COUNT(*) AS n FROM users WHERE room IS NULL AND hidden = 0`).one().n) return;
    const top = this.sql.exec(`SELECT COALESCE(MAX(id), 0) AS m FROM users`).one().m;
    for (let i = 1; i <= USERS; i++) {
      const name = this.sql.exec(`SELECT id FROM users WHERE name = ? AND hidden = 0`, `user${i}`).toArray().length ? `user${top + i}` : `user${i}`;
      this.sql.exec(`INSERT INTO users (id, name) VALUES (?, ?)`, top + i, name);
    }
  }

  // the permanent users (made by the admin); temporary ones belong to a room
  users() {
    return this.sql.exec(`SELECT id, name, voice, animal FROM users WHERE room IS NULL AND hidden = 0 ORDER BY id`).toArray()
      .map(u => ({ id: u.id, name: u.name, voice: !!u.voice, animal: Config.ANIMALS.includes(u.animal) ? u.animal : Config.ANIMALS[0] }));
  }

  // the users a room may seat: the permanent ones and its own temporary ones
  roomUsers(id) {
    const temp = this.sql.exec(`SELECT id, name FROM users WHERE room = ? ORDER BY id`, id).toArray().map(u => ({ id: u.id, name: u.name, temp: true }));
    return [...this.users(), ...temp];
  }

  // the admin adds a permanent user (owner, 2026-12-25)
  addUser(name) {
    name = cleanName(name);
    if (!name) throw new Error("empty name");
    if (this.sql.exec(`SELECT id FROM users WHERE name = ? AND room IS NULL AND hidden = 0`, name).toArray().length) throw new Error("name taken");
    const top = this.sql.exec(`SELECT COALESCE(MAX(id), 0) AS m FROM users`).one().m;
    this.sql.exec(`INSERT INTO users (id, name) VALUES (?, ?)`, top + 1, name);
    return this.users();
  }

  // each user's pawn head (Config.ANIMALS), by user id; a user who never picked one has the classic ball
  animals() {
    return Object.fromEntries(this.sql.exec(`SELECT id, animal FROM users`).toArray()
      .map(u => [u.id, Config.ANIMALS.includes(u.animal) ? u.animal : Config.ANIMALS[0]]));
  }

  setAnimal(id, animal) {
    if (!Config.ANIMALS.includes(animal)) throw new Error("no such animal");
    if (!this.sql.exec(`SELECT id FROM users WHERE id = ?`, id | 0).toArray().length) throw new Error("no such user");
    this.sql.exec(`UPDATE users SET animal = ? WHERE id = ?`, animal, id | 0);
  }

  // voice chat (owner, 2026-11-04): may this player talk (the admin's tick per player)
  setUserVoice(id, on) {
    if (!this.sql.exec(`SELECT id FROM users WHERE id = ? AND room IS NULL`, id | 0).toArray().length) throw new Error("no such user");
    this.sql.exec(`UPDATE users SET voice = ? WHERE id = ?`, on ? 1 : 0, id | 0);
    return this.users();
  }

  // the server-wide voice switch (on unless the admin turns it off)
  voiceOn() {
    const r = this.sql.exec(`SELECT v FROM settings WHERE k = 'voice'`).toArray();
    return !r.length || JSON.parse(r[0].v) !== false;
  }

  setVoiceOn(on) {
    this.sql.exec(`INSERT OR REPLACE INTO settings (k, v) VALUES ('voice', ?)`, JSON.stringify(!!on));
    return this.voiceOn();
  }

  // how the voices travel (server/voice.js): "relay" (default) or "p2p"
  voiceMode() {
    const r = this.sql.exec(`SELECT v FROM settings WHERE k = 'voicemode'`).toArray();
    return r.length && JSON.parse(r[0].v) === "p2p" ? "p2p" : "relay";
  }

  setVoiceMode(m) {
    if (!VOICE_MODES.includes(m)) throw new Error("bad voice mode");
    this.sql.exec(`INSERT OR REPLACE INTO settings (k, v) VALUES ('voicemode', ?)`, JSON.stringify(m));
    return this.voiceMode();
  }

  // what a room needs to decide who may talk: the switch, the ticked players and the mode
  voiceInfo() {
    return { on: this.voiceOn(), mode: this.voiceMode(), users: this.sql.exec(`SELECT id FROM users WHERE voice = 1 AND room IS NULL AND hidden = 0`).toArray().map(u => u.id) };
  }


  // the admin's piece colors, for every game (cleanColors): [hex or null] per color
  colors() {
    const r = this.sql.exec(`SELECT v FROM settings WHERE k = 'colors'`).toArray();
    const v = r.length ? JSON.parse(r[0].v) : [];
    return Config.PIECE_COLORS.map((_, i) => v[i] || null);
  }

  setColors(colors) {
    this.sql.exec(`INSERT OR REPLACE INTO settings (k, v) VALUES ('colors', ?)`, JSON.stringify(colors));
    return this.colors();
  }

  // the points ring and bar per pawn color (cleanRings): hex or null per color
  rings() {
    const r = this.sql.exec(`SELECT v FROM settings WHERE k = 'rings'`).toArray();
    const v = r.length ? JSON.parse(r[0].v) : [];
    return Config.RING_COLORS.map((_, i) => v[i] || null);
  }

  setRings(rings) {
    this.sql.exec(`INSERT OR REPLACE INTO settings (k, v) VALUES ('rings', ?)`, JSON.stringify(rings));
    return this.rings();
  }

  // the board's own colors (cleanBoard): [surface, edge], hex or null
  board() {
    const r = this.sql.exec(`SELECT v FROM settings WHERE k = 'board'`).toArray();
    const v = r.length ? JSON.parse(r[0].v) : [];
    return Config.BOARD_COLORS.map((_, i) => v[i] || null);
  }

  setBoard(board) {
    this.sql.exec(`INSERT OR REPLACE INTO settings (k, v) VALUES ('board', ?)`, JSON.stringify(board));
    return this.board();
  }

  // how a pawn shows its own points in every game: "ring" (default; owner, 2026-11-04), "bar" or
  // "headring" (rings on the head; owner, 2026-11-09)
  points() {
    const r = this.sql.exec(`SELECT v FROM settings WHERE k = 'points'`).toArray();
    return r.length ? pointsLook(JSON.parse(r[0].v)) : "ring";
  }

  // the rings on the head of the points look "headring" (cleanHeadRing; owner, 2026-11-09)
  headring() {
    const r = this.sql.exec(`SELECT v FROM settings WHERE k = 'headring'`).toArray();
    return cleanHeadRing(r.length ? JSON.parse(r[0].v) : null);
  }

  // the rank rings: "metal" or "ring" (rankRings)
  rankrings() {
    const r = this.sql.exec(`SELECT v FROM settings WHERE k = 'rankrings'`).toArray();
    return rankRings(r.length ? JSON.parse(r[0].v) : null);
  }

  setRankrings(w) {
    this.sql.exec(`INSERT OR REPLACE INTO settings (k, v) VALUES ('rankrings', ?)`, JSON.stringify(rankRings(w)));
    return this.rankrings();
  }

  setHeadring(v) {
    this.sql.exec(`INSERT OR REPLACE INTO settings (k, v) VALUES ('headring', ?)`, JSON.stringify(cleanHeadRing(v)));
    return this.headring();
  }

  setPoints(w) {
    this.sql.exec(`INSERT OR REPLACE INTO settings (k, v) VALUES ('points', ?)`, JSON.stringify(pointsLook(w)));
    return this.points();
  }

  // how far animal heads turn from facing the camera, in degrees (Config.HEAD_ANGLES; a test setting)
  headAngle() {
    const r = this.sql.exec(`SELECT v FROM settings WHERE k = 'headangle'`).toArray();
    const v = r.length ? JSON.parse(r[0].v) : null;
    return Config.HEAD_ANGLES.includes(v) ? v : Config.HEAD_ANGLES[0];
  }

  setHeadAngle(deg) {
    if (!Config.HEAD_ANGLES.includes(deg)) throw new Error("bad head angle");
    this.sql.exec(`INSERT OR REPLACE INTO settings (k, v) VALUES ('headangle', ?)`, JSON.stringify(deg));
    return this.headAngle();
  }

  // what the hunter carries in every game: "arrow" (default) or "sword"
  hunter() {
    const r = this.sql.exec(`SELECT v FROM settings WHERE k = 'hunter'`).toArray();
    return r.length && JSON.parse(r[0].v) === "sword" ? "sword" : "arrow";
  }

  setHunter(w) {
    this.sql.exec(`INSERT OR REPLACE INTO settings (k, v) VALUES ('hunter', ?)`, JSON.stringify(w === "sword" ? "sword" : "arrow"));
    return this.hunter();
  }

  // the admin's game rules for every new room (cleanRules): { all, 6, 8, 4 }, only what differs from the default
  rules() {
    const r = this.sql.exec(`SELECT v FROM settings WHERE k = 'rules'`).toArray();
    try { return cleanRules(r.length ? JSON.parse(r[0].v) : {}); } catch { return cleanRules({}); }
  }

  setRules(rules) {
    this.sql.exec(`INSERT OR REPLACE INTO settings (k, v) VALUES ('rules', ?)`, JSON.stringify(rules));
    return this.rules();
  }

  rename(id, name) {
    name = cleanName(name);
    if (!name) throw new Error("empty name");
    if (!this.sql.exec(`SELECT id FROM users WHERE id = ? AND room IS NULL AND hidden = 0`, id | 0).toArray().length) throw new Error("no such user");
    if (this.sql.exec(`SELECT id FROM users WHERE name = ? AND id != ? AND room IS NULL AND hidden = 0`, name, id | 0).toArray().length) throw new Error("name taken");
    this.sql.exec(`UPDATE users SET name = ? WHERE id = ?`, name, id | 0);
    return this.users();
  }

  // A new room (owner, 2026-12-25: anyone makes one): its temporary players become users of the room
  // (their ids go into the setup). passkey: typed by the creator (none: four random digits, the admin);
  // creator: the device token of the browser that made it (null: the admin). Returns { id, setup }.
  createRoom(name, setup, passkey = null, creator = null) {
    let id;
    do id = newGameId(); while (this.sql.exec(`SELECT id FROM games WHERE id = ?`, id).toArray().length);
    if (creator && this.sql.exec(`SELECT COUNT(*) AS n FROM games WHERE creator = ? AND hidden = 0`, creator).one().n >= ROOMS_PER_CREATOR)
      throw new Error("too many rooms");
    setup = { ...setup, players: setup.players.map(p => {
      if (!p.temp || p.user !== null) return p;
      const top = this.sql.exec(`SELECT COALESCE(MAX(id), 0) AS m FROM users`).one().m;
      this.sql.exec(`INSERT INTO users (id, name, room) VALUES (?, ?, ?)`, top + 1, p.name, id);
      return { ...p, user: top + 1 };
    }) };
    const now = Date.now();
    this.sql.exec(`INSERT INTO games (id, name, created, updated, status, setup, passkey, creator) VALUES (?, ?, ?, ?, 'open', ?, ?, ?)`,
      id, name, now, now, JSON.stringify(setup), passkey || newPasskey(), creator);
    return { id, setup };
  }

  // the browser that made a room (null: the admin, or no such room)
  creatorOf(id) {
    const r = this.sql.exec(`SELECT creator FROM games WHERE id = ? AND hidden = 0`, id).toArray();
    return r.length ? r[0].creator : null;
  }

  // a room's passkey; a room made before passkeys gets one now (the admin page shows it)
  passkeyOf(id) {
    const r = this.sql.exec(`SELECT passkey FROM games WHERE id = ?`, id).toArray();
    if (!r.length) return null;
    if (r[0].passkey) return r[0].passkey;
    return this.setPasskey(id, newPasskey());
  }

  setPasskey(id, passkey) {
    this.sql.exec(`UPDATE games SET passkey = ? WHERE id = ?`, passkey, id);
    return passkey;
  }

  // a room reports activity, and the result once the game is over
  touch(id, over, result) {
    this.sql.exec(`UPDATE games SET updated = ?, status = ?, result = ? WHERE id = ?`,
      Date.now(), over ? "over" : "open", result ? JSON.stringify(result) : null, id);
  }

  // Every room for the first page (owner, 2026-12-25: rooms stay open after a game and are never
  // hidden; only the admin's "hide but keep" takes them away). mine: made by the browser with this token.
  openGames(token = null) {
    return this.sql.exec(`SELECT id, name, created, updated, status, setup, result, creator FROM games WHERE hidden = 0
      ORDER BY updated DESC`).toArray().map(r => {
      const su = JSON.parse(r.setup), res = r.status === "over" && r.result ? JSON.parse(r.result) : null;
      return { id: r.id, name: r.name, created: r.created, updated: r.updated, mode: su.mode, colors: su.colors, corridor: su.corridor || 10,
        over: r.status === "over", winner: res && res.places && res.places.length ? res.names[res.places[0]] : null,
        mine: !!token && r.creator === token, byUser: !!su.byUser,
        players: su.players.map(p => ({ name: p.name, isAi: p.isAi, user: p.user, colors: p.colors, picked: !!p.picked, ...(p.temp ? { temp: true } : {}) })) };
    });
  }

  // for the admin page only (with the passkeys; the open rooms' list for the players has none)
  allGames() {
    for (const r of this.sql.exec(`SELECT id FROM games WHERE passkey IS NULL`).toArray()) this.setPasskey(r.id, newPasskey());
    return this.sql.exec(`SELECT id, name, created, updated, status, setup, result, passkey, creator FROM games WHERE hidden = 0 ORDER BY updated DESC`).toArray()
      .map(({ creator, ...g }) => ({ ...g, byUser: !!creator, setup: JSON.parse(g.setup), result: g.result ? JSON.parse(g.result) : null }));   // result: a finished game's places
  }

  setupOf(id) {
    const r = this.sql.exec(`SELECT setup FROM games WHERE id = ? AND hidden = 0`, id).toArray();
    return r.length ? JSON.parse(r[0].setup) : null;
  }

  renameGame(id, name) {
    this.sql.exec(`UPDATE games SET name = ? WHERE id = ?`, name, id);
    return this.allGames();
  }

  // the same game with a changed setup (the computer's level): its state stays
  updateSetup(id, setup) {
    this.sql.exec(`UPDATE games SET setup = ? WHERE id = ?`, JSON.stringify(setup), id);
    return this.allGames();
  }

  setSetup(id, setup) {
    this.sql.exec(`UPDATE games SET setup = ?, status = 'open', result = NULL, updated = ? WHERE id = ?`, JSON.stringify(setup), Date.now(), id);
    return this.allGames();
  }

  // a room is deleted: with its temporary users and its finished games
  removeGame(id) {
    this.sql.exec(`DELETE FROM games WHERE id = ?`, id);
    this.sql.exec(`DELETE FROM users WHERE room = ?`, id);
    this.sql.exec(`DELETE FROM results WHERE game = ?`, id);
    return this.allGames();
  }

  // a finished game of a room: its result and stats (Room.result, gameStats); returns the row id
  addResult(id, result, stats) {
    this.sql.exec(`INSERT INTO results (game, at, result, stats) VALUES (?, ?, ?, ?)`, id, Date.now(), JSON.stringify(result), JSON.stringify(stats));
    return this.sql.exec(`SELECT last_insert_rowid() AS n`).one().n;
  }

  // the admin went back in a finished game (debug): it is not finished any more
  dropResult(row) { this.sql.exec(`DELETE FROM results WHERE id = ?`, row | 0); }

  setResultStats(row, stats) { this.sql.exec(`UPDATE results SET stats = ? WHERE id = ?`, JSON.stringify(stats), row | 0); }

  // "play again": the room's finished games no longer count in its stats (they stay in the history)
  uncountResults(id) { this.sql.exec(`UPDATE results SET counted = 0 WHERE game = ?`, id); }

  // the stats of a room's finished games since its last "play again", oldest first (each a gameStats list)
  resultStats(id) {
    return this.sql.exec(`SELECT stats FROM results WHERE game = ? AND hidden = 0 AND counted = 1 ORDER BY id`, id).toArray().map(r => JSON.parse(r.stats));
  }

  // The admin's data reset (owner, 2026-12-25), before the rooms by anyone:
  //   "wipe"  every room, finished game and user is gone for good (the rooms' own files too: the
  //           caller removes them with the ids returned, every room there was); user1 .. user10 are made again
  //   "hide"  everything stays in the files but is shown nowhere: rooms, finished games and users
  //           are marked hidden; new user1 .. user10 are made for the game to go on
  //   "rooms" every room and finished game is gone for good, with the rooms' temporary players; the
  //           permanent players stay as they are (names, voice ticks, animal heads) (#160)
  // The admin's settings (colors, rules, voice switch ...) stay in all three. Returns the rooms' ids.
  reset(mode) {
    if (!["wipe", "hide", "rooms"].includes(mode)) throw new Error("bad reset mode");
    const ids = this.sql.exec(`SELECT id FROM games`).toArray().map(r => r.id);
    if (mode === "wipe") for (const t of ["games", "results", "users"]) this.sql.exec(`DELETE FROM ${t}`);
    else if (mode === "rooms") {
      for (const t of ["games", "results"]) this.sql.exec(`DELETE FROM ${t}`);
      this.sql.exec(`DELETE FROM users WHERE room IS NOT NULL`);
    } else for (const t of ["games", "results", "users"]) this.sql.exec(`UPDATE ${t} SET hidden = 1`);
    this._seed();
    return ids;
  }

  // the whole lobby, for a copy to another server (admin export / import)
  dump() {
    const t = name => this.sql.exec(`SELECT * FROM ${name}`).toArray();
    return { users: t("users"), games: t("games"), settings: t("settings"), results: t("results") };
  }

  restore(d) {
    for (const name of ["users", "games", "settings", "results"]) {
      if (name === "results" && !Array.isArray(d.results)) continue;    // a copy from before results
      const cols = this.sql.exec(`PRAGMA table_info(${name})`).toArray().map(c => c.name);
      this.sql.exec(`DELETE FROM ${name}`);
      for (const row of Array.isArray(d[name]) ? d[name] : []) {
        const ks = Object.keys(row).filter(k => cols.includes(k));
        if (ks.length) this.sql.exec(`INSERT INTO ${name} (${ks.join(", ")}) VALUES (${ks.map(() => "?").join(", ")})`, ...ks.map(k => row[k]));
      }
    }
  }

  // the finished games of every room, newest first
  history() {
    return this.sql.exec(`SELECT g.id, g.name, g.created, r.at AS updated, r.result FROM results r JOIN games g ON g.id = r.game
      WHERE r.hidden = 0 AND g.hidden = 0 ORDER BY r.id DESC LIMIT 200`).toArray().map(r => ({ ...r, result: JSON.parse(r.result) }));
  }
}

// WebSocket messages (JSON):
//   device -> room  { t: "hello", device, token, seats: [0, 2] }   which seats this device plays
//                   { t: "leave" }                           Exit: free this device's seats
//                   { t: "move", seq, ev: { pick } }         seq = events the device has seen
//                   { t: "vote", yes, seats }                the answer to "ask" (presence)
//                   { t: "goon" }                            ask again: go on without those in "hold"
//                   { t: "again" }                           the game is over: play again (new room)
//                   { t: "debug", on }                       replay (debug) mode on / off on this device
//                   { t: "rewind", at }                      replay mode's Continue: the game goes on
//                                                            from the first `at` events (only from a
//                                                            device in replay mode)
//                   { t: "mute", on }                        voice: this device's microphone muted / open
//                   { t: "rtc", from, to, desc }             voice, peer to peer: an offer or answer for
//                                                            the device holding session `to`
//   room -> device  { t: "state", id, name, setup, events, seats, fp, view, mine, taken, animals }
//                   (mine: the seats this device got; taken: wanted seats another device holds;
//                   voice: { on, can, mode } the room has voice chat / this device may talk / "relay"
//                   or "p2p"; voices as below)
//                   { t: "events", from, events, fp, view }  sent to every device
//                   { t: "seats", seats }                    who holds which seat
//                   { t: "refused", reason, seq }            ("paused": the game waits for somebody)
//                   { t: "presence", waiting, seats, ask, hold }   who is here (server/presence.js): seats =
//                                                            "ai" | "here" | "away" | "computer" per player;
//                                                            waiting: the game has not begun, not everyone is in;
//                                                            ask: { seats, yes, of, mine } they left: go on?
//                                                            (yes of of devices said yes, mine: this one did);
//                                                            hold: seats the game waits for, after a no
//                   { t: "again", id }                       the next game of this room: go there
//                   { t: "debug", by: [name] }               who else is in replay mode; while anyone
//                                                            is, every move is refused ("debug")
//                   { t: "voices", list: [{ sid, track, seats, muted }] }   the microphones in the room
//                   { t: "voiceok", on, can, mode }          the admin changed who may talk, or the mode
//                   { t: "rtc", from, to, desc }             peer to peer: another device's offer or answer
// Voice signalling goes over HTTP (POST /api/games/<ID>/voice, GameRoom.voice), as the SFU answers it;
// peer to peer, the offers and answers go between the devices over the WebSocket.
export class GameRoom extends StoredObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.sql = ctx.storage.sql;
    this._tables();
    this.room = null;
    this.presence = new Presence(+env.AWAY_MS || undefined);
  }

  _tables() {
    this.sql.exec(`CREATE TABLE IF NOT EXISTS meta (k TEXT PRIMARY KEY, v TEXT)`);
    this.sql.exec(`CREATE TABLE IF NOT EXISTS events (seq INTEGER PRIMARY KEY, ev TEXT NOT NULL)`);
  }

  // the admin changes who plays: the same number of seats keeps the moves, another starts again.
  // The devices are sent back to the first page (code 4001), where they pick their names again.
  async edit(setup, keep) {
    const room = this._load();
    if (!room) throw new Error("no such game");
    const events = keep ? room.events.slice() : [];
    if (!keep) this.sql.exec(`DELETE FROM events`);
    if (!keep) this.sql.exec(`DELETE FROM meta WHERE k = 'recorded'`);   // a finished game stays in the results
    this.sql.exec(`UPDATE meta SET v = ? WHERE k = 'setup'`, JSON.stringify(setup));
    this._setMeta("subs", []);
    if (!keep) this._setMeta("waiting", true);
    this.room = new Room(setup, events, undefined, { held: !!this._meta("waiting") });
    this._save(keep ? events.length : 0);
    for (const ws of this.ctx.getWebSockets()) { ws.serializeAttachment({ device: "?", seats: [] }); try { ws.close(4001, "players changed"); } catch { /* closed */ } }
    await this._report();
  }

  // a room that no longer replays (its moves were made under older rules) must not break the
  // list of rooms: it just offers no color choice
  colorsOpen() {
    try { const room = this._load(); return !!room && room.colorsOpen(); } catch { return false; }
  }

  // a seat picks its colors before the first move (Room.recolor): the throws after the first
  // move are made again; the devices in the game start again from the new state
  async recolor(seat, colors) {
    const room = this._load();
    if (!room) throw new Error("no such game");
    const next = room.recolor(seat, colors);
    let same = 0;                                     // the events that stay as they were
    while (same < next.events.length && JSON.stringify(next.events[same]) === JSON.stringify(room.events[same])) same++;
    this.sql.exec(`DELETE FROM events WHERE seq >= ?`, same);
    this.sql.exec(`UPDATE meta SET v = ? WHERE k = 'setup'`, JSON.stringify(next.setup));
    this.room = next;
    this._save(same);
    this._all({ t: "recolor" });
    await this._report();
    return next.setup;
  }

  // the admin puts the pieces somewhere else (Room.place); every device loads the game again.
  // Returns the pieces as text (also when text is null: then nothing changes).
  async place(text) {
    const room = this._load();
    if (!room) throw new Error("no such game");
    if (text !== null) {
      const r = room.place(text);
      this._save(r.from);
      this._all({ t: "events", from: r.from, events: r.events, fp: room.fingerprint(), view: room.view() });
      await this._report();
    }
    return room.placeText();
  }

  // the admin's debug command (Room.debug): the game goes back to a dice turn and throws it
  // again; every device starts again from the new state. Returns the dice turns as text.
  async debug(text) {
    const room = this._load();
    if (!room) throw new Error("no such game");
    let turn = null;
    if (text !== null) {
      const r = room.debug(text);
      await this._replace(r.room);
      turn = r.turn;
    }
    return { turn, turns: this.room.turnsText(), view: this.room.view() };
  }

  // a new room in place of this one (debug, rewind): the events that stay as they were are kept,
  // the rest stored again; every device loads the game again
  async _replace(next) {
    const room = this._load();
    let same = 0;
    while (same < next.events.length && JSON.stringify(next.events[same]) === JSON.stringify(room.events[same])) same++;
    this.sql.exec(`DELETE FROM events WHERE seq >= ?`, same);
    this.room = next;
    this._save(same);
    this._all({ t: "recolor" });
    await this._report();
  }

  // the admin gives the room a new name; the devices load the game again to show it
  // the admin changes the computer's level (Room.setEngine); the game goes on as it is
  setEngine(engine) {
    const room = this._load();
    if (!room) throw new Error("no such game");
    const setup = room.setEngine(engine);
    this.sql.exec(`UPDATE meta SET v = ? WHERE k = 'setup'`, JSON.stringify(setup));
  }

  // the admin changes where this room's dice come from
  setDice(source) {
    const room = this._load();
    if (!room) throw new Error("no such game");
    const setup = room.setDice(source);
    this.sql.exec(`UPDATE meta SET v = ? WHERE k = 'setup'`, JSON.stringify(setup));
    return setup;
  }

  // the admin changes the room's type (ROOM_TYPES)
  setType(type) {
    const room = this._load();
    if (!room) throw new Error("no such game");
    room.setup = withType(room.setup, type);
    this._setMeta("setup", room.setup);
  }

  setName(name) {
    this.sql.exec(`INSERT OR REPLACE INTO meta (k, v) VALUES ('name', ?)`, JSON.stringify(name));
    this._all({ t: "recolor" });
  }

  // the admin hid every room (data reset "hide but keep"): the devices go back to the first page
  closeAll() {
    for (const ws of this.ctx.getWebSockets()) { try { ws.close(4000, "game deleted"); } catch { /* closed */ } }
  }

  // the admin deletes the game: close the devices' connections and forget everything
  async remove() {
    for (const ws of this.ctx.getWebSockets()) { try { ws.close(4000, "game deleted"); } catch { /* closed */ } }
    clearTimeout(this._wake);
    await this.ctx.storage.deleteAll();
    this.room = null;
    this._tables();
  }

  _meta(k) {
    const r = this.sql.exec(`SELECT v FROM meta WHERE k = ?`, k).toArray();
    return r.length ? JSON.parse(r[0].v) : null;
  }

  _setMeta(k, v) { this.sql.exec(`INSERT OR REPLACE INTO meta (k, v) VALUES (?, ?)`, k, JSON.stringify(v)); }

  _load() {
    if (this.room) return this.room;
    const setup = this._meta("setup");
    if (!setup) return null;
    const events = this.sql.exec(`SELECT ev FROM events ORDER BY seq`).toArray().map(r => JSON.parse(r.ev));
    this.room = new Room(setup, events, undefined, { held: !!this._meta("waiting"), subs: this._meta("subs") || [] });
    this._save(events.length);        // a throw made while loading (should not happen, but keep the list whole)
    return this.room;
  }

  _save(from) {
    const evs = this.room.events;
    for (let i = from; i < evs.length; i++)
      this.sql.exec(`INSERT OR REPLACE INTO events (seq, ev) VALUES (?, ?)`, i, JSON.stringify(evs[i]));
  }

  async init(id, name, setup) {
    if (this._meta("setup")) throw new Error("game exists");
    this.sql.exec(`INSERT INTO meta (k, v) VALUES ('id', ?), ('name', ?), ('setup', ?)`,
      JSON.stringify(id), JSON.stringify(name), JSON.stringify(setup));
    this._setMeta("waiting", true);              // nothing is thrown until everyone is in (#177)
    this.room = new Room(setup, [], undefined, { held: true });
    this._save(0);
    await this._report();
  }

  // the room as stored, for a copy to another server (admin export / import)
  dump() {
    return { meta: this.sql.exec(`SELECT k, v FROM meta`).toArray(), events: this.sql.exec(`SELECT seq, ev FROM events ORDER BY seq`).toArray() };
  }

  restore(d) {
    for (const ws of this.ctx.getWebSockets()) { try { ws.close(4001, "game copied"); } catch { /* closed */ } }
    this.sql.exec(`DELETE FROM meta`);
    this.sql.exec(`DELETE FROM events`);
    for (const r of d.meta || []) this.sql.exec(`INSERT INTO meta (k, v) VALUES (?, ?)`, String(r.k), String(r.v));
    for (const r of d.events || []) this.sql.exec(`INSERT INTO events (seq, ev) VALUES (?, ?)`, r.seq | 0, String(r.ev));
    this.room = null;
  }

  snapshot() {
    const room = this._load();
    if (!room) return null;
    return { id: this._meta("id"), name: this._meta("name"), setup: room.setup, events: room.events,
      seats: this._seats(), fp: room.fingerprint(), view: room.view() };
  }

  async fetch(req) {
    if (req.headers.get("upgrade") !== "websocket") return new Response("expected a WebSocket", { status: 426 });
    if (!this._load()) return new Response("no such game", { status: 404 });
    const [client, server] = Object.values(new WebSocketPair());
    this.accept(server);
    return new Response(null, { status: 101, webSocket: client });
  }

  // a device's WebSocket joins the room (also called by the Linux server, server/node/main.mjs)
  accept(ws) {
    this.ctx.acceptWebSocket(ws);
    ws.serializeAttachment({ device: "?", seats: [] });
  }

  held() { return this._seats(); }

  // the seats held by a connected device of another browser than the one with this token
  heldBy(token) {
    const out = [];
    for (const ws of this.ctx.getWebSockets()) {
      const a = ws.deserializeAttachment() || {};
      if (!token || a.token !== token) out.push(...(a.seats || []));
    }
    return [...new Set(out)];
  }

  // the game going on, for the room's stats (gameStats); null until a person has moved (the
  // computer's first moves alone are no game yet), or when it is finished (a finished game is in the
  // Lobby's results already)
  statsNow() {
    const room = this._load();
    if (!room || room.table.game.over || room.colorsOpen()) return null;
    return room.stats();
  }

  // A finished game whose stats were stored before v3.12.0 has no dice counts (#180); its events are
  // here until "play again", so they are counted now, once.
  async fillStats() {
    const row = this._meta("recorded");
    if (row === null || this._meta("dicestats")) return;
    let stats;
    try { stats = this._load().stats(); } catch { return; }          // a game that no longer replays keeps what it has
    await this.env.LOBBY.get(this.env.LOBBY.idFromName("lobby")).setResultStats(row, stats);
    this.sql.exec(`INSERT OR REPLACE INTO meta (k, v) VALUES ('dicestats', 'true')`);
  }

  // the user who plays a seat (null for a computer or no such seat)
  seatUser(seat) {
    const room = this._load(), p = room && Number.isInteger(seat) ? room.setup.players[seat] : null;
    return p && !p.isAi ? p.user : null;
  }

  // the pawn head of each player (Config.ANIMALS), from the users' choices in the Lobby
  async _animals(setup) {
    const lobby = this.env.LOBBY.get(this.env.LOBBY.idFromName("lobby"));
    const animals = await lobby.animals();
    return setup.players.map(p => animalOf(animals, p));
  }

  // a player picked another head: the devices in the game load it again (like a recolor)
  async animalsChanged() { this._all({ t: "recolor" }); }

  // a player's passkey for this room (the Lobby keeps the room's): "ok", "wrong" or "wait"
  async passkeyOk(given) {
    const lobby = this.env.LOBBY.get(this.env.LOBBY.idFromName("lobby"));
    const key = await lobby.passkeyOf(this._meta("id"));
    if (!key) return "ok";
    this.gate = this.gate || new PasskeyGate();
    return this.gate.check(given, key);
  }

  // seat -> device name, for every seat held by a connected device
  _seats() {
    const out = {};
    for (const ws of this.ctx.getWebSockets()) {
      const a = ws.deserializeAttachment() || {};
      for (const s of a.seats || []) out[s] = a.device;
    }
    return out;
  }

  // ------------------------------------------------------------ who is here (server/presence.js)
  _people() { return this._load().setup.players.map((p, i) => (p.isAi ? -1 : i)).filter(i => i >= 0); }

  // for the room list: [people in the room now, people who play in it]
  presentCount() {
    if (!this._load()) return [0, 0];
    const held = this._seats(), people = this._people();
    return [people.filter(s => held[s] !== undefined).length, people.length];
  }

  // Somebody came, left, answered or a wait is over: a player who is back plays again, the game
  // begins when everyone is in, or the computer takes over; then every device hears how it stands.
  async _presence() {
    clearTimeout(this._wake);
    const room = this._load();
    if (!room) return;
    const held = this._seats(), people = this._people(), here = s => held[s] !== undefined;
    const devices = this.ctx.getWebSockets().filter(w => ((w.deserializeAttachment() || {}).seats || []).length);
    const subs = room.subs.filter(s => !here(s));
    let grew = subs.length !== room.subs.length && this._played(this._subs(subs));
    const absent = people.filter(s => !here(s) && !subs.includes(s));
    if (room.held && devices.length && !absent.length) {
      this._setMeta("waiting", false);
      grew = this._played(room.start()) || grew;
    }
    const { take, wake } = this.presence.update({ absent, voters: devices, live: !room.held && !room.table.game.over });
    if (take.length) grew = this._played(this._subs([...room.subs, ...take])) || grew;
    if (wake !== null) {
      this._wake = setTimeout(() => this._presence().catch(e => console.error(e)), wake + 5);
      if (this._wake.unref) this._wake.unref();
    }
    this._presenceAll();
    if (grew) await this._report();
  }

  _subs(subs) {
    this._setMeta("subs", subs);
    return this.room.setSubs(subs);
  }

  // events the server made itself (Room._run): keep them and show them; false when there are none
  _played(r) {
    if (!r.events.length) return false;
    this._save(r.from);
    this._all({ t: "events", from: r.from, events: r.events, frames: r.frames, fp: this.room.fingerprint(), view: this.room.view() });
    return true;
  }

  _presenceAll() {
    const room = this._load(), held = this._seats(), { ask, hold } = this.presence;
    const seats = room.setup.players.map((p, i) => (p.isAi ? "ai" : held[i] !== undefined ? "here" : room.subs.includes(i) ? "computer" : "away"));
    const all = this.ctx.getWebSockets(), of = all.filter(w => ((w.deserializeAttachment() || {}).seats || []).length).length;
    for (const ws of all)
      this._send(ws, { t: "presence", waiting: room.held, seats, ask: ask && { seats: ask.seats, yes: ask.yes.size, of, mine: ask.yes.has(ws) }, hold });
  }

  _send(ws, msg) { try { ws.send(JSON.stringify(msg)); } catch { /* closed */ } }
  _all(msg) { for (const ws of this.ctx.getWebSockets()) this._send(ws, msg); }

  async webSocketMessage(ws, data) {
    let msg;
    try { msg = JSON.parse(data); } catch { return; }
    const room = this._load();
    if (msg.t === "hello") {
      // a device that wants seats needs the room's passkey; one that only looks needs none
      if (Array.isArray(msg.seats) && msg.seats.length) {
        const ok = await this.passkeyOk(msg.passkey);
        if (ok !== "ok") { try { ws.close(4002, ok === "wait" ? "passkey wait" : "passkey"); } catch { /* closed */ } return; }
      }
      const humans = room.setup.players.map((p, i) => (p.isAi ? -1 : i)).filter(i => i >= 0);
      const old = ws.deserializeAttachment() || {};
      const token = msg.token ? String(msg.token).slice(0, 64) : old.token || null;
      const vi = await this._voiceInfo();
      const device = msg.device ? String(msg.device).slice(0, 40) : old.device || "?";
      const others = this.ctx.getWebSockets().filter(o => o !== ws).map(o => ({ ws: o, ...(o.deserializeAttachment() || {}) }));
      // a seat stays with a connected device until it leaves; the same browser takes it back
      const { seats, taken } = claimSeats(Array.isArray(msg.seats) ? msg.seats : [], humans, others, token);
      for (const o of others)
        if (token && o.token === token && (o.seats || []).some(s => seats.includes(s)))
          o.ws.serializeAttachment({ device: o.device, token: o.token, seats: o.seats.filter(s => !seats.includes(s)), debug: !!o.debug, ...keepVoice(o) });
      ws.serializeAttachment({ device, token, seats, debug: !!msg.debug, ...keepVoice(old) });
      this._send(ws, { t: "state", ...this.snapshot(), game: room.gameView(), mine: seats, taken, debug: this._debugBy(ws), animals: await this._animals(room.setup),
        voice: { on: vi.on, can: voiceCan(room.setup.players, seats, vi.users, vi.on), mode: vi.mode }, voices: this._voices() });
      this._all({ t: "seats", seats: this._seats() });
      this._debugAll();
      await this._presence();
      return;
    }
    if (msg.t === "leave") {
      await this._voiceStop(ws);
      this.presence.exit((ws.deserializeAttachment() || {}).seats || []);
      ws.serializeAttachment({ device: "?", seats: [] });
      this._all({ t: "seats", seats: this._seats() });
      this._debugAll();
      await this._presence();
      try { ws.close(1000, "left"); } catch { /* closed */ }
      return;
    }
    if (msg.t === "debug") {
      // replay mode only with the admin key: in it a device may rewind the game and so throw again
      const on = !!msg.on && !!this.env.ADMIN_KEY && msg.key === this.env.ADMIN_KEY;
      if (msg.on && !on) { this._send(ws, { t: "refused", reason: "admin only", seq: room.events.length }); return; }
      ws.serializeAttachment({ ...(ws.deserializeAttachment() || {}), debug: on });
      this._debugAll();
      return;
    }
    if (msg.t === "rewind") {
      const a = ws.deserializeAttachment() || {};
      if (!a.debug) { this._send(ws, { t: "refused", reason: "not debugging", seq: room.events.length }); return; }
      let next;
      try { next = room.rewind(msg.at); }
      catch (e) { this._send(ws, { t: "refused", reason: String(e.message || e), seq: room.events.length }); return; }
      ws.serializeAttachment({ ...a, debug: false });
      await this._replace(next);
      this._debugAll();
      return;
    }
    if (msg.t === "history") {            // replay mode (the admin): the game at a point and the frames after it
      const a = ws.deserializeAttachment() || {};
      if (!a.debug) { this._send(ws, { t: "refused", reason: "not debugging", seq: room.events.length }); return; }
      if (this._turnsOf !== room || this._turnsFor !== room.events.length) { this._turns = room.turns(); this._turnsOf = room; this._turnsFor = room.events.length; }
      this._send(ws, { t: "history", ...room.history(msg.n, msg.m), turns: this._turns });
      return;
    }
    if (msg.t === "mute") {
      const a = ws.deserializeAttachment() || {};
      if (a.voice) { ws.serializeAttachment({ ...a, voice: { ...a.voice, muted: !!msg.on } }); this._voicesAll(); }
      return;
    }
    if (msg.t === "rtc") {               // peer to peer voice: pass an offer or answer to the device it is for
      const a = ws.deserializeAttachment() || {};
      const from = cleanId(msg.from), to = cleanId(msg.to), d = msg.desc;
      if (!from || !to || !(a.sessions || []).includes(from) || !d || !["offer", "answer"].includes(d.type) || typeof d.sdp !== "string" || d.sdp.length > 20000) return;
      const vi = await this._voiceInfo();
      if (!vi.on || vi.mode !== "p2p") return;
      const peer = this.ctx.getWebSockets().find(w => w !== ws && ((w.deserializeAttachment() || {}).sessions || []).includes(to));
      if (peer) this._send(peer, { t: "rtc", from, to, desc: { type: d.type, sdp: d.sdp } });
      return;
    }
    if (msg.t === "vote" || msg.t === "goon") {
      if (!((ws.deserializeAttachment() || {}).seats || []).length) return;       // only who plays here
      if (msg.t === "vote") this.presence.vote(ws, !!msg.yes, Array.isArray(msg.seats) ? msg.seats : []);
      else this.presence.goOn(ws);
      await this._presence();
      return;
    }
    if (msg.t === "again") { await this.again(ws); return; }
    if (msg.t === "move") {
      const a = ws.deserializeAttachment() || {};
      let r;
      if (this._debugBy(null).length) { this._send(ws, { t: "refused", reason: "debug", seq: room.events.length }); return; }
      if (this.presence.paused) { this._send(ws, { t: "refused", reason: "paused", seq: room.events.length }); return; }
      try { r = room.move(msg.seq, msg.ev, a.seats || []); }
      catch (e) { this._send(ws, { t: "refused", reason: String(e.message || e), seq: room.events.length }); return; }
      this._save(r.from);
      // with the frames: the page has no rules, it shows what the server worked out (server/frames.js)
      this._all({ t: "events", from: r.from, events: r.events, frames: r.frames, fp: room.fingerprint(), view: room.view() });
      await this._report();
    }
  }

  // "Play again" (owner, 2026-11-02; in the same room since 2026-12-25: rooms are reusable): a
  // device that plays in this finished game starts the next one here, with the same players, colors,
  // name and passkey, and today's rules of the admin. The finished game stays in the Lobby's results
  // (stored when it ended, _report) and in the history, but the room stats start from zero (owner,
  // 2026-12-29). Every device loads the room again.
  async again(ws) {
    const room = this._load(), a = ws.deserializeAttachment() || {};
    if (!room.table.game.over || !(a.seats || []).length) {
      this._send(ws, { t: "refused", reason: "not over", seq: room.events.length });
      return;
    }
    const lobby = this.env.LOBBY.get(this.env.LOBBY.idFromName("lobby"));
    await this._report();                                        // the result is kept (once)
    await lobby.uncountResults(this._meta("id"));               // the stats start from zero (owner, 2026-12-29)
    const setup = JSON.parse(JSON.stringify(room.setup));
    const rules = rulesFor(await lobby.rules(), setup.colors);    // the next game: the admin's rules of now
    if (rules) setup.rules = rules; else delete setup.rules;
    if (setup.mode === "two") setup.autoRetry = true;            // a new game: today's stuck help
    this.sql.exec(`DELETE FROM events`);
    this.sql.exec(`DELETE FROM meta WHERE k IN ('recorded', 'dicestats')`);
    this.sql.exec(`UPDATE meta SET v = ? WHERE k = 'setup'`, JSON.stringify(setup));
    this._setMeta("waiting", true);
    this.room = new Room(setup, [], room.table.game.rng, { held: true, subs: room.subs });
    this._save(0);
    await lobby.setSetup(this._meta("id"), setup);
    await this._report();
    this._all({ t: "again", id: this._meta("id") });
  }

  async webSocketClose(ws) {
    await this._voiceStop(ws);
    ws.serializeAttachment({ device: "?", seats: [] });
    if (!this._load()) return;                       // the room is deleted
    await this._presence();
    this._all({ t: "seats", seats: this._seats() });
    this._debugAll();
  }

  // Replay (debug) mode (owner, 2026-11-03; admin key only since 2026-11-06); while one is in it the
  // others are locked and told who. A device is named by the players of its seats.
  _debugBy(except) {
    const players = this._load().setup.players, out = [];
    for (const ws of this.ctx.getWebSockets()) {
      const a = ws.deserializeAttachment() || {};
      if (ws === except || !a.debug) continue;
      out.push((a.seats || []).length ? a.seats.map(s => players[s].name).join(" / ") : "?");
    }
    return out;
  }

  _debugAll() { for (const ws of this.ctx.getWebSockets()) this._send(ws, { t: "debug", by: this._debugBy(ws) }); }

  // ------------------------------------------------------------ voice chat (server/voice.js)
  // a room a player made has no voice chat (owner, 2026-12-25: voice stays the admin's, for the
  // permanent users the admin ticks)
  async _voiceInfo() {
    const lobby = this.env.LOBBY.get(this.env.LOBBY.idFromName("lobby"));
    const vi = await lobby.voiceInfo(), room = this._load();
    return { on: vi.on && voiceReady(this.env) && !(room && room.setup.byUser), users: vi.users, mode: voiceMode(this.env, vi.mode) };
  }

  // the open microphones: whose they are (seats), and where the others pull them from
  _voices() {
    const out = [];
    for (const ws of this.ctx.getWebSockets()) {
      const a = ws.deserializeAttachment() || {};
      if (a.voice) out.push({ sid: a.voice.sid, track: a.voice.track, seats: a.seats || [], muted: !!a.voice.muted });
    }
    return out;
  }

  _voicesAll() { this._all({ t: "voices", list: this._voices() }); }

  // a device's microphone stops (it left, or may no longer talk)
  async _voiceStop(ws) {
    const a = ws.deserializeAttachment() || {};
    if (!a.voice) return;
    const v = a.voice;
    const { voice, ...rest } = a;
    ws.serializeAttachment(rest);
    this._voicesAll();
    if (v.mode !== "p2p" && relayReady(this.env)) { try { await sfu(this.env).close(v.sid, [v.mid]); } catch { /* gone already */ } }
  }

  // the admin changed the switch or a player's tick: tell every device, stop microphones not allowed now
  async voiceRefresh() {
    if (!this._load()) return;
    const vi = await this._voiceInfo(), players = this.room.setup.players;
    for (const ws of this.ctx.getWebSockets()) {
      const a = ws.deserializeAttachment() || {};
      const can = voiceCan(players, a.seats || [], vi.users, vi.on);
      if (!can || (a.voice && (a.voice.mode || "relay") !== vi.mode)) await this._voiceStop(ws);
      this._send(ws, { t: "voiceok", on: vi.on, can, mode: vi.mode });
    }
  }

  // A page's voice request (POST /api/games/<ID>/voice): { op, token, ... }. The device is found by
  // its token among the connected ones; it may only use the SFU sessions it made here.
  //   ice                              ICE servers (TURN when set up)
  //   session                          a new SFU session  -> { sessionId }
  //   push  { sid, sdp, mid, track }   send the microphone (only a device that may talk) -> SFU answer
  //   pull  { sid, tracks }            hear microphones listed in "voices"              -> SFU offer
  //   renegotiate { sid, sdp }         the page's answer to that offer
  async voice(body) {
    const room = this._load();
    if (!room) throw new Error("no such game");
    const token = typeof body.token === "string" ? body.token.slice(0, 64) : null;
    const ws = token && this.ctx.getWebSockets().find(w => { const a = w.deserializeAttachment() || {}; return a.token === token && (a.seats || []).length; });
    if (!ws) throw new Error("voice: not in this game");
    const vi = await this._voiceInfo();
    if (!vi.on) throw new Error("voice: off");
    const api = () => sfu(this.env);            // the relay, only when it is used
    let a = ws.deserializeAttachment() || {};
    const sid = body.op === "ice" || body.op === "session" ? null : cleanId(body.sid);
    if (body.op !== "ice" && body.op !== "session" && !(a.sessions || []).includes(sid)) throw new Error("voice: unknown session");
    if (body.op === "ice") return { iceServers: await iceFor(this.env) };
    const p2p = vi.mode === "p2p";
    if (body.op === "session") {
      const sessionId = p2p ? crypto.randomUUID().replace(/-/g, "") : await api().session();
      a = ws.deserializeAttachment() || {};
      ws.serializeAttachment({ ...a, sessions: [...(a.sessions || []), sessionId].slice(-4) });
      return { sessionId };
    }
    if (body.op === "push") {
      if (!voiceCan(room.setup.players, a.seats || [], vi.users, vi.on)) throw new Error("voice: not allowed");
      const track = cleanId(body.track), mid = cleanId(String(body.mid));
      if (!track || !mid || (!p2p && typeof body.sdp !== "string")) throw new Error("voice: bad request");
      if (a.voice) await this._voiceStop(ws);         // one microphone per device
      const r = p2p ? {} : await api().push(sid, body.sdp, [{ mid, trackName: track }]);   // peer to peer: only listed
      a = ws.deserializeAttachment() || {};
      ws.serializeAttachment({ ...a, voice: { sid, track, mid, muted: !!body.muted, mode: vi.mode } });
      this._voicesAll();
      return { sessionDescription: r.sessionDescription };
    }
    if (p2p) throw new Error("voice: peer to peer");
    if (body.op === "pull") {
      const open = this._voices();
      const tracks = (Array.isArray(body.tracks) ? body.tracks : []).slice(0, 8)
        .filter(t => t && open.some(v => v.sid === t.sessionId && v.track === t.trackName && v.sid !== sid));
      if (!tracks.length) throw new Error("voice: nothing to hear");
      const r = await api().pull(sid, tracks);
      return { sessionDescription: r.sessionDescription, tracks: r.tracks, requiresImmediateRenegotiation: r.requiresImmediateRenegotiation };
    }
    if (body.op === "renegotiate") {
      if (typeof body.sdp !== "string") throw new Error("voice: bad request");
      await api().renegotiate(sid, body.sdp);
      return { ok: true };
    }
    throw new Error("voice: unknown request");
  }

  // tell the Lobby how the game stands; a finished game's result and stats are kept once (meta
  // "recorded" = the row in the Lobby's results), and dropped if the admin goes back before the end
  async _report() {
    const id = this._meta("id");
    if (!id) return;
    const lobby = this.env.LOBBY.get(this.env.LOBBY.idFromName("lobby"));
    const over = this.room.table.game.over, row = this._meta("recorded");
    await lobby.touch(id, over, over ? this.room.result() : null);
    if (over && row === null) {
      const n = await lobby.addResult(id, this.room.result(), this.room.stats());
      this.sql.exec(`INSERT OR REPLACE INTO meta (k, v) VALUES ('recorded', ?)`, JSON.stringify(n));
    } else if (!over && row !== null) {
      await lobby.dropResult(row);
      this.sql.exec(`DELETE FROM meta WHERE k IN ('recorded', 'dicestats')`);
    }
  }
}
