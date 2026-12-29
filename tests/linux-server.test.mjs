// The Linux server (server/node/): the Worker's code on Node, with SQLite files and WebSockets.
// Starts it on a free port with an empty data folder.   npm test
import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { WebSocket } from "ws";

const KEY = "test-key";
const H = { "content-type": "application/json", "x-admin-key": KEY };

async function start(dataDir, env = {}) {
  const port = 20000 + Math.floor(Math.random() * 20000);
  const p = spawn(process.execPath, ["--disable-warning=ExperimentalWarning", "server/node/main.mjs"],
    { env: { ...process.env, PORT: String(port), DATA_DIR: dataDir, ADMIN_KEY: KEY, ...env }, stdio: ["ignore", "pipe", "pipe"] });
  let log = "";
  p.stdout.on("data", d => (log += d)); p.stderr.on("data", d => (log += d));
  for (let i = 0; i < 100 && !log.includes("on port"); i++) await new Promise(r => setTimeout(r, 50));
  assert.ok(log.includes("on port"), log);
  return { base: `http://localhost:${port}`, port, stop: () => new Promise(r => { p.on("exit", r); p.kill(); }) };
}

const hello = (port, id, passkey) => new Promise((ok, bad) => {
  const ws = new WebSocket(`ws://localhost:${port}/api/games/${id}/ws`);
  ws.on("open", () => ws.send(JSON.stringify({ t: "hello", device: "test", token: "t1", seats: [0], passkey })));
  ws.on("message", d => { const m = JSON.parse(d); if (m.t === "state") { ws.close(); ok(m); } });
  ws.on("error", bad);
  setTimeout(() => bad(new Error("no state")), 5000);
});

test("the Linux server serves the pages, makes rooms, plays over a WebSocket and keeps the games", async () => {
  const data = fs.mkdtempSync(path.join(os.tmpdir(), "sm-"));
  let s = await start(data);
  try {
    if (fs.existsSync("server/public/index.html")) assert.equal((await fetch(s.base + "/")).status, 200);   // after npm run build
    assert.equal((await fetch(s.base + "/admin")).status, 200);
    assert.equal((await fetch(s.base + "/%2e%2e/package.json")).status, 404);
    assert.equal((await (await fetch(s.base + "/api/users")).json()).length > 0, true);
    const mk = await (await fetch(s.base + "/api/games", { method: "POST", headers: H,
      body: JSON.stringify({ name: "T", setup: { mode: "two", colors: 4, seats: [{ user: 1, colors: [1, 3] }, { ai: true, colors: [0, 2] }] } }) })).json();
    assert.ok(mk.id);
    const all = await (await fetch(s.base + "/api/admin/games", { method: "POST", headers: H, body: "{}" })).json();
    const pk = all.find(g => g.id === mk.id).passkey;
    const st = await hello(s.port, mk.id, pk);
    assert.deepEqual(st.mine, [0]);
    assert.ok(st.game && st.game.pending);
    assert.deepEqual(st.animals, ["classic", "classic"]);       // nobody picked a head yet: the ball
    // a child picks the head of a seat's pawns (look only, kept per user; owner, 2026-12-09)
    const pickAnimal = (seat, animal, passkey = pk) => fetch(`${s.base}/api/games/${mk.id}/animal`, { method: "POST",
      headers: { "content-type": "application/json" }, body: JSON.stringify({ seat, animal, passkey }) });
    assert.equal((await pickAnimal(0, "wolf", "0000" === pk ? "1111" : "0000")).status, 403);   // wrong passkey
    assert.equal((await pickAnimal(1, "wolf")).status, 400);                                   // a computer's seat
    assert.equal((await pickAnimal(0, "dragon")).status, 400);
    assert.equal((await pickAnimal(0, "wolf")).status, 200);
    assert.deepEqual((await hello(s.port, mk.id, pk)).animals, ["wolf", "classic"]);
    assert.equal((await (await fetch(s.base + "/api/games")).json())[0].players[0].animal, "wolf");
    assert.equal((await (await fetch(s.base + "/api/users")).json())[0].animal, "wolf");
    // the admin's test setting: how far animal heads turn from facing the camera
    assert.equal((await (await fetch(s.base + "/api/settings")).json()).headAngle, 0);
    assert.equal((await (await fetch(s.base + "/api/admin/headangle", { method: "POST", headers: H, body: JSON.stringify({ deg: 90 }) })).json()).headAngle, 90);
    assert.equal((await fetch(s.base + "/api/admin/headangle", { method: "POST", headers: H, body: JSON.stringify({ deg: 30 }) })).status, 400);
    assert.equal((await (await fetch(s.base + "/api/settings")).json()).headAngle, 90);
    const dump = await (await fetch(s.base + "/api/admin/export", { method: "POST", headers: H, body: "{}" })).json();
    assert.ok(dump.rooms[mk.id].meta.length);
    await s.stop();
    s = await start(data);                                // the games stay after a restart
    const g = await (await fetch(`${s.base}/api/games/${mk.id}`)).json();
    assert.equal(g.name, "T");
    // a copy into an empty server gives the same game
    const data2 = fs.mkdtempSync(path.join(os.tmpdir(), "sm-"));
    const s2 = await start(data2);
    try {
      const r = await (await fetch(s2.base + "/api/admin/import", { method: "POST", headers: H, body: JSON.stringify(dump) })).json();
      assert.equal(r.rooms, 1);
      const g2 = await (await fetch(`${s2.base}/api/games/${mk.id}`)).json();
      assert.equal(g2.fp, g.fp);
      assert.equal((await (await fetch(s2.base + "/api/games")).json()).length, 1);
    } finally { await s2.stop(); }
  } finally { await s.stop(); }
});

