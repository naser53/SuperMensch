// SuperMensch browser version: setup screen, side panel and game loop.
import { RemoteTable, frameParts } from "./view.js";
import { COLOR_NAMES, LANGS, LANG_NAMES, RTL, num, shape, t, tr } from "./i18n.js";
import { Board3D, COLORS, setColors, setHeadAngle, setHunterWeapon, setPointsLook } from "./render3d.js";
import { VERSION } from "./version.js";
import { Look } from "./look.js";
import { boardFor } from "./boards.js";
import { sound } from "./sound.js";
import { Voice } from "./voice.js";
import { RollDie } from "./rolldie.js";
import { Tutor } from "./tutor.js";

const $ = s => document.querySelector(s);
const esc = s => String(s).replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
// the pawn heads on the first page (Look.ANIMALS)
const ANIMAL_ICONS = { classic: "♟️", lion: "🦁", rabbit: "🐰", cow: "🐮", wolf: "🐺" };

function load() {
  try { return JSON.parse(localStorage.getItem("supermensch") || "{}"); } catch { return {}; }
}
function save(d) {
  try { localStorage.setItem("supermensch", JSON.stringify(d)); } catch { /* private mode: no settings */ }
}

const PIPS = { 1: [4], 2: [0, 8], 3: [0, 4, 8], 4: [0, 2, 6, 8], 5: [0, 2, 4, 6, 8], 6: [0, 2, 3, 5, 6, 8] };
// how long a hint stays on the board: a base time plus a little per character, capped
const TOAST_MS = 2600, TOAST_MS_PER_CHAR = 45, TOAST_MAX_MS = 8000;
const dieHtml = (v, cls, attrs) =>
  `<div class="die ${cls}" ${attrs}>` +
  Array.from({ length: 9 }, (_, i) => `<i class="${PIPS[v].includes(i) ? "on" : ""}"></i>`).join("") + "</div>";

// ribbon icons (inline SVG, drawn in the button's text color)
const svg = (body, size = 20) => `<svg viewBox="0 0 24 24" width="${size}" height="${size}" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${body}</svg>`;
const ICON = {
  // a small 3D die that turns slowly, so no face reads as a value
  die: '<span class="dice3d" aria-hidden="true"></span><span class="cube3d" aria-hidden="true"><span class="cube3d-in">' +
    [1, 2, 3, 4, 5, 6].map(v => `<span class="cf cf${v}">${Array.from({ length: 9 }, (_, i) => `<i class="${PIPS[v].includes(i) ? "on" : ""}"></i>`).join("")}</span>`).join("") +
    "</span></span>",
  card: svg('<rect x="5" y="3" width="14" height="18" rx="2"/><circle cx="9.5" cy="8" r="1" fill="currentColor"/><circle cx="12" cy="12" r="1" fill="currentColor"/><circle cx="14.5" cy="16" r="1" fill="currentColor"/>'),
  cardSmall: svg('<rect x="6" y="3" width="12" height="18" rx="2"/>', 14),
  castle: svg('<path d="M4 21V9h3V5h3v4h4V5h3v4h3v12z"/><path d="M10 21v-5h4v5"/>'),
  tunnel: svg('<path d="M3 20v-6a9 9 0 0 1 18 0v6"/><path d="M7 20v-6a5 5 0 0 1 10 0v6"/>'),
  // Second try: a turning arrow, open at its start so it does not read as a full circle (owner, 2026-11-06)
  retry: svg('<path d="M19.37 17.16A9 9 0 1 1 18.4 5.6"/><path d="M21 3v5h-5"/>', 39),
  undo: svg('<path d="M9 14L4 9l5-5"/><path d="M4 9h11a5 5 0 0 1 0 10h-3"/>'),
  list: svg('<path d="M8 6h13M8 12h13M8 18h13"/><circle cx="4" cy="6" r="1"/><circle cx="4" cy="12" r="1"/><circle cx="4" cy="18" r="1"/>'),
  star: svg('<path d="M12 3l2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1-4.4-4.3 6.1-.9z"/>'),
  info: svg('<circle cx="12" cy="12" r="9"/><path d="M12 11v6"/><circle cx="12" cy="7.5" r="0.6" fill="currentColor"/>'),
  bug: svg('<rect x="8" y="7" width="8" height="12" rx="4"/><path d="M12 7V4M8 11H4M16 11h4M8 16H4M16 16h4M9 5l-2-2M15 5l2-2"/>'),
  speed: svg('<path d="M4 18a8 8 0 1 1 16 0"/><path d="M12 18l4-6"/>'),
  menu: svg('<path d="M4 7h16M4 12h16M4 17h16"/>'),
  soundOn: svg('<path d="M4 9v6h4l5 4V5L8 9z"/><path d="M16.5 8.5a5 5 0 0 1 0 7"/><path d="M19 6a8.5 8.5 0 0 1 0 12"/>'),
  soundOff: svg('<path d="M4 9v6h4l5 4V5L8 9z"/><path d="M17 9l5 6M22 9l-5 6"/>'),
  // voice chat: the microphone (open / closed) and another player's voice (heard / muted here)
  mic: svg('<rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3"/>'),
  micOff: svg('<rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3M4 4l16 16"/>'),
  speaker: svg('<rect x="6" y="2" width="12" height="20" rx="2"/><circle cx="12" cy="14" r="3.5"/><circle cx="12" cy="6.5" r="1" fill="currentColor"/>'),
  speakerOff: svg('<rect x="6" y="2" width="12" height="20" rx="2"/><circle cx="12" cy="14" r="3.5"/><circle cx="12" cy="6.5" r="1" fill="currentColor"/><path d="M3 3l18 18"/>'),
  ear: svg('<path d="M4 9v6h4l5 4V5L8 9z"/><path d="M16.5 8.5a5 5 0 0 1 0 7"/>', 13),
  earOff: svg('<path d="M4 9v6h4l5 4V5L8 9z"/><path d="M17 9l5 6M22 9l-5 6"/>', 13),
  stuck: svg('<path d="M7 3h10M7 21h10M8 3c0 5 8 5 8 9s-8 4-8 9M16 3c0 5-8 5-8 9s8 4 8 9"/>', 14),
};

// The castle-break button is hidden for now (the owner's call); its code stays. Set to true to show it.
const SHOW_BREAK_BTN = false;

class App {
  constructor() {
    const st = load();
    this.lang = LANGS.includes(st.lang) ? st.lang : "en";
    this.speed = Look.ANIM_SPEEDS[st.speed] ? st.speed : "fast";
    this.delay = Look.ANIM_PAUSE * Look.ANIM_SPEEDS[this.speed];
    this.sound = st.sound !== false;   // sound effects (js/sound.js), on unless switched off
    sound.setOn(this.sound);
    this.rooms = null;                 // null: loading · "error": no server · [rooms]
    this.pick = { id: null, seats: [] };
    this.game = null;
    this.sel = null;
    this.nextAi = 0;
    this.board = new Board3D($("#stage"), { onPick: (hit, ev) => this.boardClick(hit, ev),
      onContext: (hit, ev) => this.dieClick(hit, ev, -1) });
    const hint = document.createElement("div");
    hint.className = "hint3d";
    $("#stage").appendChild(hint);
    this.hint = hint;
    const flash = document.createElement("div");      // a short message for 2 s (no tunnel for this color...)
    flash.className = "flash";
    $("#stage").appendChild(flash);
    this.flashEl = flash;
    const toast = document.createElement("div");      // hints and warnings: shown on the board, then fade
    toast.className = "toast";
    $("#stage").appendChild(toast);
    this.toast = toast;
    this.toastHtml = "";
    this.tutor = new Tutor(this);                       // the in-game guide (js/tutor.js)
    setInterval(() => this.tick(), 40);
    window.addEventListener("keydown", e => {
      if (this.rp && (e.key === "ArrowLeft" || e.key === "ArrowRight")) { this.replayStep(e.key === "ArrowLeft" ? -1 : 1); return; }
      if (e.key === "Escape" && this.hudOpen) { this.hudOpen = false; this.render(); return; }
      if (e.key === "Escape" && !$("#info").hidden) { this.showInfo(false); return; }
      if (e.key === "Escape" && this.confirming) { this.askLeave(false); return; }
      if (e.key === "Escape" && this.game) this.askLeave(true);
    });
    this.showSetup();
  }

  T(key, params) { return esc(t(this.lang, key, params)); }
  S(x) { return esc(shape(tr(this.lang, x))); }
  get rtl() { return RTL.has(this.lang); }
  persist() { save({ lang: this.lang, speed: this.speed, sound: this.sound }); }

  // the open rooms of the server, with their players and the seats in play right now
  async loadRooms() {
    loadColors(this);                  // the admin may have changed the piece colors
    try {
      const r = await fetch(`${apiBase()}/api/games?token=${encodeURIComponent(deviceToken() || "")}`, { cache: "no-store" });
      if (!r.ok) throw new Error(r.status);
      this.rooms = await r.json();
    } catch { this.rooms = "error"; }
    if (!this.game) this.render();
  }

  setLang(l) {
    this.lang = l;
    if (!$("#info").hidden) setTimeout(() => this.showInfo(true));
    this.persist();
    document.documentElement.lang = l;
    document.documentElement.dir = this.rtl ? "rtl" : "ltr";
    if (this.game) this.board.relabel();
    this.render();
  }

  langSelect() {
    return `<select data-act="lang" aria-label="${this.T("lang_label")}">` +
      LANGS.map(l => `<option value="${l}" ${l === this.lang ? "selected" : ""}>${LANG_NAMES[l]}</option>`).join("") +
      "</select>";
  }

  // ------------------------------------------------------------ first page (the open rooms)
  // Leaving a running game for the menu asks first; a finished game just goes.
  askLeave(open) {
    let el = $("#confirm");
    if (open && this.practice) { this.tutor.leavePractice(); return; }
    if (open && (!this.game || this.game.over)) { this.showSetup(); return; }
    this.confirming = open;
    if (!open) { if (el) el.hidden = true; return; }
    if (!el) { el = document.createElement("div"); el.id = "confirm"; document.body.appendChild(el); }
    el.dir = this.rtl ? "rtl" : "ltr";
    el.innerHTML = `<div class="confirm-card"><p>${this.T(this.online ? "leave_q_online" : "leave_q")}</p><div class="acts">
      <button class="btn" data-act="leave_no">${this.T("leave_no")}</button>
      <button class="btn primary" data-act="leave_yes">${this.T("leave_yes")}</button></div></div>`;
    el.hidden = false;
  }

  showSetup() {
    if (this.online) {                                          // Exit: free this device's seats, back to the lobby
      if (this.voice) this.voice.stop();                        // the microphone goes off with the game
      const ws = this.online.ws;
      this.online.ws = null;
      try { ws.send(JSON.stringify({ t: "leave" })); } catch { /* not connected */ }
      setTimeout(() => { location.href = location.pathname; }, 150);
      return;
    }
    this.game = null;
    $("#setup").hidden = false;
    this.render();
  }

  renderSetup() {
    const el = $("#setup");
    el.dir = this.rtl ? "rtl" : "ltr";
    let h = `<div class="card"><div class="top"><div><h1>${this.T("title")}</h1>
      <div class="muted">${this.T("subtitle")} · v${VERSION}</div></div><div class="top-tools"><button class="btn tu-first-help" data-act="guide" title="${esc(this.tutor.text("help"))}" aria-label="${esc(this.tutor.text("help"))}"><b>?</b></button>${this.langSelect()}</div></div>`;
    h += `<div class="room-bar"><input id="rsearch" name="room-search" type="search" placeholder="${this.T("search_ph")}" value="${esc(this.search || "")}" autocomplete="off">` +
      (this.make ? "" : `<button class="btn primary" data-act="mk_open">＋ ${this.T("new_room")}</button>`) + "</div>";
    if (this.make) h += this.makeHtml();
    el.innerHTML = h + `<div id="roomlist">${this.roomsHtml()}</div></div>`;
  }

  // the search box filters the list as one types (rooms by name, and rooms with a player of that name)
  renderRoomList() { const el = $("#roomlist"); if (el) el.innerHTML = this.roomsHtml(); else this.render(); }

  roomMatches(r) {
    const q = (this.search || "").trim().toLowerCase();
    if (!q) return true;
    return r.name.toLowerCase().includes(q) || r.players.some(p => !p.isAi && p.name.toLowerCase().includes(q));
  }

  // The first page online (owner, 2026-12-25): every room, finished ones too. A room shows its name,
  // its players, a stats button and (for its maker or the admin) a delete button; tapping it opens
  // the names nobody plays right now, the passkey box and Start.
  roomsHtml() {
    let h = `<h2>${this.T("rooms")}</h2>`;
    if (this.rooms === null) return h + `<div class="muted">…</div>`;
    if (this.rooms === "error") return h + `<div class="muted">${this.T("rooms_error")}</div>` +
      `<button class="btn" data-act="rooms_reload">${this.T("rooms_reload")}</button>`;
    if (!this.rooms.length) return h + `<div class="muted">${this.T("rooms_none")}</div>` +
      `<button class="btn" data-act="rooms_reload">${this.T("rooms_reload")}</button>`;
    const shown = this.rooms.filter(r => this.roomMatches(r));
    if (!shown.length) h += `<div class="muted">${this.T("no_match")}</div>`;
    const canDelete = r => r.mine || !!adminKey();
    for (const r of shown) {
      const open = this.pick.id === r.id;
      const who = r.players.map(p => (p.isAi ? "🤖" : esc(p.name))).join(this.rtl ? "، " : ", ");
      const over = r.over ? ` <span class="room-over">🏁 ${this.T("room_finished")}${r.winner ? " · " + this.T("room_winner", { p: this.S(r.winner) }) : ""}</span>` : "";
      h += `<div class="room${open ? " open" : ""}"><div class="room-head"><button class="room-name" data-act="room_open" data-val="${r.id}">` +
        `<b>${esc(r.name)}</b>${over}${r.present && !r.over ? ` <span class="pres${r.present[0] === r.present[1] ? " all" : ""}" title="${this.T("pres_some", { n: r.present[0], m: r.present[1] })}">👥 ${num(this.lang, r.present[0])}/${num(this.lang, r.present[1])}</span>` : ""}<span class="muted small room-who">${who}</span></button>` +
        `<button class="btn small" data-act="room_stats" data-val="${r.id}" title="${this.T("stats")}">📊 ${this.T("stats")}</button>` +
        (canDelete(r) ? `<button class="btn small" data-act="room_delete" data-val="${r.id}">${this.T(this.delSure === r.id ? "del_sure" : "del_room")}</button>` : "") +
        "</div>";
      if (!open) { h += "</div>"; continue; }
      // the names nobody plays right now (a name in play on another device is not offered)
      const free = r.players.map((p, i) => [p, i]).filter(([p, i]) => !p.isAi && !(r.held || []).includes(i));
      h += `<div class="muted small pick-hint">${this.T(free.length ? "names_free" : "names_none")}</div><div class="choices room-names">`;
      for (const [p, i] of free) {
        const sel = this.pick.seats.includes(i);
        h += `<button class="choice${sel ? " sel" : ""}" data-act="who" data-val="${r.id}:${i}">` +
          (p.colors || []).map(c => `<span class="dot" style="background:${COLORS[c]}"></span> `).join("") + `${esc(p.name)}</button>`;
      }
      h += "</div>";
      if (free.length) h += `<div class="passkey-row"><label>${this.T("passkey")} <input id="pk" class="passkey" type="password" name="room-passkey" inputmode="numeric" pattern="[0-9]*" maxlength="6" autocomplete="new-password" value="${esc(this.pick.passkey || "")}"></label></div>`;
      if (r.colorsOpen) for (const i of this.pick.seats) h += this.roomColorsHtml(r, i);
      for (const i of this.pick.seats) h += this.roomAnimalHtml(r, i);
      if (free.length) h += `<button class="btn primary start" data-act="join">${this.T("start")}</button>`;
      h += "</div>";
    }
    return h + `<div class="room-foot"><button class="btn" data-act="rooms_reload">${this.T("rooms_reload")}</button></div>`;
  }

