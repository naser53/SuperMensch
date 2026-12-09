// The page's own numbers: animation, sound, colors, the server's address and voice chat.
// The rules' numbers are in js/config.js, which only the server loads (owner, 2026-11-06).
export const Look = {
  // animation speed in the panel: the pause between moves (ms) times the factor; a piece's
  // hop takes HOP_SHARE of that pause. "fast" is the speed of version 1.
  ANIM_PAUSE: 650,
  ANIM_SPEEDS: { slow: 2.4, medium: 1.6, fast: 1 },
  HOP_SHARE: 0.22,
  // loudness of the sound effects (js/sound.js), 0..1; players switch them on or off in the ribbon
  SOUND_VOLUME: 0.7,
  // piece colors (red, blue, green, yellow, pink, black, purple, light turquoise); the 8-color board
  // uses all, the others the first 6 or 4. Yellow is 15% darker than before (owner, 2026-11-02).
  // Players found green and teal, and blue and purple, too alike: the 6-color set is now red, blue,
  // green, yellow, light pink and black, and the 8-color board adds purple and light turquoise, each
  // pair at least 26 apart in CIEDE2000 (owner, 2026-12-09). The admin may change each one for every
  // game (admin page, saved on the server: GET /api/settings).
  PIECE_COLORS: ["#d9534f", "#2f7fd0", "#4f9a2a", "#cea70d", "#ff8fc8", "#2a2a2e", "#8e3fbf", "#3fd8c8"],
  // the board's own colors on the 6- and 8-color boards: its surface and its edge (the 4-color board
  // keeps its classic cream and red unless the admin sets them). The admin may change both too.
  BOARD_COLORS: ["#f0e6c8", "#b59c6c"],
  // the pawn heads a player may choose on the first page (owner, 2026-12-09): the classic ball or an
  // animal (js/animals.js). Kept per user on the server; a player with two colors has the same head on both.
  ANIMALS: ["classic", "lion", "rabbit", "cow", "python", "wolf"],
  // how far an animal head is turned from facing the camera, in degrees (to the pawn's left, seen
  // from above): a test setting on the admin page's Layout tab (owner, 2026-12-09); the first is the default
  HEAD_ANGLES: [0, 45, 90, 135],
  // the points ring and bar of a pawn, per pawn color (as PIECE_COLORS): light turquoise on red,
  // yellow on blue, light pink on green, navy on yellow, dark purple on pink, light green on black,
  // yellow on purple, dark red on light turquoise. The admin may change each one too (owner, 2026-11-09).
  // the points look "headring" (owner, 2026-11-09): rings in the pawn's points color on its head ball,
  // from FROM to TO of the ball's height (from its foot) on the way to general, again to marshal.
  // MODE "move": one ring climbs; "stack": STACK_N rings pile up. The admin may set FROM (20..50%),
  // TO (up to 100%) and MODE in the Layout tab. A marshal's sign (star, diamond, crown) is in render3d.js.
  HEAD_RING: { FROM: 0.2, TO: 0.75, MODE: "move", STACK_N: 5 },
  RING_COLORS: ["#9ff0f0", "#ffd84a", "#ffb3e0", "#1f3a93", "#5b2a86", "#b6ffb0", "#ffe066", "#7a1030"],
  // three dice, a piece clicked before two dice are kept (issue #130): the dice shake (SHAKE_MS long,
  // SHAKE_AMP board units side to side, SHAKE_TURN radians of wobble) and a big arrow (SIZE px long,
  // COLOR) comes from the far side of the dice, from DIST px away, and points at them for ARROW_MS
  KEEP_HINT: { SHAKE_MS: 650, SHAKE_AMP: 0.12, SHAKE_TURN: 0.35, ARROW_MS: 1800, SIZE: 150, DIST: 170, COLOR: "#e0352b" },
  // the server a development page (index.html served from the folder) asks: the owner's server
  // (for a local one started with `node server/node/main.mjs`, use http://localhost:8080)
  SERVER_URL: "https://sm.wiengame.com",
  // voice chat in online games (js/voice.js): the microphone's bit rate (Opus, bit/s; about 15 MB an
  // hour), the loudness that lights a speaker's chip (0..1, RMS), how long it stays lit (ms), and how
  // often the loudness is measured (ms); RETRY_MS: how long a broken connection or a stopped voice
  // waits before it is started again (ms); STATS_MS: how often a line of numbers goes to the voice log
  VOICE: { BITRATE: 32000, SPEAK_LEVEL: 0.02, SPEAK_HOLD_MS: 400, TICK_MS: 120, RETRY_MS: 3000, STATS_MS: 10000, GATHER_MS: 2500 },
};