// voice on the Linux server: its own relay and peer to peer (owner, 2026-11-10)
import { localSfu, turnServers } from "../server/node/sfu.mjs";
import crypto from "node:crypto";

test("voice on the Linux server: TURN passwords from the shared secret; the own relay answers like an SFU", async () => {
  const t = turnServers("S3CRET", "example.org", 3600, 1_000_000_000_000);
  assert.equal(t[1].username, "1000003600:sm");
  assert.equal(t[1].credential, crypto.createHmac("sha1", "S3CRET").update("1000003600:sm").digest("base64"));
  assert.deepEqual(t[1].urls, ["turn:example.org:3478?transport=udp", "turn:example.org:3478?transport=tcp"]);
  assert.equal(turnServers(null, null)[0].urls.startsWith("stun:"), true);
  assert.equal(turnServers("S", "h", 60, 0, 3480)[1].urls[0], "turn:h:3480?transport=udp");   // the own coturn's port
  const sfu = localSfu({ ip: "127.0.0.1" });
  const sid = await sfu.session();
  assert.match(sid, /^\w{32}$/);
  await assert.rejects(sfu.push("nope", "v=0", []), /no such session/);
  const r = await sfu.pull(sid, [{ sessionId: "x", trackName: "mic-x" }]);     // nothing there to hear
  assert.equal(r.tracks[0].errorCode, "not_found");
  await sfu.close(sid, []);
  assert.equal(sfu.sessions.size, 0);
});

const open = (port, id, passkey, token, seats) => new Promise((ok, bad) => {
  const ws = new WebSocket(`ws://localhost:${port}/api/games/${id}/ws`);
  const got = [];
  ws.on("open", () => ws.send(JSON.stringify({ t: "hello", device: token, token, seats, passkey })));
  ws.on("message", d => { const m = JSON.parse(d); got.push(m); if (m.t === "state") ok({ ws, got, state: m }); });
  ws.on("error", bad);
});