  // the names this device played in a room last time, if nobody else plays them now: picked again
  // when the room opens, so a returning player only taps Start (owner, 2026-12-26). Their colors and
  // animal are kept with the name on the server, so they come back too.
  keptSeats(id) {
    const r = (Array.isArray(this.rooms) ? this.rooms : []).find(x => x.id === id);
    if (!r) return [];
    return seatsOf(id).filter(i => r.players[i] && !r.players[i].isAi && !(r.held || []).includes(i));
  }

  // ------------------------------------------------------------ a new room (owner, 2026-12-25)
  // Anyone makes a room: its name, the board, the players (permanent users of the admin, new names
  // typed here, the computer) and a passkey of 4 to 6 digits they choose and tell the players.
  async openMake() {
    this.make = { name: "", colors: 4, corridor: 10, mode: "two", level: "beginner", engine: "beginner", n: 2,
      seats: [{ kind: "user" }, { kind: "ai" }], passkey: "", err: "", users: null, busy: false };
    this.render();
    try {
      const r = await fetch(`${apiBase()}/api/users`, { cache: "no-store" });
      this.make.users = r.ok ? await r.json() : [];
    } catch { this.make.users = []; }
    const m = this.make;
    if (!m) return;
    m.seats.forEach((s, i) => { if (s.kind === "user" && s.user === undefined) s.user = (m.users[i] || m.users[0] || {}).id; if (s.user === undefined && s.kind === "user") s.kind = "new"; });
    this.render();
  }

  makeMax() { const m = this.make; return m.mode === "two" ? m.colors / 2 : m.colors; }

  makeHtml() {
    const m = this.make, max = this.makeMax(), users = m.users || [];
    const opt = (v, cur, label) => `<option value="${v}" ${String(v) === String(cur) ? "selected" : ""}>${label}</option>`;
    const sel = (field, opts) => `<select data-mk="${field}">${opts}</select>`;
    let h = `<div class="make"><h2>${this.T("mk_title")}</h2>`;
    h += `<div class="mk-row"><label>${this.T("mk_name")} <input data-mk="name" maxlength="24" value="${esc(m.name)}" placeholder="${this.T("mk_name_ph")}"></label></div>`;
    h += `<div class="mk-row"><label>${this.T("mk_board")} ${sel("colors", [4, 6, 8].map(n => opt(n, m.colors, this.T("board" + n))).join(""))}</label>` +
      (m.colors !== 4 ? `<label>${this.T("corridor")} ${sel("corridor", [10, 14].map(n => opt(n, m.corridor, this.T("corridor_n", { n: num(this.lang, n) }))).join(""))}</label>` : "") + "</div>";
    h += `<div class="mk-row"><label>${this.T("game_type")} ${sel("mode", opt("two", m.mode, this.T("mode_two")) + opt("one", m.mode, this.T("mode_one")))}</label>` +
      `<label>${this.T("dice_level")} ${sel("level", ["beginner", "intermediate", "difficult"].map(v => opt(v, m.level, this.T("level_" + v))).join(""))}</label></div>`;
    h += `<div class="mk-row"><label>${this.T("players")} ${sel("n", Array.from({ length: max - 1 }, (_, k) => opt(k + 2, m.n, num(this.lang, k + 2))).join(""))}</label></div>`;
    m.seats.slice(0, m.n).forEach((s, i) => {
      const cur = s.kind === "user" ? `u${s.user}` : s.kind;
      h += `<div class="mk-row mk-seat"><label>${this.T("mk_seat", { n: num(this.lang, i + 1) })} ` +
        `<select data-mk="seat" data-i="${i}">${users.map(u => opt(`u${u.id}`, cur, esc(u.name))).join("")}` +
        opt("new", cur, this.T("mk_new")) + opt("ai", cur, this.T("computer")) + "</select></label>" +
        (s.kind === "new" ? `<input data-mk="seatname" data-i="${i}" maxlength="24" value="${esc(s.name || "")}" placeholder="${this.T("mk_new_ph")}">` : "") + "</div>";
    });
    if (m.seats.slice(0, m.n).some(s => s.kind === "ai"))
      h += `<div class="mk-row"><label>${this.T("mk_engine")} ${sel("engine", ["beginner", "intermediate", "hard"].map(v => opt(v, m.engine, this.T("eng_" + v))).join(""))}</label></div>`;
    h += `<div class="mk-row"><label>${this.T("mk_passkey")} <input data-mk="passkey" class="passkey" inputmode="numeric" pattern="[0-9]*" maxlength="6" autocomplete="off" value="${esc(m.passkey)}"></label></div>` +
      `<div class="muted small">${this.T("mk_passkey_tip")}</div>`;
    if (m.err) h += `<div class="mk-err">${esc(m.err)}</div>`;
    h += `<div class="mk-row"><button class="btn primary" data-act="mk_create" ${m.busy || !m.users ? "disabled" : ""}>${this.T("mk_create")}</button> ` +
      `<button class="btn" data-act="mk_cancel">${this.T("mk_cancel")}</button></div></div>`;
    return h;
  }

  // a field of the new room's form: text boxes keep their state without drawing again (the focus stays)
  makeInput(el) {
    const m = this.make;
    if (!m) return;
    const f = el.dataset.mk, i = +el.dataset.i;
    if (f === "name") m.name = el.value;
    else if (f === "passkey") { el.value = el.value.replace(/[۰-۹]/g, d => String(d.charCodeAt(0) - 0x6F0)).replace(/\D/g, "").slice(0, 6); m.passkey = el.value; }
    else if (f === "seatname") m.seats[i].name = el.value;
  }

  makeChange(el) {
    const m = this.make;
    if (!m) return;
    const f = el.dataset.mk, v = el.value;
    if (f === "colors") { m.colors = +v; if (m.colors === 4) m.corridor = 10; }
    else if (f === "corridor") m.corridor = +v;
    else if (f === "mode") m.mode = v;
    else if (f === "level") { m.level = v; m.engine = { difficult: "hard" }[v] || v; }
    else if (f === "engine") m.engine = v;
    else if (f === "n") m.n = +v;
    else if (f === "seat") { const i = +el.dataset.i; m.seats[i] = v.startsWith("u") ? { kind: "user", user: +v.slice(1) } : { kind: v, name: m.seats[i].name }; }
    else return;
    m.n = Math.min(Math.max(2, m.n), this.makeMax());
    const users = m.users || [];
    while (m.seats.length < m.n) {                    // a new seat: the next permanent user nobody has, else a new name
      const u = users.find(x => !m.seats.some(s => s.kind === "user" && s.user === x.id));
      m.seats.push(u ? { kind: "user", user: u.id } : { kind: "new" });
    }
    this.render();
  }

