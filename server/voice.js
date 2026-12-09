// Voice chat (v3.0.0): the server side (tested in tests/server.test.mjs).
//
// The page asks /api/games/<ID>/voice/<op>, the room checks the device, and the server's own relay
// (server/node/sfu.mjs, given to the rooms as env.SFU) does the rest.
//
// Who may talk (owner, 2026-11-04): the admin ticks "voice" per player and has one switch for the
// whole server. A device may send its microphone when the switch is on and one of its seats
// belongs to a ticked player. Every device in the room hears the others.

const STUN = [{ urls: "stun:stun.l.google.com:19302" }];

// Two ways to carry the voices (owner, 2026-11-10; the admin picks one):
//   "relay"  every device sends once to the server's own relay (server/node/sfu.mjs, env.SFU),
//            which forwards it
//   "p2p"    every device sends straight to every listening device (one connection per pair); the
//            offers and answers go over the game's WebSocket ({ t: "rtc" }), TURN helps where a
//            network blocks direct connections
// the relay can be used
export const relayReady = env => !!(env && env.SFU);
// voice works at all: peer to peer needs nothing set up
export const voiceReady = env => !!env;
export const VOICE_MODES = ["relay", "p2p"];
// the mode a room uses: the admin's choice, peer to peer when there is no relay
export const voiceMode = (env, chosen) => (chosen !== "p2p" && relayReady(env) ? "relay" : "p2p");
// ICE servers for a page (the relay's TURN when set up, else STUN)
export const iceFor = env => (env && env.SFU ? env.SFU.ice() : Promise.resolve(STUN));

// may a device with these seats send its microphone?  players: the room's setup.players;
// allowed: the user ids the admin ticked; on: the server-wide switch
export function voiceCan(players, seats, allowed, on) {
  if (!on || !Array.isArray(seats)) return false;
  const ok = new Set((allowed || []).map(Number));
  return seats.some(s => players[s] && !players[s].isAi && ok.has(Number(players[s].user)));
}

// the relay the rooms use (server/node/sfu.mjs)
export function sfu(env) {
  if (!env || !env.SFU) throw new Error("voice: no relay");
  return env.SFU;
}

// a session id or track name from a page: short and plain
export const cleanId = v => (typeof v === "string" && /^[\w-]{1,128}$/.test(v) ? v : null);