test("voice on the Linux server: the admin picks the mode; peer to peer, offers and answers go between the devices", async () => {
  const s = await start(fs.mkdtempSync(path.join(os.tmpdir(), "sm-")));
  try {
    const post = async (p, b) => (await fetch(`${s.base}/api/${p}`, { method: "POST", headers: H, body: JSON.stringify(b) })).json();
    const set = await (await fetch(s.base + "/api/settings")).json();
    assert.equal(set.voice.relay, true);                       // the own relay, with no keys at all
    assert.equal(set.voice.mode, "relay");
    assert.equal((await post("admin/voicemode", { mode: "p2p" })).voice.mode, "p2p");
    await post("admin/uservoice", { id: 1, on: true });
    const mk = await post("games", { name: "V", setup: { mode: "two", colors: 4, seats: [{ user: 1, colors: [1, 3] }, { user: 2, colors: [0, 2] }] } });
    const pk = (await post("admin/games", {})).find(g => g.id === mk.id).passkey;
    const a = await open(s.port, mk.id, pk, "ta", [0]), b = await open(s.port, mk.id, pk, "tb", [1]);
    assert.deepEqual(a.state.voice, { on: true, can: true, mode: "p2p" });
    assert.equal(b.state.voice.can, false);                    // user 2 is not ticked: hears only
    const voice = (token, op, x = {}) => fetch(`${s.base}/api/games/${mk.id}/voice`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ op, token, ...x }) }).then(r => r.json());
    const { sessionId: ma } = await voice("ta", "session");
    assert.deepEqual(await voice("ta", "push", { sid: ma, mid: "0", track: "mic-a" }), {});
    const { sessionId: lb } = await voice("tb", "session");
    assert.match((await voice("tb", "push", { sid: lb, mid: "0", track: "mic-b" })).error, /not allowed/);
    const wait = (c, t) => new Promise(ok => { const i = setInterval(() => { const m = c.got.find(x => x.t === t); if (m) { clearInterval(i); ok(m); } }, 20); });
    b.ws.send(JSON.stringify({ t: "rtc", from: lb, to: ma, desc: { type: "offer", sdp: "v=0 offer" } }));
    assert.deepEqual(await wait(a, "rtc"), { t: "rtc", from: lb, to: ma, desc: { type: "offer", sdp: "v=0 offer" } });
    a.ws.send(JSON.stringify({ t: "rtc", from: ma, to: lb, desc: { type: "answer", sdp: "v=0 answer" } }));
    assert.equal((await wait(b, "rtc")).desc.sdp, "v=0 answer");
    a.ws.close(); b.ws.close();
  } finally { await s.stop(); }
});

test("dice source: per room, standard by default, set by the admin only, kept over a restart", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sm-"));
  const post = (s, p, b, h = H) => fetch(`${s.base}/api/${p}`, { method: "POST", headers: h, body: JSON.stringify(b) });
  const dice = async (s, id) => (await (await post(s, "admin/games", {})).json()).find(g => g.id === id).setup.dice || "standard";
  const live = async (s, id) => (await (await fetch(`${s.base}/api/games/${id}`)).json()).setup.dice || "standard";
  const setup = { mode: "two", colors: 4, seats: [{ user: 1, colors: [0, 2] }, { ai: true, colors: [1, 3] }] };
  let s = await start(dir), a, b;
  try {
    a = (await (await post(s, "games", { name: "A", setup })).json()).id;
    b = (await (await post(s, "games", { name: "B", setup })).json()).id;
    assert.equal(await dice(s, a), "standard");
    assert.equal((await post(s, "admin/dice", { id: a, source: "clock" }, { "content-type": "application/json" })).status, 403);
    assert.equal((await post(s, "admin/dice", { id: a, source: "coin" })).status, 400);
    assert.equal((await post(s, "admin/dice", { id: a, source: "clock" })).status, 200);
    assert.deepEqual([await dice(s, a), await live(s, a), await dice(s, b), await live(s, b)], ["clock", "clock", "standard", "standard"]);
  } finally { await s.stop(); }
  s = await start(dir);
  try { assert.deepEqual([await dice(s, a), await live(s, a), await live(s, b)], ["clock", "clock", "standard"]); } finally { await s.stop(); }
});

