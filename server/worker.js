// SuperMensch online server, run on Linux by server/node/main.mjs (its storage and sockets come from
// server/node/runtime.mjs).
//   Lobby     one stored object: users, the list of games and their results
//   GameRoom  one stored object per game: setup, events, the devices' WebSockets
// Pages come from server/public: / is the game (built from js/, with the room list on its first
// page), /admin the admin page (its API is in admin.js). Security is light on purpose (family use): no passwords for
// players; only the admin key (secret ADMIN_KEY) renames users and makes and deletes rooms.

import { StoredObject } from "./stored.js";
import { Config } from "../js/config.js";
import { OPEN_DAYS, cleanOpenDays, PasskeyGate, Room, USERS, checkSetup, claimSeats, cleanName, cleanRules, isGameId, newGameId, newPasskey, nextName, rulesFor } from "./core.js";
import { adminApi } from "./admin.js";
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
  // the server-wide settings every game page reads: the admin's piece and board colors (null = default)
  const settings = async () => ({ colors: await lobby.colors(), board: await lobby.board(), rings: await lobby.rings(), hunter: await lobby.hunter(), headAngle: await lobby.headAngle(), points: await lobby.points(), headring: await lobby.headring(), rankrings: await lobby.rankrings(), openDays: await lobby.openDays(), openDaysDefault: OPEN_DAYS,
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
    if (req.method === "GET") {        // with the seats held right now by a connected device
      const gs = await lobby.openGames(), animals = await lobby.animals();
      for (const g of gs) for (const p of g.players) p.animal = animalOf(animals, p);
      await Promise.all(gs.map(async g => {
        const room = env.ROOM.get(env.ROOM.idFromName(g.id));
        g.held = Object.keys(await room.held()).map(Number);
        g.colorsOpen = await room.colorsOpen();      // the seats may still pick their colors
      }));
      return json(gs);
    }
    if (req.method === "POST") {
      const users = await lobby.users();
      if (!adminOk) return fail("only the admin makes rooms", 403);
      const name = cleanName(body.name);
      if (!name) return fail("the game needs a name");
      const setup = checkSetup(body.setup, users);
      const rules = rulesFor(await lobby.rules(), setup.colors);    // the admin's game rules, kept with the room
      if (rules) setup.rules = rules;
      const id = await lobby.addGame(name, setup);
      const room = env.ROOM.get(env.ROOM.idFromName(id));
      await room.init(id, name, setup);
      return json({ id, name });
    }
  }
  if (parts[0] === "history" && req.method === "GET") return json(await lobby.history());
  if (parts[0] === "games" && isGameId(parts[1])) {
    const room = env.ROOM.get(env.ROOM.idFromName(parts[1]));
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
    const gcols = this.sql.exec(`PRAGMA table_info(games)`).toArray().map(c => c.name);
    if (!gcols.includes("passkey")) this.sql.exec(`ALTER TABLE games ADD COLUMN passkey TEXT`);
    if (!this.sql.exec(`SELECT COUNT(*) AS n FROM users`).one().n)
      for (let i = 1; i <= USERS; i++) this.sql.exec(`INSERT INTO users (id, name) VALUES (?, ?)`, i, `user${i}`);
  }

  users() {
    return this.sql.exec(`SELECT id, name, voice, animal FROM users ORDER BY id`).toArray()
      .map(u => ({ id: u.id, name: u.name, voice: !!u.voice, animal: Config.ANIMALS.includes(u.animal) ? u.animal : Config.ANIMALS[0] }));
  }

  // each user's pawn head (Config.ANIMALS), by user id; a user who never picked one has the classic ball
  animals() {
    return Object.fromEntries(this.users().map(u => [u.id, u.animal]));
  }

  setAnimal(id, animal) {
    if (!Config.ANIMALS.includes(animal)) throw new Error("no such animal");
    if (!this.sql.exec(`SELECT id FROM users WHERE id = ?`, id | 0).toArray().length) throw new Error("no such user");
    this.sql.exec(`UPDATE users SET animal = ? WHERE id = ?`, animal, id | 0);
  }

  // voice chat (owner, 2026-11-04): may this player talk (the admin's tick per player)
  setUserVoice(id, on) {
    if (!this.sql.exec(`SELECT id FROM users WHERE id = ?`, id | 0).toArray().length) throw new Error("no such user");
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
    return { on: this.voiceOn(), mode: this.voiceMode(), users: this.sql.exec(`SELECT id FROM users WHERE voice = 1`).toArray().map(u => u.id) };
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

  // days without a move a room stays on the first page (cleanOpenDays; 0 = always)
  openDays() {
    const r = this.sql.exec(`SELECT v FROM settings WHERE k = 'openDays'`).toArray();
    return cleanOpenDays(r.length ? JSON.parse(r[0].v) : null);
  }

  setOpenDays(d) {
    this.sql.exec(`INSERT OR REPLACE INTO settings (k, v) VALUES ('openDays', ?)`, JSON.stringify(cleanOpenDays(d)));
    return this.openDays();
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
    if (!this.sql.exec(`SELECT id FROM users WHERE id = ?`, id | 0).toArray().length) throw new Error("no such user");
    if (this.sql.exec(`SELECT id FROM users WHERE name = ? AND id != ?`, name, id | 0).toArray().length) throw new Error("name taken");
    this.sql.exec(`UPDATE users SET name = ? WHERE id = ?`, name, id | 0);
    return this.users();
  }

  // passkey: the room's four digits ("Play again" keeps the old room's); none: a new one
  addGame(name, setup, passkey = null) {
    let id;
    do id = newGameId(); while (this.sql.exec(`SELECT id FROM games WHERE id = ?`, id).toArray().length);
    const now = Date.now();
    this.sql.exec(`INSERT INTO games (id, name, created, updated, status, setup, passkey) VALUES (?, ?, ?, ?, 'open', ?, ?)`,
      id, name, now, now, JSON.stringify(setup), passkey || newPasskey());
    return id;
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

  openGames() {
    const days = this.openDays(), since = days ? Date.now() - days * 86400e3 : 0;
    return this.sql.exec(`SELECT id, name, created, updated, setup FROM games WHERE status = 'open' AND updated > ?
      ORDER BY updated DESC`, since).toArray().map(r => {
      const su = JSON.parse(r.setup);
      return { id: r.id, name: r.name, created: r.created, updated: r.updated, mode: su.mode, colors: su.colors, corridor: su.corridor || 10,
        players: su.players.map(p => ({ name: p.name, isAi: p.isAi, user: p.user, colors: p.colors, picked: !!p.picked })) };
    });
  }

  // for the admin page only (with the passkeys; the open rooms' list for the players has none)
  allGames() {
    for (const r of this.sql.exec(`SELECT id FROM games WHERE passkey IS NULL`).toArray()) this.setPasskey(r.id, newPasskey());
    return this.sql.exec(`SELECT id, name, created, updated, status, setup, result, passkey FROM games ORDER BY updated DESC`).toArray()
      .map(g => ({ ...g, setup: JSON.parse(g.setup), result: g.result ? JSON.parse(g.result) : null }));   // result: a finished game's places
  }

  setupOf(id) {
    const r = this.sql.exec(`SELECT setup FROM games WHERE id = ?`, id).toArray();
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

  removeGame(id) {
    this.sql.exec(`DELETE FROM games WHERE id = ?`, id);
    return this.allGames();
  }

  // the whole lobby, for a copy to another server (admin export / import)
  dump() {
    const t = name => this.sql.exec(`SELECT * FROM ${name}`).toArray();
    return { users: t("users"), games: t("games"), settings: t("settings") };
  }

  restore(d) {
    for (const name of ["users", "games", "settings"]) {
      const cols = this.sql.exec(`PRAGMA table_info(${name})`).toArray().map(c => c.name);
      this.sql.exec(`DELETE FROM ${name}`);
      for (const row of Array.isArray(d[name]) ? d[name] : []) {
        const ks = Object.keys(row).filter(k => cols.includes(k));
        if (ks.length) this.sql.exec(`INSERT INTO ${name} (${ks.join(", ")}) VALUES (${ks.map(() => "?").join(", ")})`, ...ks.map(k => row[k]));
      }
    }
  }

  history() {
    return this.sql.exec(`SELECT id, name, created, updated, result FROM games WHERE status = 'over'
      ORDER BY updated DESC LIMIT 200`).toArray().map(r => ({ ...r, result: JSON.parse(r.result) }));
  }
}

// WebSocket messages (JSON):
//   device -> room  { t: "hello", device, token, seats: [0, 2] }   which seats this device plays
//                   { t: "leave" }                           Exit: free this device's seats
//                   { t: "move", seq, ev: { pick } }         seq = events the device has seen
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
//                   { t: "refused", reason, seq }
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
    this.sql.exec(`UPDATE meta SET v = ? WHERE k = 'setup'`, JSON.stringify(setup));
    this.room = new Room(setup, events);
    this._save(keep ? events.length : 0);
    for (const ws of this.ctx.getWebSockets()) { try { ws.close(4001, "players changed"); } catch { /* closed */ } }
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

  setName(name) {
    this.sql.exec(`INSERT OR REPLACE INTO meta (k, v) VALUES ('name', ?)`, JSON.stringify(name));
    this._all({ t: "recolor" });
  }

  // the admin deletes the game: close the devices' connections and forget everything
  async remove() {
    for (const ws of this.ctx.getWebSockets()) { try { ws.close(4000, "game deleted"); } catch { /* closed */ } }
    await this.ctx.storage.deleteAll();
    this.room = null;
    this._tables();
  }

  _meta(k) {
    const r = this.sql.exec(`SELECT v FROM meta WHERE k = ?`, k).toArray();
    return r.length ? JSON.parse(r[0].v) : null;
  }

  _load() {
    if (this.room) return this.room;
    const setup = this._meta("setup");
    if (!setup) return null;
    const events = this.sql.exec(`SELECT ev FROM events ORDER BY seq`).toArray().map(r => JSON.parse(r.ev));
    this.room = new Room(setup, events);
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
    this.room = new Room(setup, []);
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
      return;
    }
    if (msg.t === "leave") {
      await this._voiceStop(ws);
      ws.serializeAttachment({ device: "?", seats: [] });
      this._all({ t: "seats", seats: this._seats() });
      this._debugAll();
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
    if (msg.t === "again") { await this.again(ws); return; }
    if (msg.t === "move") {
      const a = ws.deserializeAttachment() || {};
      let r;
      if (this._debugBy(null).length) { this._send(ws, { t: "refused", reason: "debug", seq: room.events.length }); return; }
      try { r = room.move(msg.seq, msg.ev, a.seats || []); }
      catch (e) { this._send(ws, { t: "refused", reason: String(e.message || e), seq: room.events.length }); return; }
      this._save(r.from);
      // with the frames: the page has no rules, it shows what the server worked out (server/frames.js)
      this._all({ t: "events", from: r.from, events: r.events, frames: r.frames, fp: room.fingerprint(), view: room.view() });
      await this._report();
    }
  }

  // "Play again" (owner, 2026-11-02): a device that plays in this finished game makes the next
  // room once, with the same players, colors and settings; every device is sent there
  async again(ws) {
    const room = this._load(), a = ws.deserializeAttachment() || {};
    if (!room.table.game.over || !(a.seats || []).length) {
      this._send(ws, { t: "refused", reason: "not over", seq: room.events.length });
      return;
    }
    this._againP = this._againP || (async () => {
      let next = this._meta("next");
      if (next) return next;
      const lobby = this.env.LOBBY.get(this.env.LOBBY.idFromName("lobby"));
      const name = nextName(this._meta("name")), setup = JSON.parse(JSON.stringify(room.setup));
      const rules = rulesFor(await lobby.rules(), setup.colors);    // the next game: the admin's rules of now
      if (rules) setup.rules = rules; else delete setup.rules;
      if (setup.mode === "two") setup.autoRetry = true;            // a new game: today's stuck help
      next = await lobby.addGame(name, setup, await lobby.passkeyOf(this._meta("id")));   // the same passkey
      await this.env.ROOM.get(this.env.ROOM.idFromName(next)).init(next, name, setup);
      this.sql.exec(`INSERT OR REPLACE INTO meta (k, v) VALUES ('next', ?)`, JSON.stringify(next));
      return next;
    })();
    try { this._all({ t: "again", id: await this._againP }); }
    catch (e) { this._againP = null; this._send(ws, { t: "refused", reason: String(e.message || e), seq: room.events.length }); }
  }

  async webSocketClose(ws) {
    await this._voiceStop(ws);
    ws.serializeAttachment({ device: "?", seats: [] });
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
  async _voiceInfo() {
    const lobby = this.env.LOBBY.get(this.env.LOBBY.idFromName("lobby"));
    const vi = await lobby.voiceInfo();
    return { on: vi.on && voiceReady(this.env), users: vi.users, mode: voiceMode(this.env, vi.mode) };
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

  async _report() {
    if (!this._meta("id")) return;
    const lobby = this.env.LOBBY.get(this.env.LOBBY.idFromName("lobby"));
    const over = this.room.table.game.over;
    await lobby.touch(this._meta("id"), over, over ? this.room.result() : null);
  }
}