  async makeRoom() {
    const m = this.make;
    if (!m || m.busy) return;
    const seats = m.seats.slice(0, m.n), half = m.colors / 2;
    const name = m.name.trim(), err = k => { m.err = t(this.lang, k); this.render(); };
    if (!name) return err("mk_err_name");
    if (!/^\d{4,6}$/.test(m.passkey)) return err("mk_err_passkey");
    if (seats.some(s => s.kind === "new" && !(s.name || "").trim())) return err("mk_err_player");
    const users = m.users || [];
    const names = seats.filter(s => s.kind !== "ai").map(s => (s.kind === "new" ? s.name : (users.find(u => u.id === s.user) || {}).name || "").trim().toLowerCase());
    if (new Set(names).size !== names.length) return err("mk_err_same");
    const body = { name, passkey: m.passkey, token: deviceToken(), setup: { mode: m.mode, colors: m.colors, corridor: m.corridor, level: m.level, engine: m.engine,
      seats: seats.map((s, i) => ({ ...(s.kind === "ai" ? { ai: true } : s.kind === "new" ? { name: s.name.trim() } : { user: s.user }),
        colors: m.mode === "two" ? [i, i + half] : [i] })) } };
    m.busy = true; m.err = ""; this.render();
    try {
      const key = adminKey();
      const r = await fetch(`${apiBase()}/api/games`, { method: "POST", headers: { "content-type": "application/json", ...(key ? { "x-admin-key": key } : {}) }, body: JSON.stringify(body) });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) {
        const why = String(d.error || r.status);
        m.busy = false;
        m.err = why === "too many rooms" ? t(this.lang, "mk_err_many") : why === "same name twice" ? t(this.lang, "mk_err_same") : t(this.lang, "mk_err", { why });
        this.render();
        return;
      }
      keepPasskey(d.id, m.passkey);                   // the maker plays at once without typing it again
      this.make = null;
      this.search = "";
      this.pick = { id: d.id, seats: [], passkey: m.passkey };
      this.showToast(this.T("mk_made", { name: esc(name), key: m.passkey }), true);
      await this.loadRooms();
    } catch { m.busy = false; m.err = t(this.lang, "rooms_error"); this.render(); }
  }

  // ------------------------------------------------------------ room stats and delete (owner, 2026-12-25)
  async showStats(id) {
    const r = Array.isArray(this.rooms) && this.rooms.find(x => x.id === id);
    if (!r) return;
    let d;
    try {
      const res = await fetch(`${apiBase()}/api/games/${encodeURIComponent(id)}/stats`, { cache: "no-store" });
      if (!res.ok) throw new Error(res.status);
      d = await res.json();
    } catch { this.showToast(this.T("rooms_error")); return; }
    let el = $("#stats");
    if (!el) { el = document.createElement("div"); el.id = "stats"; document.body.appendChild(el); }
    el.dir = this.rtl ? "rtl" : "ltr";
    const N = n => num(this.lang, n);
    const cols = ["st_rank", "st_name", "st_points", "st_tunnel", "st_hit", "st_hits", "st_generals", "st_marshals", "st_wins"];
    const rows = d.players.map(p => `<tr><td>${N(p.rank)}</td><td>${p.isAi ? "🤖 " + this.T("computer") : this.S(p.name)}</td><td>${N(p.points)}</td>` +
      `<td>${this.T(p.tunnel ? "yes" : "no")}</td><td>${N(p.hit)}</td><td>${N(p.hits)}</td><td>${N(p.generals)}</td><td>${N(p.marshals)}</td><td>${N(p.wins)}</td></tr>`).join("");
    el.innerHTML = `<div class="stats-card"><h3>${this.T("stats_title", { name: esc(r.name) })}</h3>` +
      (d.players.length ? `<div class="muted small">${this.T("stats_games", { n: N(d.games) })}</div><div class="stats-wrap"><table class="stats-table"><tr>${cols.map(c => `<th>${this.T(c)}</th>`).join("")}</tr>${rows}</table></div>`
        : `<p class="muted">${this.T("stats_none")}</p>`) + this.diceStatsHtml(d) +
      `<div class="acts"><button class="btn" data-act="stats_close">${this.T("close")}</button></div></div>`;
    el.hidden = false;
  }

  // how often each number came up, per player and for the whole room (owner, 2026-12-29, #180)
  diceStatsHtml(d) {
    if (!d.diceGames) return "";
    const N = n => num(this.lang, n), sum = a => a.reduce((x, y) => x + y, 0);
    const row = (name, dice, cls = "") => {
      const all = sum(dice);
      return `<tr class="${cls}"><td>${name}</td>${dice.map(n => `<td>${N(n)}<div class="muted small">${all ? N(Math.round(100 * n / all)) + (this.lang === "fa" ? "٪" : "%") : ""}</div></td>`).join("")}<td>${N(all)}</td></tr>`;
    };
    const total = [0, 1, 2, 3, 4, 5].map(i => sum(d.players.map(p => p.dice[i])));
    const notes = [];
    if (d.level && d.level !== "beginner") notes.push(`${this.T("dice_level")}: ${this.T("level_" + d.level)}`);
    if (d.diceGames < d.games) notes.push(this.T("stats_dice_games", { k: N(d.diceGames), n: N(d.games) }));
    return `<h4>${this.T("stats_dice")}</h4><div class="stats-wrap"><table class="stats-table dice-table"><tr><th>${this.T("st_name")}</th>${[1, 2, 3, 4, 5, 6].map(v => `<th>${dieHtml(v, "", `role="img" aria-label="${N(v)}" title="${N(v)}"`)}</th>`).join("")}<th>${this.T("st_total")}</th></tr>` +
      d.players.map(p => row(p.isAi ? "🤖 " + this.T("computer") : this.S(p.name), p.dice)).join("") + row(this.T("st_all"), total, "all") + "</table></div>" +
      notes.map(x => `<div class="muted small">${x}</div>`).join("");
  }

  async deleteRoom(id) {
    if (this.delSure !== id) { this.delSure = id; this.renderRoomList(); return; }
    this.delSure = null;
    try {
      const key = adminKey();
      const r = await fetch(`${apiBase()}/api/games/${encodeURIComponent(id)}/delete`, { method: "POST",
        headers: { "content-type": "application/json", ...(key ? { "x-admin-key": key } : {}) }, body: JSON.stringify({ token: deviceToken() }) });
      this.showToast(this.T(r.ok ? "room_deleted" : r.status === 403 ? "del_refused" : "rooms_error"));
      if (r.ok) { keepPasskey(id, ""); keepSeats(id, []); if (this.pick.id === id) this.pick = { id: null, seats: [] }; }
    } catch { this.showToast(this.T("rooms_error")); }
    this.loadRooms();
  }

  // Before the first move a child picks the colors of a seat on a small picture of the board,
  // so the colors are seen where they sit. Each color's yard is a button: a color picked by
  // another seat first is grey; tapping a free one takes it (in the two-color game it
  // replaces the older of the two). The picture is the board as the 3D view first shows it.
  roomColorsHtml(r, i) {
    const p = r.players[i], two = r.mode === "two", cl = r.corridor || 10, b = boardFor(r.colors, cl);
    const P = ([x, y]) => [(-x).toFixed(2), (-y).toFixed(2)];            // the 3D view's first angle
    const cen = pts => [pts.reduce((s, q) => s + q[0], 0) / pts.length, pts.reduce((s, q) => s + q[1], 0) / pts.length];
    const R = r.colors === 4 ? 1.15 : 1.6;                                  // a yard button
    const ext = Math.max(...b.outline.flat().map(Math.abs), ...b.yard.flat(2).map(Math.abs).map(v => v + R)) + 0.7;
    let s = `<svg class="mini-board" viewBox="${-ext} ${-ext} ${2 * ext} ${2 * ext}" role="group">` +
      `<polygon points="${b.outline.map(q => P(q).join(",")).join(" ")}" fill="#e8dcc2" stroke="#b9a681" stroke-width=".18" stroke-linejoin="round"/>`;
    b.track.forEach((q, k) => {
      const gate = k % cl === 0 ? COLORS[k / cl] : null;
      s += `<circle cx="${P(q)[0]}" cy="${P(q)[1]}" r=".34" fill="${gate || "#fff"}" stroke="#c9bda3" stroke-width=".06"/>`;
    });
    b.home.forEach((hs, c) => hs.forEach(q => { s += `<circle cx="${P(q)[0]}" cy="${P(q)[1]}" r=".3" fill="${COLORS[c]}" opacity=".45"/>`; }));
    for (let c = 0; c < r.colors; c++) {
      const mine = p.colors.includes(c), oi = r.players.findIndex((q, k) => k !== i && q.colors.includes(c));
      const owner = oi >= 0 ? r.players[oi] : null, taken = !mine && owner && owner.picked;
      const [x, y] = P(cen(b.yard[c])), nm = esc(COLOR_NAMES[this.lang][c]);
      const who = mine ? p.name : owner ? (owner.isAi ? "🤖" : owner.name) : "";
      s += `<g class="mini-yard${mine ? " sel" : ""}${taken ? " taken" : ""}"${taken ? "" : ` data-act="room_color" data-val="${r.id}:${i}:${c}"`}>` +
        `<title>${nm}</title>` +
        (mine ? `<circle cx="${x}" cy="${y}" r="${(R + 0.45).toFixed(2)}" fill="none" stroke="#1d1d1d" stroke-width=".28"/>` : "") +
        `<circle cx="${x}" cy="${y}" r="${R}" fill="${COLORS[c]}" stroke="#fff" stroke-width=".22"/>` +
        (who ? `<text x="${x}" y="${(+y + R * 0.2).toFixed(2)}" text-anchor="middle" font-size="${(R * 0.55).toFixed(2)}" fill="#fff" font-weight="700">${esc(shape(who).slice(0, 6))}</text>` : "") +
        "</g>";
    }
    s += "</svg>";
    return `<div class="room-colors"><div class="muted small">${this.T(two ? "pick_colors_two" : "pick_colors_one", { p: esc(p.name) })}</div>${s}</div>`;
  }

  // the head of a seat's pawns (Look.ANIMALS; owner, 2026-12-09): look only, so it may change any
  // time; the server keeps it for the user, in every room
  roomAnimalHtml(r, i) {
    const p = r.players[i], now = p.animal || Look.ANIMALS[0];
    const b = Look.ANIMALS.map(a => `<button class="choice animal${a === now ? " sel" : ""}" data-act="room_animal" data-val="${r.id}:${i}:${a}" title="${esc(this.T("animal_" + a))}">` +
      `<span class="animal-icon">${ANIMAL_ICONS[a]}</span> ${esc(this.T("animal_" + a))}</button>`).join("");
    return `<div class="room-animal"><div class="muted small">${this.T("pick_animal", { p: esc(p.name) })}</div><div class="choices">${b}</div></div>`;
  }

  async pickRoomAnimal(id, i, a) {
    const r = Array.isArray(this.rooms) && this.rooms.find(x => x.id === id), p = r && r.players[i];
    if (!p || p.animal === a) return;
    if (!/^\d{4,6}$/.test(this.pick.passkey || "")) { this.showToast(this.T("passkey_need"), true); return; }
    try {
      const res = await fetch(`${apiBase()}/api/games/${encodeURIComponent(id)}/animal`, {
        method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ seat: i, animal: a, passkey: this.pick.passkey }) });
      if (!res.ok) {
        const why = String((await res.json().catch(() => ({}))).error || "");
        this.showToast(this.T(why === "passkey wait" ? "passkey_wait" : why === "passkey" ? "passkey_wrong" : "rooms_error"));
        if (why === "passkey") { this.pick.passkey = ""; keepPasskey(id, ""); }
      }
    } catch { this.showToast(this.T("rooms_error")); }
    this.loadRooms();
  }

  async pickRoomColor(id, i, c) {
    const r = Array.isArray(this.rooms) && this.rooms.find(x => x.id === id), p = r && r.players[i];
    if (!p || p.colors.includes(c)) return;
    if (!/^\d{4,6}$/.test(this.pick.passkey || "")) { this.showToast(this.T("passkey_need"), true); return; }
    const colors = r.mode === "two" ? [p.colors[p.colors.length - 1], c] : [c];   // the newest two
    try {
      const res = await fetch(`${apiBase()}/api/games/${encodeURIComponent(id)}/colors`, {
        method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ seat: i, colors, passkey: this.pick.passkey }) });
      if (!res.ok) {
        const e = await res.json().catch(() => ({}));
        const why = String(e.error || "");
        this.showToast(this.T(why === "passkey wait" ? "passkey_wait" : why === "passkey" ? "passkey_wrong" : why.includes("taken") ? "color_taken" : why.includes("started") ? "colors_fixed" : "rooms_error"));
        if (why === "passkey") { this.pick.passkey = ""; keepPasskey(id, ""); }
      }
    } catch { this.showToast(this.T("rooms_error")); }
    this.loadRooms();
  }

  // a missing step on the first page: scroll to it and make it blink a few times (#162)
  flagMissing(sel, focus) {
    const el = document.querySelector(sel);
    if (!el) return;
    el.classList.remove("need");
    void el.offsetWidth;
    el.classList.add("need");
    el.scrollIntoView({ block: "center", behavior: "smooth" });
    if (focus) el.focus({ preventScroll: true });
    clearTimeout(this.needTimer);
    this.needTimer = setTimeout(() => el.classList.remove("need"), 3200);
  }

  setupAction(act, val) {
    if (this.toastHtml && act !== "lang") this.showToast("");   // a message on the first page stays until the next tap
    if (act === "rooms_reload") { this.rooms = null; this.render(); this.loadRooms(); return; }
    if (act === "guide") { this.tutor.hide(true); this.tutor.openList(); return; }   // lessons and practice scenes
    if (act === "mk_open") { this.openMake(); return; }
    if (act === "mk_cancel") { this.make = null; this.render(); return; }
    if (act === "mk_create") { this.makeRoom(); return; }
    if (act === "room_stats") { this.showStats(val); return; }
    if (act === "room_delete") { this.deleteRoom(val); return; }
    if (act === "room_open") {                       // tap a room: its free names open (again: it closes)
      this.delSure = null;
      this.pick = this.pick.id === val ? { id: null, seats: [] } : { id: val, seats: this.keptSeats(val), passkey: passkeyOf(val) };
      this.render();
      return;
    }
    if (act === "who") {
      const [id, i] = [val.split(":")[0], +val.split(":")[1]];
      if (this.pick.id !== id) this.pick = { id, seats: this.keptSeats(id), passkey: passkeyOf(id) };
      const k = this.pick.seats.indexOf(i);
      if (k >= 0) this.pick.seats.splice(k, 1); else this.pick.seats.push(i);
      this.render();
      return;
    }
    if (act === "room_color") { const [id, i, c] = String(val).split(":"); this.pickRoomColor(id, +i, +c); return; }
    if (act === "room_animal") { const [id, i, a] = String(val).split(":"); this.pickRoomAnimal(id, +i, a); return; }
    if (act === "join") {
      // Start never fails silently (#162): say what is missing and point at it
      if (!this.pick.seats.length) { this.showToast(this.T("start_need_name"), true); this.flagMissing(".room.open .room-names"); return; }
      if (!/^\d{4,6}$/.test(this.pick.passkey || "")) { this.showToast(this.T("passkey_need"), true); this.flagMissing("#pk", true); return; }
      keepPasskey(this.pick.id, this.pick.passkey);
      keepSeats(this.pick.id, this.pick.seats);
      this.startOnline(this.pick.id, [...this.pick.seats].sort());
      return;
    }
  }

  // ------------------------------------------------------------ ribbon
  // The ribbon at the top holds everything that is not on the board: the players, whose turn it
  // is, the hint, the actions (a big die to roll, card, castle break, tunnels, undo...) and the
  // tools (view, scores, info, debug, language, speed, menu). Longer lists (all moves, which
  // move, the computer's plan, the final places) open in a card under the ribbon.
  render() {
    if (!this.game) { this.renderSetup(); return; }
    const g = this.game, el = $("#ribbon"), drop = $("#drop");
    el.dir = drop.dir = this.rtl ? "rtl" : "ltr";
    this.hint.textContent = t(this.lang, this.board.viewMode ? "view_hint" : "view_hint_off");
    const dec = g.pending, p = g.players[g.turn];
    const locked = this.online && !this.rp && this.online.debugBy && this.online.debugBy.length ? this.online.debugBy : null;
    const pres = this.online && !this.rp && !g.over ? this.online.pres : null, paused = this.paused();
    const human = dec && !p.isAi && !g.over && !this.rp && !locked && !paused;     // replay (debug) mode: view only
    if (dec !== (this.sel && this.sel.dec)) { this.resetSelection(dec); this.tunnelOpen = null; }
    let status, hint = "", acts = "", list = "", opts = [], shown = g.state, hunterPick = null;
    const pre = {};                     // the roll-time buttons: roll, card, castle break, tunnels
    const btn = (attrs, label, cls = "", icon = "") =>
      `<button class="btn rb-btn ${cls}" ${attrs}>${icon}<span>${label}</span></button>`;
    const optHtml = (o, k) => {
      const lines = Array.isArray(o.label) ? o.label : [o.label];
      return `<button class="opt" data-opt="${k}">${lines.map(x => `<div>${this.S(x)}</div>`).join("")}</button>`;
    };
    if (g.over) {
      status = `<b>${this.T("game_over")}</b>`;
      // play again: a new room with the same players (the server makes it once)
      const again = this.online.seats.length;
      acts = (again ? btn('data-act="again"', this.T("play_again"), "primary") : "") + btn('data-act="menu"', this.T("new_game"), again ? "" : "primary");
    } else {
      const who = t(this.lang, pres && pres.seats[g.turn] === "computer" ? "pres_plays" : this.online && this.online.remote.has(g.turn) ? "online_other" : p.isAi ? "thinking" : "your_turn");
      status = `<b class="rb-turn">${this.T("turn", { p: tr(this.lang, p.name), who })}</b> <span class="muted small">${this.T("round", { n: g.turnNo })}</span>${this.presHtml(pres)}`;
      // a "dice" decision is only the table waiting for the server's throw: its debug note is not for players (#163)
      if (dec && dec.note && dec.kind !== "dice" && !(human && dec.kind === "keep")) hint = this.S(dec.note);
      if (dec && dec.kind === "dice") {
        // the table waits for the server's throw; nothing to set or press here
      } else if (human && dec.kind === "play" && !this.sel.list) {
        const sel = this.sel;
        shown = sel.picks.length ? sel.picks[sel.picks.length - 1].state : g.state;
        // the hunter's two ways in are asked on the board, in a bubble over the hunter (owner, 2026-11-02)
        const hunterAmbig = sel.ambig && sel.ambig.every(c => c.cand.step.mover[0] === "hn");
        hint = this.T(hunterAmbig ? "pick_hunter_dir" : sel.ambig ? "pick_which" : sel.piece ? "pick_die_for_piece" : (sel.die === null ? "pick_die" : "pick_piece"));
        if (!sel.ambig && sel.seqs.some(q => q.steps.some(x => x.mover[0] === "hn"))) hint += ` <span class="muted">${this.T("hunter_ready")}</span>`;
        if (sel.picks.length) hint += `<div class="muted small">${sel.picks.map(x => this.S(x.step.desc)).join(" · ")}</div>`;
        if (hunterAmbig) {
          opts = sel.ambig;
          const pl = opts[0].cand.step.mover[1];
          hunterPick = [pl, g.hunterEligible(pl, shown), opts.map((c, k) => ({ k, dir: c.cand.step.mover[2],
            label: t(this.lang, c.cand.step.mover[2] === 1 ? "hunter_go_fwd" : "hunter_go_back") }))];
        } else if (sel.ambig) { opts = sel.ambig; list = opts.map((c, k) => `<button class="opt" data-opt="${k}">${this.S(c.label)}</button>`).join(""); }
        acts = btn(`data-act="undo" ${sel.picks.length ? "" : "disabled"} title="${this.T("undo_hint")}"`, this.T("undo"), "undo", ICON.undo);   // the all-moves list button is hidden for now (the owner will decide later)
      } else if (human && dec.kind === "keep") {
        if (dec.options.some(o => Array.isArray(o.payload))) hint = this.T("pick_keep");
        // Second try sits next to the big die as an icon (see below); the rest stay as buttons
        const r = dec.options.findIndex(o => o.payload === "retry");
        if (r >= 0) pre.retry = `data-pay="retry" title="${this.S(dec.options[r].label)}" aria-label="${this.S(dec.options[r].label)}"`;
        acts = dec.options.filter(o => !Array.isArray(o.payload) && o.payload !== "retry").map(o =>
          btn(`data-pay="${esc(o.payload)}"`, this.S(o.label), o.payload === "gift" ? "primary" : "")).join("");
      } else if (human && dec.kind === "pre_roll") {
        opts = dec.options;
        const tunnels = [];
        let undo = null;
        dec.options.forEach((o, k) => {
          if (o.payload === "roll") pre.roll = `data-opt="${k}" title="${this.S(o.label)}"`;
          else if (o.payload === "triple") pre.card = `data-opt="${k}" title="${this.S(o.label)}"`;
          else if (o.payload === "break") pre.brk = `data-opt="${k}" title="${this.S(o.label)}"`;
          else if (o.payload[0] === "untunnel") undo = k;     // the last declared tunnel
          else tunnels.push(k);
        });
        // a tunnel declared this turn can be taken back until the dice are rolled
        if (g.cfg.tunnels_on) acts = btn(undo === null ? `disabled title="${this.T("undo")}"` : `data-opt="${undo}" title="${this.S(dec.options[undo].label)}"`,
          this.T("undo"), "undo", ICON.undo);
        // one Tunnels button per color (its icon in that color); it opens even with nothing to
        // declare, to say why. The open color's tunnels are listed and drawn on the board, where a
        // tap on a tunnel declares it (phones have no hover).
        if (g.cfg.tunnels_on) {
          pre.tun = {};
          for (const k of tunnels) { const c = dec.options[k].payload[1]; pre.tun[c] = (pre.tun[c] || 0) + 1; }
        }
      } else if (human) {
        opts = dec.options;
        list = opts.map(optHtml).join("");
        if (dec.kind === "play") acts = btn('data-act="clicks"', this.T("by_clicks"));
      }
      // the roll-time buttons stay in their places, greyed out until they can be used
      const two = g.mode === "two";
      acts = `<button class="btn rb-roll" ${pre.roll || "disabled"}>${ICON.die}<span>${this.T("roll_short")}</span></button>` +
        `<button class="btn rb-retry sat" style="--slot:0" ${pre.retry || `disabled title="${this.T("retry")}" aria-label="${this.T("retry")}"`}>${ICON.retry}</button>` +
        (two ? btn(`${pre.card || "disabled"} data-n="${g.cards[g.turn]}" style="--slot:1"`, this.T("card_short", { n: g.cards[g.turn] }), "pre sat rb-card", ICON.card) : "") +
        (two && g.cfg.break_decl_on && SHOW_BREAK_BTN ? btn(pre.brk || "disabled", this.T("break_short"), "pre", ICON.castle) : "") +
        (g.cfg.tunnels_on ? p.colors.map((c, k) => {
          const n = pre.tun ? pre.tun[c] || 0 : 0;
          return btn(`${pre.tun ? `data-act="tunnels" data-val="${c}"` : "disabled"} data-n="${n}" style="--tc:${COLORS[c]};--slot:${(two ? 2 : 1) + k}" title="${esc(this.T("tunnel_menu", { n }))}: ${esc(COLOR_NAMES[this.lang][c])}"`,
            esc(num(this.lang, n)), `pre sat tunc${pre.tun && this.tunnelOpen === c ? " on" : ""}`, ICON.tunnel);
        }).join("") : "") + acts;
      // Undo comes and goes (two-dice moves, tunnels before the roll); keep its slot so the dock
      // never changes width and the icons never shift (owner, 2026-11-05)
      if (!acts.includes('rb-btn undo"')) acts += '<button class="btn rb-btn undo slot-keep" disabled aria-hidden="true" tabindex="-1"></button>';
    }
    if (this.scoresMode) { hint = `<b>${this.T("scores_on")}</b> ${this.T("scores_legend")}`; list = ""; }
    if (locked && !g.over) { status = `<b class="rb-dbg">${this.T("replay_locked", { p: locked.map(x => x === "?" ? this.T("replay_someone") : this.S(x)).join("، ") })}</b>`; hint = ""; list = ""; }
    else if (paused) {                 // not everyone is in, or somebody left (#177, #178)
      const missing = pres.waiting ? pres.seats.map((s, i) => (s === "away" ? i : -1)).filter(i => i >= 0) : pres.ask ? pres.ask.seats : pres.hold;
      status = `<b class="rb-turn">${this.T("pres_wait", { p: this.names(missing) })}</b>${this.presHtml(pres)}`;
      hint = pres.waiting ? this.T("pres_wait_hint") : ""; list = "";
    }
    if (this.rp) { status = `<b class="rb-dbg">${this.T("replay_on")}</b> ${status}`; hint = ""; list = ""; }
    this.shownOpts = opts;
    el.innerHTML = `<div class="rb-players">${this.playersHtml()}</div>
      <div class="rb-status"><div class="rb-line">${status}</div></div>${locked ? "" : this.presCard(pres)}
      <div class="rb-actions">${acts}</div>${this.replayBarHtml()}
      <div class="rb-tools">${this.toolsHtml()}</div>`;
    this.fitReplayBar(el);
    RollDie.mount(el);
    drop.innerHTML = list;
    drop.hidden = !list;
    if (this.practice && this.practice.status !== "go") hint = "";   // the scene is over: no hint for a move that will not come
    this.showToast(hint, this.scoresMode);
    $("#stage").classList.toggle("has-drop", !!list);
    if (hunterPick) this.board.hunterChoice(...hunterPick);
    else this.board.hunterChoice(null);
    this.tutor.rendered();
    // with the Tunnels list open, every tunnel that can be declared is drawn in its piece's color
    this.board.tunnelCands = human && dec.kind === "pre_roll" && this.tunnelOpen !== null && this.tunnelOpen !== undefined
      ? dec.options.map(o => o.payload).filter(pl => Array.isArray(pl) && pl[0] === "tunnel" && pl[1] === this.tunnelOpen) : [];
    if (g.over) {
      this.board.sync(g.state);
      this.board.preview(null);
      this.board.clearDice();
      return;
    }
    this.syncDice(dec, human);
    this.board.sync(shown, this.sel && this.sel.piece);
    this.board.showTargets(this.sel && this.sel.piece && human && dec.kind === "play" ? this.pieceTargets() : []);
    this.board.preview(human && dec.kind === "play" ? this.tutor.preview : null);   // the guide's «Show me»
  }

  // ------------------------------------------------------------ who is here (server/presence.js)
  // the game waits: not everyone has entered yet, or somebody left
  paused() {
    const o = this.online, m = o && o.pres;
    return !!(m && !this.rp && this.game && !this.game.over && (m.waiting || m.ask || m.hold.length));
  }

  names(seats) { return seats.map(i => tr(this.lang, this.game.players[i].name)).join(this.rtl ? "، " : ", "); }

  // "2/3" people in the room; green with a tick when everyone is here
  presHtml(m) {
    if (!m) return "";
    const people = m.seats.filter(s => s !== "ai"), n = people.filter(s => s === "here").length, all = n === people.length;
    return ` <span class="pres${all ? " all" : ""}" title="${all ? this.T("pres_all") : this.T("pres_some", { n, m: people.length })}">👥 ${num(this.lang, n)}/${num(this.lang, people.length)}${all ? " ✓" : ""}</span>`;
  }

  // the question after somebody left, and the button to go on without them after a no
  presCard(m) {
    if (!m || m.waiting || !(m.ask || m.hold.length)) return "";
    const seats = m.ask ? m.ask.seats : m.hold, p = this.names(seats), plays = this.online.seats.length;
    const btn = (act, key, cls = "") => `<button class="btn ${cls}" data-act="${act}">${this.T(key, { p })}</button>`;
    const text = m.ask ? `<b>${this.T("pres_left", { p })}</b><div>${this.T("pres_ask", { p })}</div>` +
        (m.ask.of > 1 ? `<div class="muted small">${this.T("pres_votes", { n: m.ask.yes, m: m.ask.of })}</div>` : "")
      : `<b>${this.T("pres_hold", { p })}</b>`;
    const acts = !plays ? "" : m.ask ? (m.ask.mine ? "" : btn("pres_yes", "pres_yes", "primary")) + btn("pres_no", "pres_no")
      : btn("pres_goon", "pres_goon", "primary");
    return `<div class="pres-card" role="dialog">${text}${acts ? `<div class="pres-acts">${acts}</div>` : ""}</div>`;
  }

  presSend(msg) {
    const o = this.online;
    if (o && o.ws && o.ws.readyState === 1) o.ws.send(JSON.stringify(msg));
  }

  // one chip per player: colors, name, score, cards left, stuck / place
  playersHtml() {
    const g = this.game;
    return g.players.map((pl, i) => {
      const place = g.places.indexOf(i);
      const tags = [];
      if (this.online && this.online.seats.includes(i)) tags.push(`<span class="tag you">${this.T("you")}</span>`);
      const at = this.online && this.online.pres && !this.practice ? this.online.pres.seats[i] : null;
      if (at === "computer") tags.push(`<span title="${this.T("pres_plays")}">🤖</span>`);
      if (place >= 0) tags.push(`<span class="tag">${this.T("place", { n: place + 1 })}</span>`);
      if (g.mode === "two") tags.push(`<span class="cards" title="${this.T("cards", { n: g.cards[i] })}">${ICON.cardSmall}${num(this.lang, g.cards[i])}</span>`);
      if (g.stuck(i) && place < 0) tags.push(`<span class="stuck" title="${this.T("stuck")}">${ICON.stuck}</span>`);
      const vo = this.voice && this.voice.voiceOf(i);       // another device's microphone: mute it here
      if (vo) tags.push(`<button class="vq${vo.quiet ? " off" : ""}${vo.muted ? " shut" : ""}" data-act="vquiet" data-val="${i}" title="${this.T(vo.quiet ? "voice_loud" : "voice_quiet", { p: tr(this.lang, pl.name) })}">${vo.quiet ? ICON.earOff : ICON.ear}</button>`);
      const talk = this.voice && this.voice.speaking.has(i) ? " speaking" : "";
      return `<div class="chip${talk}${i === g.turn && !g.over ? " turn" : ""}${place >= 0 ? " done" : ""}${at === "away" ? " away" : ""}" data-act="chip" data-val="${i}">` +
        (at === "here" || at === "away" ? `<span class="pdot ${at}" title="${this.T(at === "here" ? "pres_here" : "pres_away")}"></span>` : "") +
        pl.colors.map(c => `<span class="dot" style="background:${COLORS[c]}"></span>`).join("") +
        `<span class="nm">${this.S(pl.name)}</span><b class="pts" title="${this.T("score", { n: g.state.scores[i] })}">${esc(num(this.lang, g.state.scores[i]))}</b>${tags.join("")}</div>`;
    }).join("");
  }

  // view, scores, info, debug, language, computer speed, menu
  toolsHtml() {
    if (this.practice) return "";                     // a practice scene has only its own bar (js/tutor.js)
    return this.micHtml() + `<button class="btn rb-btn icon hud-btn tu-help-btn${this.tutor.helpOn ? " on" : ""}" data-act="help" title="${esc(this.tutor.text("help"))}" aria-pressed="${this.tutor.helpOn}"><b>?</b></button>` + `<button class="btn rb-btn icon hud-btn${this.scoresMode ? " on" : ""}" data-act="scores" title="${this.T("scores")}" aria-pressed="${!!this.scoresMode}">${ICON.star}</button>` +
      `<button class="btn rb-btn icon hud-btn${this.hudOpen ? " on" : ""}" data-act="hud" aria-expanded="${!!this.hudOpen}" title="${this.T("menu")}">${ICON.menu}</button>` +
      `<div class="hudpop" ${this.hudOpen ? "" : "hidden"}>` + this.drawerHtml() + "</div>";
  }

  // voice chat (online, when the admin lets one of this device's players talk): closed, open or muted
  micHtml() {
    const v = this.voice;
    if (!v) return "";
    // speaker mode (phones): the others' voices on the loudspeaker; shown while there is someone to hear
    const spk = v.hearing ? `<button class="btn rb-btn icon spk-btn${v.speaker ? " on" : ""}" data-act="speaker" aria-pressed="${v.speaker}" title="${this.T(v.speaker ? "speaker_on" : "speaker_off")}">${v.speaker ? ICON.speaker : ICON.speakerOff}</button>` : "";
    if (!v.can) return spk;
    const st = v.micState;
    return spk + `<button class="btn rb-btn icon mic-btn mic-${st}" data-act="mic" aria-pressed="${st === "live"}" title="${this.T("mic_" + st)}">${st === "live" ? ICON.mic : ICON.micOff}</button>`;
  }

  // the drawer under the menu button: scores, info, debug, language, speed, sound, leave
  drawerHtml() {
    return "" +
      `<button class="btn rb-btn icon" data-act="info" title="${this.T("info")}">${ICON.info}<span>${this.T("info")}</span></button>` +
      this.langSelect() +
      `<label class="rb-speed" title="${this.T("speed")}">${ICON.speed}<select data-act="speed" aria-label="${this.T("speed")}">` +
        Object.keys(Look.ANIM_SPEEDS).map(k => `<option value="${k}" ${k === this.speed ? "selected" : ""}>${this.T("speed_" + k)}</option>`).join("") + "</select></label>" +
      `<button class="btn rb-btn icon${this.sound ? "" : " off"}" data-act="sound" aria-pressed="${this.sound}" title="${this.T(this.sound ? "sound_off" : "sound_on")}">${this.sound ? ICON.soundOn : ICON.soundOff}<span>${this.T("sound")}</span></button>` +
      `<button class="btn rb-btn icon" data-act="menu" title="${this.T("menu")}">${ICON.menu}<span>${this.T("menu")}</span></button>`;
  }

  // ------------------------------------------------------------ click-by-click moves
  // A play is made die by die: always click a die first, then the piece that moves with it.
  // With three dice (stuck, card, bonus) the two dice clicked are the ones kept.
  resetSelection(dec) {
    this.sel = { dec, picks: [], die: null, keep: [], ambig: null, list: false, piece: null,
      seqs: dec && dec.kind === "play" && !this.game.players[this.game.turn].isAi ? this.game.sequences(dec) : [] };
    this.autoDie();
  }

  // sequences that agree with what has been clicked so far
  matching() {
    const { picks, seqs } = this.sel;
    return seqs.filter(q => picks.every((x, k) => q.dieIdx[k] === x.di && q.steps[k].mover.join() === x.step.mover.join()));
  }

  usableDice() {
    const n = this.sel.picks.length;
    return new Set(this.matching().map(q => q.dieIdx[n]));
  }

  // Select the die by itself when there is no real choice (one die left, or equal values).
  autoDie() {
    const sel = this.sel;
    if (!sel.dec || sel.dec.kind !== "play" || sel.die !== null) return;
    const use = [...this.usableDice()];
    if (use.length && use.every(di => sel.dec.dice[di] === sel.dec.dice[use[0]])) sel.die = Math.min(...use);
  }

  // candidate next steps for the selected die, one per mover
  candidates() {
    const sel = this.sel, n = sel.picks.length, out = new Map();
    if (sel.die === null) return [];
    for (const q of this.matching()) {
      if (q.dieIdx[n] !== sel.die) continue;
      const key = q.steps[n].mover.join();
      if (!out.has(key)) out.set(key, { step: q.steps[n], state: q.states[n], di: sel.die });
    }
    return [...out.values()];
  }

  pickCandidate(c) {
    const sel = this.sel;
    const before = sel.picks.length ? sel.picks[sel.picks.length - 1].state : this.game.state;
    const entry = [{ before, after: c.state, step: c.step }];
    sel.picks.push(c);
    sel.die = null;
    sel.ambig = null;
    sel.piece = null;
    const done = this.matching().filter(q => q.steps.length === sel.picks.length);
    if (done.length) { this.choose(done[0].option, entry); return; }
    this.autoDie();
    this.render();
    const end = this.board.animateSteps(entry, this.hop());
    this.scorePops(null, entry, end);
  }

  hop() { return this.delay * Look.HOP_SHARE; }

  // a nest that has just been filled shines (after the piece has landed)
  checkNests(when = performance.now()) {
    const g = this.game;
    this.doneNests = this.doneNests || new Set();
    for (let c = 0; c < g.cfg.n_colors; c++) {
      if (g.owner[c] === null || this.doneNests.has(c) || !g.colorComplete(g.state, c)) continue;
      this.doneNests.add(c);
      setTimeout(() => this.board.celebrate(c), Math.max(0, when - performance.now()));
    }
  }

  // the play step by step, for the animation: [{before, after, step}]
  // waiting for an animation (move, dice or card), or locked by the scores view
  busy() {
    const now = performance.now();
    return this.scoresMode || this.confirming || (this.hold && now < this.hold.until) || this.board.isAnimating() || this.board.diceRolling() || now < (this.cardUntil || 0);
  }

  // A triple-dice card is played: the card flies in over the board, the three dice glow for 2 s.
  cardEffect() {
    this.cardUntil = performance.now() + 2000;
    sound.knock();                                      // knock, knock, knock: three dice
    this.board.glowDice(2000);
    const fx = document.createElement("div");
    fx.className = "card-fx";
    const g = this.game, dice = g.pending && g.pending.kind === "dice" ? [] : g.lastDice;   // debug: dice not set yet
    fx.innerHTML = `<div class="card-fx-card"><div class="card-fx-dice">${dice.map(v => dieHtml(v, "", "")).join("")}</div>
      <div class="card-fx-text" dir="${this.rtl ? "rtl" : "ltr"}">${this.T("card_fx")}</div></div>`;
    $("#stage").appendChild(fx);
    setTimeout(() => fx.remove(), 2000);
    setTimeout(() => this.render(), 2050);              // end of the dice glow
  }

  // A short message card over the board (like the triple-dice card): it pops up and fades within
  // about a second. Everyone sees it, it blocks nothing. dice: dice to show; colors: color dots.
  // at: an element to show the card next to (a player chip) instead of over the board;
  // ms: how long it stays.
  flashBanner(text, dice = null, colors = null, at = null, ms = 1000) {
    const fx = document.createElement("div");
    fx.className = at ? "card-fx near" : "card-fx";
    fx.innerHTML = `<div class="card-fx-card quick">${dice ? `<div class="card-fx-dice">${dice.map(v => dieHtml(v, "", "")).join("")}</div>` : ""}
      ${colors ? `<div class="card-fx-dots">${colors.map(c => `<span class="dot" style="background:${COLORS[c]}"></span>`).join("")}</div>` : ""}
      <div class="card-fx-text" dir="${this.rtl ? "rtl" : "ltr"}">${text}</div></div>`;
    fx.firstElementChild.style.animationDuration = ms + "ms";
    if (at) {
      const r = at.getBoundingClientRect();
      fx.style.left = Math.round(r.left + r.width / 2) + "px";
      fx.style.top = Math.round(r.bottom + 6) + "px";
      document.body.appendChild(fx);
      const w = fx.offsetWidth, x = r.left + r.width / 2 - w / 2;      // keep it on the screen
      fx.style.left = Math.round(Math.max(6, Math.min(innerWidth - w - 6, x))) + "px";
    } else $("#stage").appendChild(fx);
    setTimeout(() => fx.remove(), ms);
  }

  // a stuck player's three dice and the gift six get a short message, so every player sees why
  throwBanners(from) {
    const g = this.game;
    for (const e of g.log.slice(from)) {
      if (!e || (e.key !== "log_stuck" && e.key !== "log_gift")) continue;
      const q = e.params, name = shape(tr(this.lang, q.p));
      if (e.key === "log_stuck") this.flashBanner(this.T("stuck_fx", { p: name }), [q.a, q.b, q.c], null);
      else this.flashBanner(this.T("gift_fx", { p: name }), [6], null);
    }
  }

  // The dice live on the board. A new throw lands in the middle and settles at the player's
  // yard; played dice dim, a burnt die gets a red cross, and the dice fade once the turn has
  // passed. Two of three dice kept: the third fades.
  syncDice(dec, human) {
    const g = this.game, b = this.board, now = performance.now();
    const hold = this.hold && now < this.hold.until ? this.hold : null;
    if (hold) {                                   // burnt dice of the player before (see choose)
      if (this.diceRef !== hold.dice) {
        b.throwDice(hold.dice, g.players[hold.player].colors, 1);
        this.rolling = true;
        this.diceRef = hold.dice;
        this.diceOwner = hold.player;
        this.diceCleared = false;
      }
      b.diceStates(hold.dice.map(() => "burnt"));
      return;
    }
    let cur;
    if (dec && ["play", "keep"].includes(dec.kind)) cur = dec.dice;
    else if (dec && dec.kind === "dice") cur = this.online ? this.diceRef : dec.dice;   // online: the server's throw is on its way
    else if (g.lastDice !== this.seenLast) cur = g.lastDice;   // a throw with no move: every die burns
    else cur = this.diceRef;
    this.seenLast = g.lastDice;
    const colors = p => g.players[p].colors;
    if (cur !== this.diceRef) {
      const owner = dec && dec.dice === cur ? dec.player : (this.prevTurn ?? g.turn);
      if (cur && this.keptFrom && this.keptFrom === this.diceRef && cur.length === 2) b.keepDice(this.keptIdx);
      else if (cur && dec && dec.kind === "dice") b.placeDice(cur, colors(owner));
      else if (cur && cur.length) {
        const ai = g.players[owner].isAi;
        b.throwDice(cur, colors(owner), ai ? Math.max(0.45, Math.min(1.3, this.delay / 650)) : 1);
        this.rolling = true;
      }
      this.keptFrom = null;
      this.diceRef = cur;
      this.diceOwner = owner;
      this.diceCleared = false;
    } else if (cur && dec && dec.kind === "dice" && !this.online) b.placeDice(cur, colors(dec.player));
    this.prevTurn = g.turn;
    if (!cur) return;
    if (this.diceOwner !== g.turn && !this.diceCleared && !b.diceRolling()) {   // the turn has passed: fade after the move
      const at = Math.max(b.animEnd || 0, this.settledAt || 0) + 600;
      if (now >= at) { b.clearDice(); this.diceCleared = true; }
      else { clearTimeout(this.diceTimer); this.diceTimer = setTimeout(() => this.render(), at - now + 20); }
    }
    const sel = this.sel, mine = dec && dec.dice === cur;
    let states;
    if (mine && dec.kind === "dice") states = cur.map(() => "edit");
    else if (mine && human && dec.kind === "keep" && dec.options.some(o => Array.isArray(o.payload))) {
      states = cur.map((_, k) => sel.keep.includes(k) ? "sel" : "pick");
    } else if (mine && human && dec.kind === "play" && !sel.list) {
      const used = new Set(sel.picks.map(x => x.di));
      const use = sel.piece ? this.pieceDice(sel.piece) : this.usableDice();
      states = cur.map((_, k) => used.has(k) ? "used" : (sel.die === k ? "sel" : (use.has(k) ? "pick" : "off")));
    } else if (mine) states = cur.map(() => "idle");
    else if (this.usedFrom === cur) states = cur.map((_, k) => this.usedIdx.includes(k) ? "used" : "burnt");
    else states = cur.map(() => "burnt");                   // no move was possible
    b.diceStates(states);
  }

  // which of the dice a play used (matched by value)
  usedDice(dice, play) {
    const left = dice.map((v, k) => k), out = [];
    for (const s of play.steps || []) {
      const j = left.findIndex(k => dice[k] === s.die);
      if (j >= 0) out.push(left.splice(j, 1)[0]);
    }
    return out;
  }

  // which two of three dice a "keep" choice keeps, in the order of the kept pair
  keptDice(dice, pair) {
    const pref = this.sel && this.sel.keep.length === 2 ? this.sel.keep : [];
    const left = pref.concat(dice.map((v, k) => k).filter(k => !pref.includes(k)));
    return pair.map(v => left.splice(left.findIndex(k => dice[k] === v), 1)[0]);
  }

  // A die on the board was clicked (step +1 or -1 for the debug dice being set).
  dieClick(hit, ev, step = 1) {
    const g = this.game;
    if (!g || !hit || hit.die === undefined || !g.pending) return;
    if (g.pending.kind === "dice") {
      if (this.online) return;                                   // only debug sets dice by hand
      const d = g.pending.dice, k = hit.die;
      d[k] = ((d[k] - 1 + step) % 6 + 6) % 6 + 1;
      this.render();
      return;
    }
    if (step === 1) this.clickDie(hit.die, ev);
  }

  toggleScores() {
    const g = this.game;
    this.scoresMode = !this.scoresMode;
    const shown = this.sel && this.sel.picks.length ? this.sel.picks[this.sel.picks.length - 1].state : g.state;
    this.board.showScores(this.scoresMode ? shown : null, x => num(this.lang, x));
    if (!this.scoresMode) this.nextAi = performance.now() + this.delay;
    this.render();
  }

  clickDie(k, ev) {
    const g = this.game, dec = g.pending, sel = this.sel;
    if (this.busy()) return;
    if (!dec || g.players[g.turn].isAi) return;
    if (this.board.viewMode) this.board.setViewMode(false);   // back to playing
    if (dec.kind === "keep") {
      if (!dec.options.some(o => Array.isArray(o.payload))) return;
      sel.keep = sel.keep.includes(k) ? sel.keep.filter(x => x !== k) : sel.keep.concat([k]);
      if (sel.keep.length === 2) {
        const pair = sel.keep.map(i => dec.dice[i]).sort((a, b) => a - b).join();
        const o = dec.options.find(x => Array.isArray(x.payload) && x.payload[1].join() === pair);
        if (o) { this.choose(o); return; }
      }
      this.render();
      return;
    }
    if (dec.kind !== "play" || sel.list) return;
    if (sel.piece) {                         // piece first: this die moves it
      if (!this.pieceDice(sel.piece).has(k)) { this.forbidMove(ev, sel.piece, [k]); return; }
      sel.die = k;
      this.movePiece(sel.piece, ev);
      return;
    }
    if (!this.usableDice().has(k)) return;
    sel.die = sel.die === k ? null : k;
    sel.ambig = null;
    this.render();
  }

  // Does mover m stand for the clicked piece? Any yard piece stands for its color's yard mover.
  moverMatcher(pc) {
    const sel = this.sel, g = this.game;
    const shown = sel.picks.length ? sel.picks[sel.picks.length - 1].state : g.state;
    const inYard = pc[0] === "p" && shown.pos[pc[1]][pc[2]] === -1;
    if (pc[0] === "hn") return m => m[0] === "hn" && m[1] === pc[1];   // the waiting hunter: either direction
    return m => (m[0] === pc[0] && m.join() === pc.join())
      || (inYard && m[0] === "p" && m[1] === pc[1] && shown.pos[m[1]][m[2]] === -1);
  }

  // dice the piece can move with now
  pieceDice(pc) {
    const n = this.sel.picks.length, isMe = this.moverMatcher(pc);
    return new Set(this.matching().filter(q => isMe(q.steps[n].mover)).map(q => q.dieIdx[n]));
  }

  // Where the selected piece can go: one target per usable die (equal dice: one target).
  pieceTargets() {
    const sel = this.sel, n = sel.picks.length, isMe = this.moverMatcher(sel.piece), out = [];
    const seen = new Set();
    for (const q of this.matching()) {
      if (!isMe(q.steps[n].mover)) continue;
      const di = q.dieIdx[n], m = q.steps[n].mover, st = q.states[n];
      const pos = m[0] === "p" ? this.board.piecePos(st, m[1], m[2]) : this.board.hunterPos(st, m[1]);
      const k = pos.x.toFixed(2) + "," + pos.z.toFixed(2);
      if (seen.has(k)) continue;
      seen.add(k);
      out.push({ id: out.length, di, pos, label: sel.dec.dice[di] });
    }
    this.shownTargets = out;
    return out;
  }

  // move the piece with the selected die, or show the "not allowed" sign
  movePiece(pc, ev) {
    const g = this.game, sel = this.sel, isMe = this.moverMatcher(pc);
    const mine = this.candidates().filter(c => isMe(c.step.mover));
    if (mine.length === 1) this.pickCandidate(mine[0]);
    else if (mine.length > 1) {
      sel.ambig = mine.map(x => ({ cand: x, label: x.step.desc }));
      this.render();
    } else {
      this.forbidMove(ev, pc, [sel.die]);
    }
  }

  // The "not allowed" sign. When an opponent's wall or castle stops piece pc with one of these
  // dice (indices into the throw), the sign of that wall or castle shows on its pieces instead.
  forbidMove(ev, pc, dieIdx) {
    const g = this.game, sel = this.sel;
    const shown = sel.picks.length ? sel.picks[sel.picks.length - 1].state : g.state;
    if (pc && pc[0] === "p" && sel.dec)
      for (const di of dieIdx) {
        const b = g.blockerOf(shown, g.turn, pc, sel.dec.dice[di]);
        if (b) { this.board.forbidStructure(shown, b, ev); return; }
      }
    this.board.forbid(ev);
    if (sel.dec) this.tutor.onForbid(pc, dieIdx.map(di => sel.dec.dice[di]));
  }

  // A short message at the top for 2 s, then it fades.
  flash(html) {
    const el = this.flashEl;
    clearTimeout(this.flashTimer);
    el.innerHTML = html;
    el.classList.remove("show");
    void el.offsetWidth;
    el.classList.add("show");
    this.flashTimer = setTimeout(() => el.classList.remove("show"), 2000);
  }

  // A Tunnels button: its color's tunnels are drawn on the board (a tap on one declares it,
  // its cost is written over the exit). A color with none says why in a short message.
  openTunnels(c) {
    const g = this.game;
    this.tunnelOpen = this.tunnelOpen === c ? null : c;
    if (this.tunnelOpen !== null) {
      const why = g.tunnelBlockers(g.turn), key = why.all || why.colors[c];
      if (key) this.flash(`<span class="dot" style="background:${COLORS[c]}"></span> ${this.T(key.replace("tun_why_", "tun_short_"))}`);
    }
    this.render();
  }

  // Points over the pieces' heads once the move has landed: what a capturing piece won (+), and
  // what a hit general or marshal costs its player (−, the bounty).
  // Each step's points pop up when that step has landed (owner, 2026-11-07: not after the last
  // die): the server's step states carry the points of the captures so far (server/frames.js
  // scoredStates). Without steps, the points of the whole event pop up at its end.
  scorePops(earned, entries, end) {
    const g = this.game;
    if (!entries || !entries.length) { this.popAt(this.gains(earned, g.state.earned), end); return; }
    const ends = this.board.stepEnds || [];
    entries.forEach(({ before, after, step }, k) => {
      const pops = this.gains(before.earned, after.earned);
      for (const c of step.captures) {
        const b = g.bounty(c.vkills);
        if (b && c.victim[0] === "p") pops.push([c.victim, `−${num(this.lang, b)}`, "loss"]);
      }
      this.popAt(pops, ends[k] ?? end);
    });
  }

  gains(from, to) {
    const pops = [];
    to.forEach((row, col) => row.forEach((v, i) => {
      const d = v - from[col][i];
      if (d > 0) pops.push([["p", col, i], `+${num(this.lang, d)}`, "gain"]);
    }));
    return pops;
  }

  popAt(pops, when) {
    if (pops.length) setTimeout(() => pops.forEach(p => this.board.popOver(...p)), Math.max(0, when - performance.now()));
  }

  // The hint shows on the board when it changes and fades after a few seconds, so a long
  // line never makes the ribbon grow. The scores legend stays while the scores are shown.
  showToast(html, stay) {
    const el = this.toast;
    if (html === this.toastHtml && el.classList.contains("stay") === !!stay) return;
    this.toastHtml = html;
    clearTimeout(this.toastTimer);
    el.classList.remove("show");
    el.classList.toggle("stay", !!stay);
    if (!html) return;
    el.innerHTML = html;
    // on the first page the messages show over it (#162: they were hidden under it, so a wrong step looked like nothing)
    el.classList.toggle("over-setup", !$("#setup").hidden);
    void el.offsetWidth;
    el.classList.add("show");
    if (!stay) {
      const ms = Math.min(TOAST_MAX_MS, TOAST_MS + TOAST_MS_PER_CHAR * el.textContent.length);
      this.toastTimer = setTimeout(() => el.classList.remove("show"), ms);
    }
  }

  // ------------------------------------------------------------ actions
  // A move of this device goes to the server (sendMove). An event from the server comes with its
  // frame (server/frames.js): the chosen option, the steps to animate and the game after it.
  choose(opt, entries = null, item = null) {
    const g = this.game, dec = g.pending;
    if (!item) { this.sendMove(opt, entries); return; }
    const card = dec && dec.kind === "pre_roll" && opt.payload === "triple";
    if (dec && dec.kind === "play") { this.usedFrom = dec.dice; this.usedIdx = this.usedDice(dec.dice, opt.payload); }
    if (dec && dec.kind === "keep" && Array.isArray(opt.payload)) {
      this.keptFrom = dec.dice;
      this.keptIdx = this.keptDice(dec.dice, opt.payload[1]);
    }
    g.noMove = null;
    const earned = g.state.earned.map(r => r.slice()), logFrom = g.log.length, before = g.state;
    this.table.apply(item.ev, item.frame);
    this.throwBanners(logFrom);
    // a throw with no move followed at once by the next player's throw (a stuck player throws
    // straight away): show the burnt dice first, then the next throw
    if (g.noMove && g.pending && g.pending.dice && g.pending.dice.length && (g.pending.player !== g.noMove.player || g.noMove.retry)) {
      this.hold = { ...g.noMove, until: performance.now() + 4000 };   // shortened to 1 s once the dice settle (tick)
      setTimeout(() => this.render(), 4020);
    }
    if (card) this.cardEffect();
    this.render();
    const pl = opt && opt.payload;
    if (Array.isArray(pl) && pl[0] === "tunnel") this.board.tunnelFx(pl[1], pl[2]);   // its sign above the piece
    let end = performance.now();
    if (entries && entries.length) end = this.board.animateSteps(entries, this.hop());
    this.scorePops(earned, entries, end);
    this.checkNests(end);
    this.tutor.afterMove(dec, opt, before, entries, end);
    if (g.over && !this.fireworksDone) {     // the game is over: fireworks once the last move has landed
      this.fireworksDone = true;
      const w = g.places[0];                   // the winner: fireworks in the first color, the pieces in a wave
      const wc = w !== undefined ? COLORS[g.players[w].colors[0]] : null;
      setTimeout(() => this.board.fireworks(wc), Math.max(0, end - performance.now()) + 400);
      if (w !== undefined) setTimeout(() => this.board.wave(g.players[w].colors), Math.max(0, end - performance.now()) + 600);
    }
    this.nextAi = end + this.delay;
    this.moveEnd = entries && entries.length ? end + this.delay : end;   // online: the next throw waits for this
  }

  // Click on the board. Both orders work:
  //  - die first: a click on a piece moves it with that die (or shows the "not allowed" sign);
  //  - piece first: the piece is selected and only the dice it can use stay clickable;
  //    a click on one of them makes the move. A piece with no move gets the sign.
  // The hunter enters by clicking the gate of its completed color (then: which direction).
  boardClick(hit, ev) {
    const g = this.game, sel = this.sel;
    if (g && this.tutor.helpOn) return;              // "?": the guide's layer explains taps, nothing is played
    if (this.busy() || this.rp || this.paused() || (this.online && this.online.debugBy && this.online.debugBy.length)) return;
    if (g && hit && hit.die !== undefined) { this.dieClick(hit, ev); return; }
    if (g && hit && hit.tunnel && g.pending && g.pending.kind === "pre_roll" && !g.players[g.turn].isAi) {   // a tap on a drawn tunnel declares it
      const o = g.pending.options.find(o => Array.isArray(o.payload) && o.payload.join() === hit.tunnel.join());
      if (o) this.choose(o);
      return;
    }
    if (g && hit && hit.piece && g.pending && g.pending.kind === "keep" && !g.players[g.turn].isAi
        && g.pending.options.some(o => Array.isArray(o.payload))) {   // two of three dice come first (issue #130)
      this.board.nudgeDice();
      this.flash(this.T("keep_first"));
      return;
    }
    if (!g || !hit || !g.pending || g.pending.kind !== "play" || g.players[g.turn].isAi || sel.list || sel.ambig) return;
    const shown = sel.picks.length ? sel.picks[sel.picks.length - 1].state : g.state;
    if (hit.target !== undefined && sel.piece) {     // a highlighted field of the selected piece
      const tg = this.shownTargets && this.shownTargets[hit.target];
      if (tg) { sel.die = tg.di; this.movePiece(sel.piece, ev); }
      return;
    }
    if (hit.piece) {
      const pc = hit.piece;
      if (sel.die !== null) { this.movePiece(pc, ev); return; }
      if (sel.piece && sel.piece.join() === pc.join()) { sel.piece = null; this.render(); return; }
      const dice = this.pieceDice(pc);
      if (!dice.size) {
        const used = sel.picks.map(c => c.di);
        sel.piece = null;
        this.forbidMove(ev, pc, sel.dec ? sel.dec.dice.map((_, i) => i).filter(i => !used.includes(i)) : []);
        this.render();
        return;
      }
      sel.piece = pc;
      this.render();
      return;
    }
    if (hit.field !== undefined) {
      if (sel.die === null) { this.board.forbid(ev); return; }
      // a field where a piece lands with the selected die: that piece moves there
      const lands = this.candidates().filter(c => {
        const m = c.step.mover, r = m[0] === "p" ? c.state.pos[m[1]][m[2]] : -1;
        return r >= 0 && r < g.L && g.absOf(m[1], r) === hit.field;
      });
      if (lands.length === 1) { this.pickCandidate(lands[0]); return; }
      if (lands.length > 1) {
        sel.ambig = lands.map(x => ({ cand: x, label: x.step.desc }));
        this.render();
        return;
      }
      const mine = this.candidates().filter(c => c.step.mover[0] === "hn" && g.gate(g._completedColor(g.turn, shown)) === hit.field);
      if (mine.length) {
        sel.ambig = mine.map(x => ({ cand: x, label: x.step.desc }));
        this.render();
      } else this.board.forbid(ev);
    }
  }

  // ------------------------------------------------------------ info: the scoring of this board
  showInfo(on) {
    const el = $("#info");
    el.hidden = !on;
    if (!on) return;
    const g = this.game, c = g.cfg, L = this.lang, n = c.n_colors;
    const N = x => esc(num(L, x));
    const P = (sign, x) => `<bdi dir="ltr">${sign}${N(x)}</bdi>`;   // a signed number, kept in one piece
    const row = (a, b) => `<tr><td>${a}</td><td class="pts">${b}</td></tr>`;
    const table = (title, rows) => `<h3>${this.T(title)}</h3><table class="info-table"><tbody>${rows.join("")}</tbody></table>`;
    const corr = [];
    if (c.square_points) {
      corr.push(row(this.T("info_square", { a: N(2), b: N(g.L - 1) }), this.T("info_square_pts")));
      corr.push(row(this.T("info_gate_sq", { n: N(1) }), N(c.gate_points)));
      corr.push(row(this.T("info_threshold_sq", { n: N(g.L) }), N(g.L + c.threshold_extra)));
    } else {
    for (let k = 1; k <= n; k++) {
      const name = k === 1 ? this.T("info_corr_first", { n: N(1) }) : k === n ? this.T("info_corr_final", { n: N(n) }) : this.T("info_corr", { n: N(k) });
      corr.push(row(name, N(c.corridor_points[Math.min(k - 1, c.corridor_points.length - 1)])));
    }
    corr.push(row(this.T("info_gate"), P("+", c.gate_bonus)));
    corr.push(row(this.T("info_threshold"), P("+", c.threshold_bonus)));
    }
    const brk = [row(this.T("info_wall"), P("+", c.wall_break))];
    if (c.castles && c.break_decl_on) brk.push(row(this.T("info_castle"), P("+", c.castle_break)));   // castles only break by declaration
    const ranks = [
      row(this.T("info_general", { n: N(c.general_points) }), P("×", c.general_mult)),
      row(this.T("info_marshal", { n: N(c.marshal_points) }), P("×", c.marshal_mult)),
      row(this.T("info_hit_general"), P("+", c.general_bounty) + " / " + P("−", c.general_bounty)),
      row(this.T("info_hit_marshal"), P("+", c.marshal_bounty) + " / " + P("−", c.marshal_bounty)),
    ];
    const end = [row(this.T("info_clean"), P("+", c.clean_piece_bonus)), row(this.T("info_color"), P("+", c.color_bonus))];
    c.finish_bonus.forEach((b, k) => end.push(row(this.T("info_place", { n: N(k + 1) }), P("+", b))));
    const tun = [];
    const skips = [...new Set(c.tunnels().map(([a, b]) => b - a))].sort();
    for (const k of skips) {
      const [, , T] = g.tunnelGeom(1, 1 + k);
      tun.push(row(this.T("info_tunnel", { k: N(k), f: N(T) }), P("−", c.tunnel_costs[k - 1])));
    }
    el.dir = this.rtl ? "rtl" : "ltr";
    el.innerHTML = `<div class="info-card"><div class="row between"><h2>${this.T("info_title", { n: N(n) })}</h2>
      <button class="btn" data-act="info_close">${this.T("close")}</button></div>
      ${this.online ? `<p class="small"><b>${this.T("info_game")}</b> <bdi>${esc(this.online.name || "")}</bdi> · <code dir="ltr">${esc(this.online.id)}</code></p>` : ""}
      <p class="muted small">${this.T("info_lead")}</p>
      ${table("info_dice", [row(this.T("level_" + c.level),
        c.six_chance == null ? P("", "1/6") : P("", "1/" + Math.round(1 / c.six_chance)))])}
      ${table("info_hits", corr)}${c.walls ? table("info_breaks", brk) : ""}${c.ranks ? table("info_ranks", ranks) : ""}
      ${table("info_end", end)}${c.tunnels_on ? table("info_tunnels", tun) : ""}
      <p class="muted small">${this.T("info_note")}</p>
      <div class="row between log-head"><h3>${this.T("log")}</h3><button class="btn" data-act="copy_log" title="${this.T("copy_log_hint")}">${this.T("copy_log")}</button></div><div class="info-log">${g.log.slice().reverse().map(m => `<div>${this.S(m)}</div>`).join("")}</div></div>`;
  }

  // The text behind the Copy button of the move log: the setup, the moves in English, and the
  // setup and events as JSON, so the owner can paste a game into a chat and tools/replay.mjs
  // rebuilds it exactly.
  gameReport() {
    const g = this.game, tb = this.table, en = x => tr("en", x);
    const cname = c => COLOR_NAMES.en[c] || String(c);
    const setup = { ...tb.setup, players: tb.setup.players.map(p => ({ name: p.name, colors: p.colors.slice(), isAi: !!p.isAi })) };
    const lines = [
      `SuperMensch ${VERSION} · game report · ${new Date().toISOString()}`,
      `Board: ${g.cfg.n_colors} colors · corridor ${setup.corridor || 10} · mode ${g.mode} · level ${setup.level || "beginner"}`,
      "Players:",
      ...g.players.map((p, i) => `  ${i + 1}. ${en(p.name)} · ${p.isAi ? "computer" : "human"} · colors ${p.colors.map(cname).join(", ")} · score ${g.state.scores[i]}`),
      `Online: ${this.online ? `room ${this.online.id}, this device plays seats ${this.online.seats.map(i => i + 1).join(", ")}` : "no (one device)"}`,
      `Language: ${this.lang} · round ${g.turnNo} · turn of player ${g.turn + 1} · pending ${g.pending ? g.pending.kind : "none"} · over ${!!g.over}`,
      `Fingerprint: ${this.online.fp} · events ${tb.events.length}`,
      ...(this.voice && this.voice.log.length ? [`Voice (speaker ${this.voice.speaker ? "on" : "off"}, mic ${this.voice.micState}, ${navigator.userAgent}):`, ...this.voice.log.map(x => "  " + x)] : []),
      "",
      "Moves (oldest first):",
      ...g.log.map((m, i) => `${i + 1}. ${en(m)}`),
      "",
      "Replay data (node tools/replay.mjs <file>):",
      JSON.stringify({ version: VERSION, setup, events: tb.events, edits: [], fp: this.online.fp }),
    ];
    return lines.join("\n");
  }

  async copyLog() {
    const text = this.gameReport();
    let ok = false;
    try { await navigator.clipboard.writeText(text); ok = true; } catch (e) { /* file:// or an old browser: below */ }
    if (!ok) {
      const ta = document.createElement("textarea");
      ta.value = text;
      ta.style.cssText = "position:fixed;top:0;left:0;opacity:0";
      document.body.appendChild(ta);
      ta.select();
      try { ok = document.execCommand("copy"); } catch (e) { ok = false; }
      ta.remove();
    }
    this.showToast(this.T(ok ? "copy_log_done" : "copy_log_failed"));
  }

  // ------------------------------------------------------------ online game (v2)
  // The server throws the dice and checks the moves. This device sends the moves of its own
  // seats and plays every event the server sends, one by one, with the usual animations.
  // Seats played elsewhere (and the computer, which the server plays) count as computer
  // players here, so the panel offers nothing for them.
  // the game is over: ask the server for the next room
  playAgain() {
    const o = this.online;
    if (o.ws && o.ws.readyState === 1) o.ws.send(JSON.stringify({ t: "again" }));
  }

  startOnline(id, seats) {
    this.online = { id, seats, remote: new Set(), queue: [], sent: null, fp: null, ws: null };
    this.startVoice(id, seats);
    $("#setup").hidden = true;
    this.connect();
  }

  // voice chat (js/voice.js): the server says who may talk and which microphones are open
  startVoice(id, seats) {
    const o = this.online;
    this.voice = new Voice({
      post: async (op, body = {}) => {
        const r = await fetch(`${apiBase()}/api/games/${encodeURIComponent(id)}/voice`, {
          method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ op, token: deviceToken(), ...body }) });
        const d = await r.json().catch(() => ({}));
        if (!r.ok) throw new Error(d.error || r.status);
        return d;
      },
      onChange: () => { if (this.game) this.render(); },
      onError: code => this.voiceNote("voice_" + code),
      onMute: on => { if (o.ws && o.ws.readyState === 1) o.ws.send(JSON.stringify({ t: "mute", on })); },
      send: m => { if (o.ws && o.ws.readyState === 1) o.ws.send(JSON.stringify(m)); },
    });
    this.voice.mySeats = seats;
    this.voice.onSpeaking = set => document.querySelectorAll(".rb-players .chip").forEach(c => c.classList.toggle("speaking", set.has(+c.dataset.val)));
    addEventListener("pagehide", () => this.voice && this.voice.stop());
  }

  // a voice message in a card under the mic button (the hint line would hide it at the next move)
  voiceNote(key) {
    this.flashBanner(this.T(key), null, null, document.querySelector(".mic-btn") || document.querySelector(".rb-tools"), 3500);
  }

  // A practice scene of the guide (issue #154): the same game page, but the server only answers each
  // pick (POST /api/practice) and stores nothing. The object in place of the WebSocket keeps the picks.
  startPractice(k) {
    const o = this.online = { id: "practice", seats: [0], remote: new Set(), queue: [], sent: null, fp: null, ws: null };
    this.practice = { scene: k, status: "go", shown: false };
    $("#setup").hidden = true;
    document.body.classList.add("practice");
    let picks = [];
    const ask = async body => {
      try {
        const r = await fetch(`${apiBase()}/api/practice`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
        if (!r.ok) throw new Error(r.status);
        return await r.json();
      } catch { return null; }
    };
    o.ws = { readyState: 1, close() {}, send: async text => {
      const m = JSON.parse(text), pr = this.practice;
      if (m.t !== "hello" && m.t !== "move") return;
      const next = m.t === "move" ? [...picks, m.ev.pick] : [];
      const d = await ask({ scene: pr.scene, picks: next });
      if (pr !== this.practice) return;                        // another scene was opened meanwhile
      if (!d) {                                                // no answer: the same pick may be made again
        o.sent = null;
        if (this.game) { this.resetSelection(this.game.pending); this.render(); }
        this.tutor.practiceError();
        return;
      }
      picks = next;
      pr.status = d.status; pr.key = d.key; pr.scenes = d.scenes;
      if (m.t === "hello") this.onServer({ t: "state", name: "", setup: d.setup, events: d.events, game: d.game });
      else this.onServer({ t: "events", from: d.from, events: d.events, frames: d.frames });
      this.tutor.practiceBar();
    } };
    this.hello();
  }

  // another scene, or the same one again
  practiceScene(k) {
    this.practice = { scene: k, status: "go", shown: false };
    this.hold = null;
    this.onServer({ t: "recolor" });
  }

  connect() {
    const o = this.online;
    o.fresh = true;                          // a new connection: the server knows no voice of this device yet
    const ws = new WebSocket(`${apiBase().replace(/^http/, "ws")}/api/games/${encodeURIComponent(o.id)}/ws`);
    o.ws = ws;
    ws.onopen = () => this.hello();
    ws.onmessage = e => this.onServer(JSON.parse(e.data));
    ws.onclose = e => {
      if (o.ws !== ws) return;
      if (e.code === 4002) {                                     // a wrong passkey (or too many): back to the rooms
        o.ws = null;
        const wait = e.reason === "passkey wait";
        if (!wait) keepPasskey(o.id, "");
        this.showToast(this.T(wait ? "passkey_wait" : "passkey_wrong"), true);
        setTimeout(() => { location.href = location.pathname; }, 3000);
        return;
      }
      if (e.code === 4000 || e.code === 4001) {                  // the admin deleted the room or changed its players
        o.ws = null;
        this.showToast(this.T(e.code === 4000 ? "online_deleted" : "online_changed"), true);
        setTimeout(() => { location.href = location.pathname; }, 3000);
        return;
      }
      this.showToast(this.T("online_lost"), true);
      setTimeout(() => { if (o.ws === ws) this.connect(); }, 2000);
    };
  }

  // which seats this device plays; the token lets this browser take its seats back after a break
  hello() {
    const o = this.online;
    o.ws.send(JSON.stringify({ t: "hello", device: navigator.userAgent.includes("Mobile") ? "phone" : "computer",
      token: deviceToken(), seats: o.seats, debug: !!this.rp, passkey: passkeyOf(o.id) }));
  }

  onServer(m) {
    const o = this.online;
    if (m.t === "state" && m.taken && m.taken.length) {     // a name is in play on another device that has not left
      const ws = o.ws;
      o.ws = null;
      ws.close();
      const names = m.taken.map(i => m.setup.players[i].name).join(", ");
      this.showToast(this.T("online_taken", { p: names }), true);
      setTimeout(() => { location.href = location.pathname; }, 4000);
      return;
    }
    if (m.t === "again") {                  // the next game of this room: go there with the same seats
      keepPasskey(m.id, passkeyOf(o.id));     // it keeps the room's passkey
      location.href = `${location.pathname}?game=${encodeURIComponent(m.id)}&seats=${o.seats.join(",")}`;
      return;
    }
    if (m.t === "recolor") {                // colors picked before the first move, or the admin went back: start again
      this.rp = null;
      this.table = null;
      o.queue = [];
      o.sent = null;
      this.hello();
      return;
    }
    if (m.t === "state" && this.voice) {
      if (o.fresh) { this.voice.reset(); o.fresh = false; }
      this.voice.setAllowed(m.voice && m.voice.on, m.voice && m.voice.can, m.voice && m.voice.mode);
      this.voice.setVoices(m.voices, m.mine || o.seats);
    }
    if (m.t === "voices" && this.voice) { this.voice.setVoices(m.list); return; }
    if (m.t === "rtc") { if (this.voice) this.voice.onRtc(m); return; }
    if (m.t === "voiceok" && this.voice) {
      const had = this.voice.mic;
      this.voice.setAllowed(m.on, m.can, m.mode);
      if (had && !m.can) this.voiceNote("voice_off");
      return;
    }
    if (m.t === "state") {
      o.debugBy = m.debug || [];
      o.fp = m.fp;
      if (!this.table) { this.openOnline(m); return; }
      const have = this.liveTable().events.length + o.queue.length;
      if (m.events.length === have) return;
      // missed some events (a lost connection): the game as it is now, without the moves in between
      o.queue = [];
      o.sent = null;
      if (this.rp) { this.rp.live.table = this.onlineTable(m); return; }
      this.showTable(this.onlineTable(m));
    } else if (m.t === "events") {
      if (!this.table) return;                 // the new state is on its way
      const have = this.liveTable().events.length + o.queue.length;
      if (m.from !== have || !m.frames || m.frames.length !== m.events.length) { this.hello(); return; }   // missed some: ask again
      o.queue.push(...m.events.map((ev, k) => ({ ev, frame: m.frames[k] })));
      o.fp = m.fp;
      if (this.rp) this.render();             // the replay bar counts the new events too
    } else if (m.t === "history") {
      this.replayAnswer(m);
    } else if (m.t === "presence") {
      o.pres = m;
      if (this.game) this.render();
    } else if (m.t === "debug") {
      o.debugBy = m.by || [];
      this.render();
    } else if (m.t === "refused") {
      o.sent = null;
      this.showToast(m.reason === "debug" ? this.T("replay_locked_short") : m.reason === "paused" ? this.T("pres_paused") : esc(m.reason), true);
      if (m.reason === "stale") this.hello();
      if (m.reason === "admin only" && this.rp) { this.exitReplay(); return; }   // a wrong admin key
      this.render();
    }
  }

  // The game from the server (no rules on this page): seats played elsewhere count as computer
  // players here, so the panel offers nothing for them.
  onlineTable(m, view = m.game, events = m.events) {
    const o = this.online, t = new RemoteTable(m.setup || this.table.setup, events, view);
    t.game.players = t.game.players.map((p, i) => ({ ...p, isAi: p.isAi || !o.seats.includes(i) }));
    return t;
  }

  // the first state, without animations
  openOnline(m) {
    const o = this.online;
    o.name = m.name;
    m.setup.players.forEach((p, i) => { if (!p.isAi && !o.seats.includes(i)) o.remote.add(i); });
    this.table = this.onlineTable(m);
    this.game = this.table.game;
    this.sel = null;
    this.doneNests = new Set();
    this.fireworksDone = this.game.over;
    this.diceRef = null;
    this.seenLast = this.game.lastDice;      // the last throw is history: not thrown again, crossed out, on load
    this.prevTurn = undefined;
    $("#setup").hidden = true;
    this.board.setGame(this.game, p => shape(tr(this.lang, this.game.players[p].name)), m.animals || []);
    const me = this.game.players[o.seats[0]];
    if (me) this.board.fitView(me.colors);
    this.nextAi = performance.now() + this.delay;
    this.tutor.newGame();
    this.render();
    if (o.seats.length) this.tutor.maybeIntro();       // the short intro, the first time on this device
  }

  // a move of this device: send it, and show it when the server sends it back to everybody
  sendMove(opt, entries) {
    const o = this.online, g = this.game;
    if (this.rp || this.paused() || (o.debugBy && o.debugBy.length) || o.sent || o.queue.length || !g.pending || !o.seats.includes(g.pending.player)) return;
    let ev;
    try { ev = this.table.eventFor(opt); } catch { return; }
    o.sent = { seq: this.table.events.length, pick: ev.pick, entries };
    o.ws.send(JSON.stringify({ t: "move", seq: o.sent.seq, ev }));
  }

  // play the next event from the server once the board is free; others' moves keep the usual pace
  nextEvent() {
    const o = this.online, g = this.game;
    if (!g || this.rp || !o.queue.length || this.busy()) return;
    const item = o.queue[0], ev = item.ev, dec = g.pending;
    if (ev.place) { location.reload(); return; }     // the admin has put the pieces somewhere else: load the game again
    const mine = dec && o.seats.includes(dec.player);
    if (!ev.dice && !mine && performance.now() < this.nextAi) return;
    if (ev.dice && performance.now() < (this.moveEnd || 0)) return;    // let the last move land before the next throw
    o.queue.shift();
    let { opt, entries } = frameParts(item.frame);
    if (ev.dice) opt = { label: null, payload: ["dice", ev.dice] };
    else if (o.sent && o.sent.seq === this.table.events.length && o.sent.pick === ev.pick) {
      if (o.sent.entries) entries = o.sent.entries;               // shown already while clicking
      opt = dec.options[ev.pick] || opt;
    }
    if (!ev.dice) o.sent = null;
    try { this.choose(opt, entries, item); }
    catch (e) { console.error(e); location.reload(); }           // out of step with the server: start again
  }

  // ------------------------------------------------------------ replay (online debug mode)
  // Five quick taps on the turn pill switch it on and off (owner, 2026-11-03; the admin only since
  // 2026-11-06). The server sends the game at any point and the frames of the moves after it (this
  // page has no rules), and the arrows over the dock step one whole turn back (at once) or forward
  // (played as in the game). The server locks the other devices meanwhile and tells them who is
  // debugging. Off: the live game.
  liveTable() { return this.rp ? this.rp.live.table : this.table; }
  replayEvents() { return this.rp.live.table.events.concat(this.online.queue.map(x => x.ev)); }

  // where each turn starts in the events: [{ at, player }] (from the server)
  replayTurns() { return this.rp.turns || [{ at: 0, player: this.game.turn }]; }

  // ask the server for the game after n events (goto) or the frames of the events n..m
  replayAsk(n, m, goto) {
    const ws = this.online.ws;
    if (!ws || ws.readyState !== 1) { this.showToast(this.T("online_lost"), true); return; }
    this.rp.wait = { n, m, goto };
    ws.send(JSON.stringify({ t: "history", n, m }));
  }

  replayAnswer(m) {
    const rp = this.rp, w = rp && rp.wait;
    if (!w || w.n !== m.at) return;
    rp.wait = null;
    rp.turns = m.turns;
    const all = this.replayEvents();
    if (w.goto || m.frames.length < w.m - w.n) {        // a jump (or the admin placed pieces in between)
      const at = w.goto ? m.at : w.m;
      if (!w.goto) { this.replayGoto(at); return; }
      this.showTable(this.onlineTable({}, m.view, all.slice(0, at)));
      rp.at = rp.target = at;
      rp.frames = [];
      return;
    }
    rp.frames.push(...m.frames.map((frame, k) => ({ ev: all[m.at + k], frame })));
    this.render();
  }

  // Replay mode is the admin's: it needs the admin key this browser keeps from the admin page,
  // and the server checks it (anyone else could rewind the game and throw the dice again)
  tapStatus() {
    if (!this.online || !this.table || !adminKey()) return;
    const now = performance.now();
    this.statusTaps = (this.statusTaps || []).filter(x => now - x < 2500);
    this.statusTaps.push(now);
    if (this.statusTaps.length < 5) return;
    this.statusTaps = [];
    if (this.rp) this.exitReplay(); else this.enterReplay();
  }

  sendDebug(on) {
    const ws = this.online.ws;
    if (ws && ws.readyState === 1) ws.send(JSON.stringify({ t: "debug", on, key: adminKey() }));
  }

  enterReplay() {
    const n = this.table.events.length + this.online.queue.length;
    this.rp = { live: { table: this.table, game: this.game }, at: n, target: n, frames: [], turns: null, wait: null };
    this.sendDebug(true);
    this.replayGoto(n);
    this.flash(this.T("replay_on"));
  }

  exitReplay() {
    const live = this.rp.live;
    this.rp = null;
    this.sendDebug(false);
    this.showTable(live.table);
    this.nextAi = performance.now() + this.delay;
    this.flash(this.T("replay_off"));
  }

  // show a table on the board (the camera stays) and start the dice afresh
  showTable(table) {
    this.table = table;
    this.game = table.game;
    this.board.game = table.game;
    this.sel = null;
    this.hold = null;
    this.diceRef = null;
    this.seenLast = this.game.lastDice;      // nor after a jump in replay mode (beside the next player, crossed out)
    this.keptFrom = null;
    this.usedFrom = null;
    this.prevTurn = undefined;
    this.board.clearDice();
    this.render();
  }

  // the game after the first n events, at once
  replayGoto(n) {
    const rp = this.rp;
    n = Math.max(0, Math.min(this.replayEvents().length, n));
    rp.frames = [];
    this.replayAsk(n, n, true);
  }

  // back: to the start of the turn before (at once); forward: play up to the start of the next turn
  replayStep(d) {
    const rp = this.rp, turns = this.replayTurns();
    if (rp.wait) return;
    if (d < 0) {
      const prev = turns.filter(x => x.at < rp.target).pop();
      if (prev) this.replayGoto(prev.at);
      return;
    }
    const next = turns.find(x => x.at > rp.target);
    if (!next) return;
    const from = rp.at + rp.frames.length;
    rp.target = next.at;
    this.replayAsk(from, next.at, false);
    this.render();
  }

  // Continue (owner, 2026-11-05): the game goes on from the position shown; the moves after it
  // are deleted on the server, so a first tap only asks, a second within 4 s does it. Every
  // device loads the game again ({t:"recolor"}), this one back in the live game.
  replayContinue() {
    const rp = this.rp, now = performance.now();
    if (rp.at < rp.target) return;                    // still playing a step forward
    if (rp.at >= this.replayEvents().length) { this.exitReplay(); return; }
    if (!rp.sure || now - rp.sure > 4000) {
      rp.sure = now;
      this.flash(this.T("replay_go_sure"));
      this.render();
      setTimeout(() => { if (this.rp === rp && rp.sure === now) { rp.sure = 0; this.render(); } }, 4000);
      return;
    }
    rp.sure = 0;
    const ws = this.online.ws;
    if (!ws || ws.readyState !== 1) { this.showToast(this.T("online_lost"), true); return; }
    ws.send(JSON.stringify({ t: "rewind", at: rp.at }));
    this.flash(this.T("replay_go_done"));
  }

  // The bar keeps one width while stepping (owner, 2026-11-05): the widest of the turn line and
  // each player's line with four dice (two throws of two), measured once (again when the language changes).
  fitReplayBar(el) {
    const rp = this.rp, bar = el.querySelector(".rb-replay");
    if (!rp || !bar) return;
    if (!rp.w || rp.wLang !== this.lang) {
      const die = dieHtml(6, "", ""), n = num(this.lang, 888);
      const probe = document.createElement("div");
      probe.className = "rp-at";
      probe.style.cssText = "position:absolute;visibility:hidden;width:max-content;min-width:0;max-width:none;";
      probe.innerHTML = `<div><b>${this.T("replay_turn", { n, m: n })}</b></div>` + this.game.players.map(pl =>
        `<div class="rp-last">${pl.colors.map(c => `<span class="dot" style="background:${COLORS[c]}"></span>`).join("")}` +
        `<span>${this.S(pl.name)}</span><span class="rp-dice">${die + die}</span><span class="rp-dice">${die + die}</span></div>`).join("");
      bar.appendChild(probe);
      rp.w = Math.ceil(Math.max(...[...probe.children].map(c => c.getBoundingClientRect().width))) + 4;
      rp.wLang = this.lang;
      probe.remove();
    }
    bar.querySelector(".rp-at").style.width = `${rp.w}px`;
  }

  // forward steps are played one event at a time, at the pace of the game (from tick)
  replayTick() {
    const rp = this.rp;
    if (!rp.frames.length || this.busy()) return;
    const item = rp.frames[0], ev = item.ev, now = performance.now();
    if (ev.dice ? now < (this.moveEnd || 0) : now < this.nextAi) return;
    rp.frames.shift();
    let { opt, entries } = frameParts(item.frame);
    if (ev.dice) opt = { label: null, payload: ["dice", ev.dice] };
    rp.at++;
    try { this.choose(opt, entries, item); }
    catch (e) { console.error(e); const tg = rp.target; this.replayGoto(rp.at); rp.target = tg; }
    if (!rp.frames.length) this.render();
  }

  // the arrows over the dock; between them the turn's number, its player and its dice
  replayBarHtml() {
    if (!this.rp) return "";
    const rp = this.rp, turns = this.replayTurns(), all = this.replayEvents();
    const k = turns.filter(x => x.at <= rp.target).length - 1, prev = turns[k - 1];
    let last = "";
    if (prev) {
      const pl = this.game.players[prev.player], dice = all.slice(prev.at, rp.target).filter(ev => ev.dice);
      // the bar's width fits four dice of 20 px: more dice (another throw) are drawn smaller, on one line
      const n = dice.reduce((s, ev) => s + ev.dice.length, 0), ds = n > 4 ? Math.max(10, Math.floor((90 - 4 * (dice.length - 1)) / n) - 3) : 20;
      last = `<span class="rp-who" style="--ds:${ds}px">` + pl.colors.map(c => `<span class="dot" style="background:${COLORS[c]}"></span>`).join("") +
        `<span class="rp-name">${this.S(pl.name)}</span></span>` + dice.map(ev => `<span class="rp-dice" style="--ds:${ds}px">${ev.dice.map(v => dieHtml(v, "", "")).join("")}</span>`).join("");
    }
    return `<div class="rb-replay" dir="ltr">` +
      `<button class="btn rb-btn" data-act="rp_back" ${rp.target > 0 ? "" : "disabled"} title="${this.T("replay_back")}">◀</button>` +
      `<div class="rp-at"><b>${this.T("replay_turn", { n: num(this.lang, k), m: num(this.lang, turns.length - 1) })}</b><div class="rp-last">${last}</div></div>` +
      `<button class="btn rb-btn" data-act="rp_fwd" ${rp.target < all.length ? "" : "disabled"} title="${this.T("replay_fwd")}">▶</button>` +
      `<button class="btn rb-btn rp-go${rp.sure ? " sure" : ""}" data-act="rp_go" ${rp.at < rp.target ? "disabled" : ""} title="${this.T("replay_go")}" aria-label="${this.T("replay_go")}">` +
      `<svg viewBox="0 0 24 24" width="30" height="30" aria-hidden="true"><path d="M7 4.5v15l12.5-7.5z" fill="currentColor" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"/></svg></button></div>`;
  }

  tick() {
    const g = this.game;
    if (this.rolling && !this.board.diceRolling()) {   // the dice have settled
      this.rolling = false;
      this.settledAt = performance.now();
      if (this.hold && this.hold.until > this.settledAt + 1000) {   // burnt dice stay crossed out for 1 s
        this.hold.until = this.settledAt + 1000;
        setTimeout(() => this.render(), 1020);
      }
      if (g) this.render();
    }
    if (this.online) { if (this.rp) this.replayTick(); else this.nextEvent(); }
    this.tutor.tick();                      // the guide: in a game, and on the first page (#153)
  }
}