// rooms by anyone (owner, 2026-12-25, issues 139 to 146)
test("rooms by anyone: typed passkey, temporary players, delete by the maker, stats, play again in place, data reset", async () => {
  const s = await start(fs.mkdtempSync(path.join(os.tmpdir(), "sm-")));
  try {
    const J = { "content-type": "application/json" };
    const post = async (p, b, h = J) => { const r = await fetch(`${s.base}/api/${p}`, { method: "POST", headers: h, body: JSON.stringify(b) }); return { status: r.status, body: await r.json() }; };
    const setup = { mode: "one", colors: 4, seats: [{ user: 1, colors: [0] }, { name: "Sara", colors: [1] }, { ai: true, colors: [2] }] };
    assert.equal((await post("games", { name: "R", setup, token: "maker" })).status, 400);                    // no passkey
    assert.equal((await post("games", { name: "R", setup, token: "maker", passkey: "123" })).status, 400);
    assert.equal((await post("games", { name: "R", setup, passkey: "12345" })).status, 400);                  // no device token
    const mk = (await post("games", { name: "R", setup, token: "maker", passkey: "12345" })).body;
    assert.ok(mk.id);
    let list = await (await fetch(`${s.base}/api/games?token=maker`)).json();
    const r = list.find(g => g.id === mk.id);
    assert.equal(r.mine, true);
    assert.equal(r.players[1].name, "Sara");
    assert.equal(r.players[1].temp, true);
    assert.equal(r.passkey, undefined);
    assert.equal((await (await fetch(`${s.base}/api/games?token=other`)).json())[0].mine, false);
    // the temporary user is the room's, not one of the permanent users
    const users = await (await fetch(`${s.base}/api/users`)).json();
    assert.equal(users.length, 10);
    assert.ok(!users.some(u => u.name === "Sara"));
    assert.equal((await post("admin/uservoice", { id: r.players[1].user, on: true }, H)).status, 400);
    // a player's room has no voice chat, even for a ticked permanent user
    await post("admin/uservoice", { id: 1, on: true }, H);
    const a = await open(s.port, mk.id, "12345", "ta", [0]);
    assert.equal(a.state.voice.on, false);
    assert.deepEqual(a.state.mine, [0]);
    // a name in play is not offered to another browser; the same browser still sees it free
    assert.deepEqual((await (await fetch(`${s.base}/api/games?token=tb`)).json())[0].held, [0]);
    assert.deepEqual((await (await fetch(`${s.base}/api/games?token=ta`)).json())[0].held, []);
    // stats: nothing played yet
    let st = await (await fetch(`${s.base}/api/games/${mk.id}/stats`)).json();
    assert.equal(st.games, 0);
    // the admin adds a permanent user
    assert.equal((await post("admin/adduser", { name: "Opa" }, H)).body.length, 11);
    assert.equal((await post("admin/adduser", { name: "Opa" }, H)).status, 400);
    // play to the end with both people on one device, then play again in the same room
    const b = await open(s.port, mk.id, "12345", "tc", [1]);
    a.ws.close(); b.ws.close();
    // wait until the server has let go of both seats, or the next device does not get them
    const held = async () => (await (await fetch(`${s.base}/api/games?token=td`)).json()).find(g => g.id === mk.id).held;
    for (let w = 0; w < 200 && (await held()).length; w++) await new Promise(ok => setTimeout(ok, 5));
    const c = await open(s.port, mk.id, "12345", "td", [0, 1]);
    assert.deepEqual([...c.state.mine].sort(), [0, 1]);
    let seq = c.state.events.length, view = c.state.game;
    const msgs = [];
    c.ws.on("message", d => msgs.push(JSON.parse(d)));
    for (let k = 0; k < 3000; k++) {
      const g = (await (await fetch(`${s.base}/api/games/${mk.id}`)).json());
      if (g.view.over) break;
      seq = g.events.length;
      c.ws.send(JSON.stringify({ t: "move", seq, ev: { pick: k % (g.view.pending.options.length) } }));
      for (let w = 0; w < 100 && !msgs.some(m => m.t === "events" && m.from === seq || m.t === "refused"); w++) await new Promise(ok => setTimeout(ok, 5));
      msgs.length = 0;
    }
    const done = await (await fetch(`${s.base}/api/games/${mk.id}`)).json();
    assert.equal(done.view.over, true);
    st = await (await fetch(`${s.base}/api/games/${mk.id}/stats`)).json();
    assert.equal(st.games, 1);
    assert.deepEqual(st.players.map(p => p.name).sort(), ["Engine", "Sara", "user1"]);
    assert.equal(st.players[0].rank, 1);
    assert.equal(st.diceGames, 1);
    const evs = (await (await fetch(`${s.base}/api/games/${mk.id}`)).json()).events, count = v => evs.flatMap(e => e.dice || []).filter(x => x === v).length;
    assert.deepEqual([1, 2, 3, 4, 5, 6].map(v => st.players.reduce((n, p) => n + p.dice[v - 1], 0)), [1, 2, 3, 4, 5, 6].map(count));
    list = await (await fetch(`${s.base}/api/games`)).json();
    assert.equal(list[0].over, true);                                   // a finished room stays on the list
    c.ws.send(JSON.stringify({ t: "again" }));
    for (let w = 0; w < 200 && !msgs.some(m => m.t === "again"); w++) await new Promise(ok => setTimeout(ok, 5));
    assert.equal(msgs.find(m => m.t === "again").id, mk.id);           // the same room
    const fresh = await (await fetch(`${s.base}/api/games/${mk.id}`)).json();
    assert.equal(fresh.view.over, false);
    // the stats start from zero with the new game (owner, 2026-12-29); the history keeps the finished one
    const st0 = await (await fetch(`${s.base}/api/games/${mk.id}/stats`)).json();
    assert.equal(st0.games, 0);
    assert.equal(st0.players.length, 0);
    assert.equal((await (await fetch(`${s.base}/api/history`)).json()).length, 1);
    c.ws.close();
    // only the admin and the room's maker delete it
    const mk2 = (await post("games", { name: "R2", setup: { mode: "one", colors: 4, seats: [{ user: 2, colors: [0] }, { ai: true, colors: [1] }] }, token: "maker", passkey: "4321" })).body;
    assert.equal((await post(`games/${mk2.id}/delete`, { token: "other" })).status, 403);
    assert.equal((await post(`games/${mk2.id}/delete`, { token: "maker" })).status, 200);
    assert.equal((await fetch(`${s.base}/api/games/${mk2.id}`)).status, 404);
    // the admin's data reset: hide keeps the files but shows nothing; wipe needs WIPE
    assert.equal((await post("admin/reset", { mode: "hide" }, H)).body.rooms, 1);
    assert.equal((await (await fetch(`${s.base}/api/games`)).json()).length, 0);
    assert.equal((await fetch(`${s.base}/api/games/${mk.id}`)).status, 404);
    assert.equal((await (await fetch(`${s.base}/api/history`)).json()).length, 0);
    const fresh10 = await (await fetch(`${s.base}/api/users`)).json();
    assert.equal(fresh10.length, 10);
    assert.equal(fresh10[0].name, "user1");
    assert.equal(fresh10[0].voice, false);
    assert.equal((await post("admin/reset", { mode: "wipe" }, H)).status, 400);
    assert.equal((await post("admin/reset", { mode: "wipe", confirm: "WIPE" }, H)).body.rooms, 1);
    const dump = (await post("admin/export", {}, H)).body;
    assert.equal(dump.lobby.games.length, 0);
    assert.equal(dump.lobby.results.length, 0);
    assert.equal(dump.lobby.users.length, 10);
    // wipe the rooms, keep the players (#160): rooms, results and temporary players go; the
    // permanent players stay with their voice ticks
    await post("admin/adduser", { name: "Opa" }, H);
    await post("admin/uservoice", { id: 1, on: true }, H);
    const mk3 = (await post("games", { name: "R3", setup, token: "maker", passkey: "12345" })).body;
    assert.ok(mk3.id);
    assert.equal((await post("admin/reset", { mode: "rooms" }, H)).status, 400);
    assert.equal((await post("admin/reset", { mode: "nope", confirm: "WIPE" }, H)).status, 400);
    assert.equal((await post("admin/reset", { mode: "rooms", confirm: "WIPE" }, H)).body.rooms, 1);
    assert.equal((await (await fetch(`${s.base}/api/games`)).json()).length, 0);
    assert.equal((await fetch(`${s.base}/api/games/${mk3.id}`)).status, 404);
    const kept = await (await fetch(`${s.base}/api/users`)).json();
    assert.equal(kept.length, 11);
    assert.ok(kept.some(u => u.name === "Opa"));
    assert.equal(kept[0].voice, true);
    const dump2 = (await post("admin/export", {}, H)).body;
    assert.equal(dump2.lobby.games.length, 0);
    assert.equal(dump2.lobby.results.length, 0);
    assert.equal(dump2.lobby.users.length, 11);                       // Sara, the room's temporary player, is gone
  } finally { await s.stop(); }
});

