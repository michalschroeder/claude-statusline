'use strict';
// Property-style sweeps over the context-bar contract. Hand-written, no deps.
// Catches off-by-one between filled-cell logic and panic-trigger logic, and
// guarantees the displayed "N%" label always equals raw used_percentage.

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { baseInput, runRaw, stripAnsi } = require('./helpers.js');

const PANIC_CODE = '\x1b[5;31m';

function inpPct(p) {
  const i = baseInput();
  i.context_window = { used_percentage: p };
  return i;
}
function inpTok(usedPct, tokens) {
  const i = baseInput();
  i.context_window = { used_percentage: usedPct, total_input_tokens: tokens };
  return i;
}
function labelPct(plain) {
  const m = plain.match(/(\d+)%/);
  return m ? Number(m[1]) : null;
}
const isPanic = (raw) => raw.includes(PANIC_CODE);

// ─── Bar-vs-panic invariant ──────────────────────────────────────────────────
// The contract: panic iff displayPct >= 80, and total_input_tokens never changes
// the bar (used_percentage already carries the auto-compact/model denominator).

test('invariant: tokens do not affect fill or panic (sweep pct × token counts)', async () => {
  for (let p = 0; p <= 100; p += 10) {
    const ref = await runRaw(inpPct(p));
    for (const tok of [50_000, 200_000, 400_000, 900_000]) {
      const raw = await runRaw(inpTok(p, tok));
      assert.equal(isPanic(raw), p >= 80, `${p}% @ ${tok} tokens`);
      const bar = (s) => stripAnsi(s).match(/[█░]{10}/)[0];
      assert.equal(bar(raw), bar(ref), `${p}% @ ${tok} tokens: bar differs from percent-only`);
    }
  }
});

test('invariant: percent — panic iff displayPct >= 80 (sweep 0..100)', async () => {
  for (let p = 0; p <= 100; p++) {
    const raw = await runRaw(inpPct(p));
    const expected = p >= 80;
    assert.equal(isPanic(raw), expected,
      `pct @ ${p}%: expected panic=${expected}, got panic=${isPanic(raw)}`);
  }
});

// ─── Dense usedPct sweep — label MUST equal raw used_percentage ──────────────

test('label sweep: label === used_percentage for 0..100', async () => {
  for (let p = 0; p <= 100; p++) {
    const plain = stripAnsi(await runRaw(inpPct(p)));
    assert.equal(labelPct(plain), p, `pct @ ${p}% → got "${labelPct(plain)}%" in: ${plain}`);
  }
});