// ------------------------------------------------------------ event wiring
function wire(app) {
  // taps on the turn pill (replay mode); on pointerdown, as the pill may be drawn again before the click
  document.addEventListener("pointerdown", e => {
    if (app.voice) app.voice.wake();                // sound may play only after a tap
    if (e.target.closest(".rb-status")) app.tapStatus();
  });
  document.addEventListener("click", e => {
    if (e.target.id === "info") { app.showInfo(false); return; }      // click beside the card closes it
    if (e.target.closest("#stats")) {                                   // the room stats: Close, or beside the card
      if (e.target.id === "stats" || e.target.closest("[data-act=stats_close]")) $("#stats").hidden = true;
      return;
    }
    if (e.target.closest("#confirm")) {
      const a = e.target.closest("[data-act]")?.dataset.act;
      if (a === "leave_yes") { app.askLeave(false); app.showSetup(); }
      else if (a === "leave_no" || e.target.id === "confirm") app.askLeave(false);
      return;
    }
    if (app.hudOpen && !e.target.closest(".hudpop, .hud-btn")) { app.hudOpen = false; app.render(); }
    const b = e.target.closest("[data-act],[data-opt],[data-pay]");
    if (!b) return;
    if (b.closest("#setup")) {
      if (b.dataset.act && b.dataset.act !== "lang") app.setupAction(b.dataset.act, b.dataset.val);
      return;
    }
    const g = app.game;
    if (!g) return;
    if (b.dataset.act === "mic") { if (app.voice) app.voice.toggleMic(); return; }
    if (b.dataset.act === "speaker") { if (app.voice) app.voice.toggleSpeaker(); return; }
    if (b.dataset.act === "vquiet") { if (app.voice) app.voice.toggleQuiet(+b.dataset.val); return; }
    if (app.scoresMode && !["scores", "info", "info_close", "menu", "sound", "hud", "help"].includes(b.dataset.act)) return;
    if (app.rp && (b.dataset.pay !== undefined || b.dataset.opt !== undefined)) return;
    if (b.dataset.pay !== undefined) {
      app.choose(g.pending.options.find(o => String(o.payload) === b.dataset.pay));
      return;
    }
    if (b.dataset.opt !== undefined) {
      const o = app.shownOpts[+b.dataset.opt];
      if (o && o.cand) app.pickCandidate(o.cand);
      else if (o) app.choose(o);
      return;
    }
    const act = b.dataset.act;
    if (act === "rp_back" || act === "rp_fwd") { if (app.rp) app.replayStep(act === "rp_back" ? -1 : 1); return; }
    if (act === "rp_go") { if (app.rp) app.replayContinue(); return; }
    if (act === "undo") { app.resetSelection(g.pending); app.render(); }
    else if (act === "list") { app.sel.list = true; app.render(); }
    else if (act === "tunnels") app.openTunnels(+b.dataset.val);
    else if (act === "clicks") { app.resetSelection(g.pending); app.render(); }
    else if (act === "menu") { app.hudOpen = false; app.askLeave(true); }
    else if (act === "again") app.playAgain();
    else if (act === "pres_yes" || act === "pres_no") { const q = app.online.pres && app.online.pres.ask; if (q) app.presSend({ t: "vote", yes: act === "pres_yes", seats: q.seats }); }
    else if (act === "pres_goon") app.presSend({ t: "goon" });
    else if (act === "hud") { app.hudOpen = !app.hudOpen; app.render(); }
    else if (act === "help") app.tutor.toggleHelp();
    else if (act === "sound") { app.sound = !app.sound; sound.setOn(app.sound); app.persist(); app.render(); }
    else if (act === "info") app.showInfo(true);
    else if (act === "chip") {
      const p = g.players[+b.dataset.val];
      document.querySelectorAll(".card-fx.near").forEach(e => e.remove());
      app.flashBanner(app.S(p.name), null, p.colors, b, 1500);
    }
    else if (act === "scores") app.toggleScores();
    else if (act === "info_close") app.showInfo(false);
    else if (act === "copy_log") app.copyLog();
  });
  document.addEventListener("input", e => {
    if (e.target.id === "pk") { e.target.value = e.target.value.replace(/[۰-۹]/g, d => String(d.charCodeAt(0) - 0x6F0)).replace(/\D/g, "").slice(0, 6); app.pick.passkey = e.target.value; }
    else if (e.target.id === "rsearch") {
      // Only the player typing changes the search. A browser password manager sees the passkey box
      // of an opened room and fills its saved user name into this box (it is the text field before
      // it); that emptied the list on desktop Chrome. Such a fill comes while the box has no focus.
      if (document.activeElement !== e.target) { e.target.value = app.search || ""; return; }
      app.search = e.target.value; app.renderRoomList();
    }
    else if (e.target.dataset.mk) app.makeInput(e.target);
  });
  document.addEventListener("change", e => {
    const act = e.target.dataset.act;
    if (e.target.tagName === "SELECT" && e.target.dataset.mk) { app.makeChange(e.target); return; }
    if (act === "lang") app.setLang(e.target.value);
    else if (act === "speed" && Look.ANIM_SPEEDS[e.target.value]) {
      app.speed = e.target.value;
      app.delay = Look.ANIM_PAUSE * Look.ANIM_SPEEDS[app.speed];
      app.persist();
    }
  });
  const hover = e => {
    const b = e.target.closest("[data-opt]");
    if (!app.game || !app.shownOpts) return;
    if (!b) { if (e.type === "mouseout") app.board.preview(null); return; }
    const o = app.shownOpts[+b.dataset.opt];
    if (!o || o.cand) return;
    const pl = o.payload;
    if (e.type === "mouseout") app.board.preview(null);
    else app.board.preview(pl && pl.steps ? pl : null, Array.isArray(pl) && pl[0] === "tunnel" ? pl : null);
  };
  document.addEventListener("mouseover", hover);
  document.addEventListener("mouseout", hover);
}