test("dice counts: a finished game stored before v3.12.0 gets them from its stored throws (#180)", async () => {
  const { DatabaseSync } = await import("node:sqlite");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sm-"));
  let s = await start(dir), id;
  const stats = async () => (await fetch(`${s.base}/api/games/${id}/stats`)).json();
  let full;
  try {
    const post = async (p, b) => (await fetch(`${s.base}/api/${p}`, { method: "POST", headers: H, body: JSON.stringify(b) })).json();
    id = (await post("games", { name: "D", setup: { mode: "one", colors: 4, seats: [{ user: 1, colors: [0] }, { ai: true, colors: [1] }] } })).id;
    const pk = (await post("admin/games", {})).find(g => g.id === id).passkey;
    const c = await open(s.port, id, pk, "ta", [0]);
    for (let k = 0; k < 2000; k++) {
      const g = await (await fetch(`${s.base}/api/games/${id}`)).json();
      if (g.view.over) break;
      c.ws.send(JSON.stringify({ t: "move", seq: g.events.length, ev: { pick: k % g.view.pending.options.length } }));
      for (let w = 0; w < 200 && !c.got.some(m => m.t === "events" && m.from === g.events.length); w++) await new Promise(ok => setTimeout(ok, 5));
    }
    full = await stats();
    assert.equal(full.diceGames, 1);
    c.ws.close();
  } finally { await s.stop(); }
  // as v3.11 left it: the stats without the dice
  const find = d => fs.readdirSync(d, { withFileTypes: true }).flatMap(e => e.isDirectory() ? find(path.join(d, e.name)) : e.name.endsWith(".sqlite") ? [path.join(d, e.name)] : []);
  for (const file of find(dir)) {
    const db = new DatabaseSync(file);
    const has = t => db.prepare("SELECT name FROM sqlite_master WHERE name = ?").get(t);
    if (has("results")) for (const r of db.prepare("SELECT id, stats FROM results").all())
      db.prepare("UPDATE results SET stats = ? WHERE id = ?").run(JSON.stringify(JSON.parse(r.stats).map(({ dice, ...x }) => x)), r.id);
    if (has("meta")) db.exec("DELETE FROM meta WHERE k = 'dicestats'");
    db.close();
  }
  s = await start(dir);
  try { assert.deepEqual(await stats(), full); } finally { await s.stop(); }
});

