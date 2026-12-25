// The practice scenes of the guide (server/practice.js, issue #154): each can be solved and failed.
import test from "node:test";
import assert from "node:assert/strict";
import { SCENES, practice } from "../server/practice.js";
import { LESSONS } from "../js/tutor.js";
import { TUTOR } from "../js/tutor-strings.js";

// how many options the player has after these picks, and the status
function look(k, picks) {
  const r = practice(k, picks);
  const view = r.frames ? r.frames[r.frames.length - 1].view : r.game;
  const p = view.pending;
  return { status: r.status, n: r.status === "go" && p && p.player === 0 && p.options ? p.options.length : 0 };
}

// every way to play a scene
function outcomes(k) {
  const seen = { done: 0, fail: 0, stuck: 0 }, todo = [[]];
  let runs = 0;
  while (todo.length && runs++ < 1500) {
    const picks = todo.pop(), { status, n } = look(k, picks);
    if (status !== "go") { seen[status]++; continue; }
    if (!n) { seen.stuck++; continue; }
    if (picks.length < 8) for (let i = 0; i < n; i++) todo.push([...picks, i]);
  }
  return seen;
}

for (const [k, s] of SCENES.entries())
  test(`practice scene ${k + 1} (${s.key}) starts open, can be solved and never hangs`, () => {
    assert.equal(look(k, []).status, "go");
    const o = outcomes(k);
    assert.ok(o.done > 0, JSON.stringify(o));
    assert.equal(o.stuck, 0, JSON.stringify(o));
  });

test("practice refuses what is no scene or no move", () => {
  assert.throws(() => practice(99), /no such scene/);
  assert.throws(() => practice("0"), /no such scene/);
  assert.throws(() => practice(0, [999]), /no such option/);
  assert.throws(() => practice(0, "x"), /bad picks/);
});

test("every lesson, card and scene has its texts in all three languages", () => {
  for (const lang of ["fa", "en", "de"]) {
    const t = TUTOR[lang];
    assert.deepEqual(Object.keys(t).filter(k => !(k in TUTOR.en)), []);
    assert.deepEqual(Object.keys(TUTOR.en).filter(k => !(k in t)), []);
    for (const l of LESSONS) for (const k of ["l_" + l.key, "b_" + l.key, ...(l.card ? ["c_" + l.card] : [])]) assert.ok(t[k], `${lang} ${k}`);
    for (const s of SCENES) assert.ok(t["p_" + s.key] && t["q_" + s.key], `${lang} ${s.key}`);
  }
});
