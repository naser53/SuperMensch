// Who is in a room, and what happens when somebody is not (owner, 2026-12-29; issues 177, 178).
// GameRoom (server/worker.js) feeds it the devices; no sockets and no timers here.
//
// A game that has not begun waits until every person's seat is held (Room.held). In a running game a
// person who presses Exit is gone at once; one whose connection broke (a locked phone) only after
// `grace` ms. Then everyone present is asked whether to go on: when all say yes the computer plays
// for the seat until its player comes back; with one no the game waits for them, and anyone present
// may ask again ("go on without").

export const AWAY_MS = 60e3;

export class Presence {
  constructor(grace = AWAY_MS) {
    this.grace = grace;
    this.reset();
  }

  reset() {
    this.gone = new Map();      // absent seat -> when it counts as gone
    this.ask = null;            // the open question: { seats, yes: Set of voters }
    this.hold = [];             // seats the game waits for, after a no
  }

  get paused() { return !!this.ask || this.hold.length > 0; }

  // these seats' player pressed Exit
  exit(seats) { for (const s of seats) this.gone.set(s, 0); }

  // an answer; seats: what the device was asked about, so a late answer to another question does nothing
  vote(voter, yes, seats) {
    if (!this.ask || String(seats) !== String(this.ask.seats)) return;
    if (yes) { this.ask.yes.add(voter); return; }
    this.hold = [...new Set([...this.hold, ...this.ask.seats])].sort((a, b) => a - b);
    this.ask = null;
  }

  // "go on without": the question again for everyone the game waits for
  goOn(voter) {
    if (this.ask || !this.hold.length) return;
    this.ask = { seats: this.hold, yes: new Set([voter]) };
    this.hold = [];
  }

  // The state now. absent: people's seats nobody holds and the computer does not play; voters: the
  // devices with a seat; live: the game is going on. Returns { take, wake }: the seats the computer
  // takes over now, and in how many ms to look again (null: not needed).
  update({ absent, voters, live }, now = Date.now()) {
    if (!live || !voters.length) { this.reset(); return { take: [], wake: null }; }
    for (const s of [...this.gone.keys()]) if (!absent.includes(s)) this.gone.delete(s);
    for (const s of absent) if (!this.gone.has(s)) this.gone.set(s, now + this.grace);
    this.hold = this.hold.filter(s => absent.includes(s));
    if (this.ask) {
      this.ask.seats = this.ask.seats.filter(s => absent.includes(s));
      if (!this.ask.seats.length) this.ask = null;
    }
    const asked = this.ask ? this.ask.seats : [];
    const fresh = absent.filter(s => this.gone.get(s) <= now && !this.hold.includes(s) && !asked.includes(s));
    if (fresh.length) this.ask = { seats: [...asked, ...fresh].sort((a, b) => a - b), yes: new Set() };   // one more left: a new question
    let take = [];
    if (this.ask) {
      this.ask.yes = new Set([...this.ask.yes].filter(v => voters.includes(v)));
      if (voters.every(v => this.ask.yes.has(v))) { take = this.ask.seats; this.ask = null; }
    }
    const next = absent.map(s => this.gone.get(s)).filter(t => t > now);
    return { take, wake: next.length ? Math.min(...next) - now : null };
  }
}