async function main() {
  try { await Promise.all([document.fonts.load("400 16px Vazirmatn"), document.fonts.load("700 16px Vazirmatn")]); }
  catch { /* fall back to the system font */ }
  try {
    const kept = JSON.parse(localStorage.getItem("supermensch-colors") || "null");
    if (Array.isArray(kept)) setColors(kept); else if (kept) { setColors(kept.colors, kept.board, kept.rings); setHunterWeapon(kept.hunter); setHeadAngle(kept.headAngle); setPointsLook(kept.points, kept.headring, kept.rankrings); }
  } catch { /* none kept */ }
  const app = new App();
  window.superMensch = app;            // handy for testing from the console
  wire(app);
  app.setLang(app.lang);
  const q = new URLSearchParams(location.search);       // an online game: play?game=K7QX-42&seats=0,2
  if (q.get("practice")) { app.startPractice(Math.max(0, (+q.get("practice") || 1) - 1)); return; }   // ?practice=3: a scene of the guide
  app.loadRooms();
  if (q.get("game")) app.startOnline(q.get("game").toUpperCase(), (q.get("seats") || "").split(",").filter(x => x !== "").map(Number));
}
main();

// The admin's piece and board colors (server-wide settings). The last ones known apply at once (above);
// new ones show on the first page now, and on the board from the next game.
async function loadColors(app) {
  try {
    const r = await fetch(`${apiBase()}/api/settings`, { cache: "no-store" });
    if (!r.ok) return;
    const { colors, board, rings, hunter, points, headring, rankrings, headAngle } = await r.json();
    const text = JSON.stringify({ colors: colors || null, board: board || null, rings: rings || null, hunter: hunter || null, points: points || null,
      headring: headring || null, rankrings: rankrings || null, headAngle: headAngle ?? null });
    let old = null;
    try { old = localStorage.getItem("supermensch-colors"); localStorage.setItem("supermensch-colors", text); } catch { /* private mode */ }
    if (text === old) return;
    setColors(colors, board, rings);
    setHunterWeapon(hunter);
    setHeadAngle(headAngle);
    setPointsLook(points, headring, rankrings);
    if (!app.game) app.render();
  } catch { /* no server: the colors kept or the defaults */ }
}