test("who is in the room: no throw before everyone is in, the vote after somebody left, the computer in their place", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sm-"));
  let s = await start(dir, { AWAY_MS: "400" });
  const post = async (p, b) => { const r = await fetch(`${s.base}/api/${p}`, { method: "POST", headers: H, body: JSON.stringify(b) }); assert.ok(r.ok, p); return r.json(); };
  const until = async (what, fn) => { for (let i = 0; i < 100; i++) { if (fn()) return; await new Promise(r => setTimeout(r, 30)); } throw new Error("waited for: " + what); };
  const pres = d => d.got.filter(m => m.t === "presence").at(-1);
  const count = d => d.got.reduce((n, m) => (m.t === "events" ? m.from + m.events.length : m.t === "state" ? m.events.length : n), 0);
  const send = (d, m) => d.ws.send(JSON.stringify(m));
  try {
    const mk = await post("games", { name: "P", setup: { mode: "one", colors: 4, level: "difficult", type: "tournament",
      seats: [{ ai: true, colors: [0] }, { user: 1, colors: [1] }, { user: 2, colors: [2] }, { user: 3, colors: [3] }] } });
    let row = (await post("admin/games", {})).find(g => g.id === mk.id);
    const pk = row.passkey, room = async () => (await (await fetch(s.base + "/api/games")).json()).find(g => g.id === mk.id);
    assert.equal(row.setup.type, "tournament");
    assert.equal((await post("admin/roomtype", { id: mk.id, type: "friendly" })).find(g => g.id === mk.id).setup.type, undefined);

    // the computer is first, and still nothing is thrown until the three people are in
    const a = await open(s.port, mk.id, pk, "ta", [1]), b = await open(s.port, mk.id, pk, "tb", [2]);
    await until("b in", () => pres(a) && pres(a).seats[2] === "here");
    assert.deepEqual([pres(a).waiting, pres(a).seats, count(a)], [true, ["ai", "here", "here", "away"], 0]);
    assert.deepEqual((await room()).present, [2, 3]);
    send(a, { t: "move", seq: 0, ev: { pick: 0 } });
    await until("refused", () => a.got.some(m => m.t === "refused" && m.reason === "paused"));
    let c = await open(s.port, mk.id, pk, "tc", [3]);
    await until("start", () => !pres(a).waiting && count(a) > 0 && count(c) === count(a));

    // Exit: asked at once; one yes is not enough, a no waits; asked again, all yes: the computer plays
    send(c, { t: "leave" });
    await until("asked", () => pres(a).ask && pres(b).ask);
    assert.deepEqual(pres(a).ask, { seats: [3], yes: 0, of: 2, mine: false });
    send(a, { t: "vote", yes: true, seats: [3] });
    await until("one yes", () => pres(b).ask.yes === 1);
    assert.equal(pres(a).ask.mine, true);
    send(b, { t: "vote", yes: false, seats: [3] });
    await until("hold", () => String(pres(a).hold) === "3" && !pres(a).ask);
    send(b, { t: "goon" });
    await until("asked again", () => pres(a).ask && pres(a).ask.yes === 1);
    send(a, { t: "vote", yes: true, seats: [3] });
    await until("computer", () => pres(a).seats[3] === "computer" && !pres(a).ask && !pres(a).hold.length);

    // the server starts again: the game goes on, the computer still sits there until the player is back
    for (const d of [a, b, c]) d.ws.terminate();
    await s.stop();
    s = await start(dir, { AWAY_MS: "400" });
    const a2 = await open(s.port, mk.id, pk, "ta", [1]), b2 = await open(s.port, mk.id, pk, "tb", [2]);
    await until("computer kept", () => pres(b2) && pres(b2).seats[3] === "computer");
    assert.deepEqual([pres(b2).waiting, pres(b2).ask, pres(b2).hold], [false, null, []]);
    c = await open(s.port, mk.id, pk, "tc", [3]);
    await until("back", () => pres(a2).seats[3] === "here");

    // a broken connection: nobody is asked at first, only after the wait; back in time, no question
    c.ws.terminate();
    await until("away", () => pres(a2).seats[3] === "away");
    assert.equal(pres(a2).ask, null);
    await until("asked after the wait", () => pres(a2).ask);
    c = await open(s.port, mk.id, pk, "tc", [3]);
    await until("no question any more", () => pres(a2).seats[3] === "here" && !pres(a2).ask);
    for (const d of [a2, b2, c]) d.ws.close();
  } finally { await s.stop(); }
});

test("a device that vanished is noticed, and a room stays in the list when everyone left and when its game ended", async () => {
  const s = await start(fs.mkdtempSync(path.join(os.tmpdir(), "sm-")), { PING_MS: "150", AWAY_MS: "100" });
  const post = async (p, b) => (await fetch(`${s.base}/api/${p}`, { method: "POST", headers: H, body: JSON.stringify(b) })).json();
  const until = async (what, fn) => { for (let i = 0; i < 400; i++) { if (await fn()) return; await new Promise(r => setTimeout(r, 40)); } throw new Error("waited for: " + what); };
  try {
    const mk = await post("games", { name: "L", setup: { mode: "one", colors: 4, seats: [{ user: 1, colors: [0] }, { user: 2, colors: [1] }] } });
    const pk = (await post("admin/games", {})).find(g => g.id === mk.id).passkey;
    const row = async () => (await (await fetch(s.base + "/api/games?token=other")).json()).find(g => g.id === mk.id);
    let a = await open(s.port, mk.id, pk, "ta", [0]);
    const mute = new WebSocket(`ws://localhost:${s.port}/api/games/${mk.id}/ws`, { autoPong: false });   // never answers a ping
    mute.on("open", () => mute.send(JSON.stringify({ t: "hello", token: "tb", seats: [1], passkey: pk })));
    await until("both in", () => a.got.some(m => m.t === "presence" && !m.waiting));
    await until("asked", () => a.got.some(m => m.t === "presence" && m.ask));
    assert.deepEqual((await row()).held, [0]);                    // the vanished player's name is free again
    a.ws.send(JSON.stringify({ t: "leave" }));
    await until("empty", async () => (await row()).present[0] === 0);

    // back in; the other's place goes to the computer, and the game is played to its end
    a = await open(s.port, mk.id, pk, "ta", [0]);
    let sent = -1, seen = 0, at = 0, view = null, taken = false;
    const step = () => {
      for (; seen < a.got.length; seen++) {
        const m = a.got[seen];
        if (m.t === "state") { at = m.events.length; view = m.game; }
        if (m.t === "events") { at = m.from + m.events.length; view = m.view; }
        if (m.t === "presence" && m.ask && !m.ask.mine) a.ws.send(JSON.stringify({ t: "vote", yes: true, seats: m.ask.seats }));
        if (m.t === "presence" && m.seats[1] === "computer") taken = true;
      }
      if (taken && !view.over && view.pending && view.pending.player === 0 && at !== sent) { sent = at; a.ws.send(JSON.stringify({ t: "move", seq: at, ev: { pick: 0 } })); }
    };
    step();
    a.ws.on("message", step);
    await until("the end", () => view.over);
    a.ws.close();
    await until("empty again", async () => (await row()).present[0] === 0);
    assert.equal((await row()).over, true);
  } finally { await s.stop(); }
});