// where the online server is: this page's own host when the server serves it (the built page has no
// import map), else Look.SERVER_URL (the development page)
function apiBase() {
  const built = !document.querySelector('script[type="importmap"]');
  const own = location.protocol.startsWith("http") && built;
  return own ? location.origin : Look.SERVER_URL;
}

// the admin key, kept by the admin page (/admin, same origin) in this browser; null for everyone else
function adminKey() {
  try { return localStorage.getItem("adminKey") || null; } catch { return null; }
}

// the passkeys this browser has typed, per room (owner, 2026-11-07): typed once, kept
function passkeyOf(id) {
  try { return (JSON.parse(localStorage.getItem("supermensch-keys") || "{}"))[id] || ""; } catch { return ""; }
}
function keepPasskey(id, key) {
  try {
    const all = JSON.parse(localStorage.getItem("supermensch-keys") || "{}");
    if (key) all[id] = key; else delete all[id];
    localStorage.setItem("supermensch-keys", JSON.stringify(all));
  } catch { /* private mode: typed again next time */ }
}

// the names this browser played last, per room (owner, 2026-12-26): picked once, kept
function seatsOf(id) {
  try { const v = (JSON.parse(localStorage.getItem("supermensch-seats") || "{}"))[id]; return Array.isArray(v) ? v.filter(Number.isInteger) : []; }
  catch { return []; }
}
function keepSeats(id, seats) {
  try {
    const all = JSON.parse(localStorage.getItem("supermensch-seats") || "{}");
    if (seats.length) all[id] = [...seats]; else delete all[id];
    localStorage.setItem("supermensch-seats", JSON.stringify(all));
  } catch { /* private mode: picked again next time */ }
}

// a random id for this browser, kept between visits (online seats come back to it)
function deviceToken() {
  try {
    let k = localStorage.getItem("supermensch-device");
    if (!k) { k = Math.random().toString(36).slice(2) + Date.now().toString(36); localStorage.setItem("supermensch-device", k); }
    return k;
  } catch { return null; }
}
