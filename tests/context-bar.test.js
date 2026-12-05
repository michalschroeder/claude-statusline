'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { baseInput, runRaw, stripAnsi } = require('./helpers.js');

const RAMP = [34, 70, 106, 142, 178, 214, 208, 202, 196, 160];
const EMPTY_COLOR = 240;
const EMPTY_CODE = `\x1b[38;5;${EMPTY_COLOR}m`;
const cellCode = (i) => `\x1b[38;5;${RAMP[i]}m`;
const PANIC_CODE = '\x1b[5;31m';
const SKULL = '󰚌';

function inpPct(used) {
  const i = baseInput();
  i.context_window = { used_percentage: used };
  return i;
}
// Payload with tokens + a percentage whose denominator is the auto-compact window
// (CC ≥ v2.1.336): `window` = 400k default on 1M models, or CLAUDE_CODE_AUTO_COMPACT_WINDOW.
// `modelSize` = the model's full context_window_size.
function inpWin(tokens, window, modelSize = 1_000_000) {
  const i = baseInput();
  i.context_window = {
    used_percentage: (tokens / window) * 100,
    total_input_tokens: tokens,
    context_window_size: modelSize,
  };
  return i;
}

test('null context — no bar emitted', async () => {
  assert.ok(!stripAnsi(await runRaw(baseInput())).includes('█'));
});

// ─── Percent-driven fill — panic at ≥80% ───────────────────────────────────

test('pct: 0% used → no filled cells, dim grey only', async () => {
  const raw = await runRaw(inpPct(0));
  assert.ok(raw.includes(EMPTY_CODE));
  for (let i = 0; i < 10; i++) assert.ok(!raw.includes(cellCode(i)));
  assert.ok(stripAnsi(raw).includes('0%'));
});

test('pct: 50% used → 5 cells, last cell color ramp[4]', async () => {
  const raw = await runRaw(inpPct(50));
  assert.ok(raw.includes(cellCode(4)));
  assert.ok(!raw.includes(cellCode(5)));
  assert.ok(!raw.includes(PANIC_CODE));
  assert.ok(stripAnsi(raw).includes('50%'));
});

test('pct: 79% used → 7 cells, no panic yet', async () => {
  const raw = await runRaw(inpPct(79));
  assert.ok(raw.includes(cellCode(6)));
  assert.ok(!raw.includes(cellCode(7)));
  assert.ok(!raw.includes(PANIC_CODE));
});

test('pct: 80% used → panic blink + skull (early-warning contract)', async () => {
  const raw = await runRaw(inpPct(80));
  assert.ok(raw.includes(PANIC_CODE));
  assert.ok(stripAnsi(raw).includes(SKULL));
});

test('pct: 100% used → panic blink + skull', async () => {
  const raw = await runRaw(inpPct(100));
  assert.ok(raw.includes(PANIC_CODE));
  assert.ok(stripAnsi(raw).includes(SKULL));
});

test('pct: remaining_percentage=20 (80% used) → panic', async () => {
  const i = baseInput();
  i.context_window = { remaining_percentage: 20 };
  const raw = await runRaw(i);
  assert.ok(raw.includes(PANIC_CODE));
  assert.ok(stripAnsi(raw).includes(SKULL));
});

// ─── Auto-compact window (CC ≥ v2.1.336) — bar = runway to compaction ───────
// used_percentage is % of the auto-compact window, not the model window. The bar
// must follow it verbatim — no token-based tier guessing (which read 400k as a
// 200k model and fired the skull at 160k).

test('400k window: 200k tokens (50%) → 5 cells, no panic (regression: was skull)', async () => {
  const raw = await runRaw(inpWin(200_000, 400_000));
  assert.ok(raw.includes(cellCode(4)));
  assert.ok(!raw.includes(cellCode(5)));
  assert.ok(!raw.includes(PANIC_CODE));
  assert.ok(stripAnsi(raw).includes('50%'));
});

test('400k window: 170k tokens (43%) → 4 cells, no panic', async () => {
  const raw = await runRaw(inpWin(170_000, 400_000));
  assert.ok(raw.includes(cellCode(3)));
  assert.ok(!raw.includes(cellCode(4)));
  assert.ok(!raw.includes(PANIC_CODE));
});

test('400k window: 320k tokens (80%) → panic, honest 8-cell bar', async () => {
  const raw = await runRaw(inpWin(320_000, 400_000));
  assert.ok(raw.includes(PANIC_CODE));
  assert.ok(stripAnsi(raw).includes(SKULL));
  assert.equal(stripAnsi(raw).match(/█/g).length, 8);
});

test('500k window: 350k tokens (70%) → 7 cells, no panic', async () => {
  const raw = await runRaw(inpWin(350_000, 500_000));
  assert.ok(raw.includes(cellCode(6)));
  assert.ok(!raw.includes(cellCode(7)));
  assert.ok(!raw.includes(PANIC_CODE));
});

test('auto-compact off on 1M: 500k tokens (50% of 1M) → 5 cells, no panic', async () => {
  const raw = await runRaw(inpWin(500_000, 1_000_000));
  assert.ok(raw.includes(cellCode(4)));
  assert.ok(!raw.includes(PANIC_CODE));
});

test('200k model: 160k tokens (80%) → panic', async () => {
  const raw = await runRaw(inpWin(160_000, 200_000, 200_000));
  assert.ok(raw.includes(PANIC_CODE));
});

test('79.6% → 7 cells, no panic (threshold uses unrounded value; label rounds to 80%)', async () => {
  const raw = await runRaw(inpPct(79.6));
  assert.ok(raw.includes(cellCode(6)));
  assert.ok(!raw.includes(cellCode(7)));
  assert.ok(!raw.includes(PANIC_CODE));
  assert.ok(stripAnsi(raw).includes('80%'));
});

test('9.5% → 0 cells (fill uses unrounded value)', async () => {
  const raw = await runRaw(inpPct(9.5));
  for (let i = 0; i < 10; i++) assert.ok(!raw.includes(cellCode(i)));
});

test('usedPct=0 with non-zero tokens → 0 cells, no panic', async () => {
  const i = baseInput();
  i.context_window = { used_percentage: 0, total_input_tokens: 100_000 };
  const raw = await runRaw(i);
  for (let i = 0; i < 10; i++) assert.ok(!raw.includes(cellCode(i)));
  assert.ok(!raw.includes(PANIC_CODE));
});

// ─── Empty-cell rendering ────────────────────────────────────────────────────

test('empty cells use dim grey 240 (not default fg)', async () => {
  const raw = await runRaw(inpPct(20));
  assert.ok(raw.includes(EMPTY_CODE));
});

// ─── Label contract: the N% label MUST equal raw used_percentage ─────────────
// Lives above implementation details so a refactor that re-introduces "% of panic"
// or any other denominator gets caught immediately, regardless of bar-fill logic.

function extractLabelPct(plainText) {
  const m = plainText.match(/(\d+)%/);
  return m ? Number(m[1]) : null;
}

const labelCases = [
  // [used_percentage payload, total_input_tokens, expected label]
  { used: 0, tokens: undefined, label: 0 },
  { used: 5, tokens: 10_000, label: 5 },
  { used: 22, tokens: 218_000, label: 22 },   // the live-session case
  { used: 25, tokens: 250_000, label: 25 },   // 1M @ 25%
  { used: 50, tokens: 100_000, label: 50 },   // 200k @ 50%
  { used: 50, tokens: 500_000, label: 50 },   // 50% of a 1M window — no panic
  { used: 80, tokens: 160_000, label: 80 },   // 200k @ panic threshold
  { used: 80, tokens: undefined, label: 80 }, // percent-only fallback panic
  { used: 90, tokens: 900_000, label: 90 },   // 90% (panic)
  { used: 100, tokens: 200_000, label: 100 }, // 200k @ 100%
];

for (const { used, tokens, label } of labelCases) {
  test(`label contract: used_percentage=${used}${tokens ? ` tokens=${tokens}` : ''} → label "${label}%"`, async () => {
    const i = baseInput();
    i.context_window = { used_percentage: used };
    if (tokens !== undefined) i.context_window.total_input_tokens = tokens;
    const plain = stripAnsi(await runRaw(i));
    assert.equal(extractLabelPct(plain), label,
      `expected label ${label}%, got ${extractLabelPct(plain)}% in: ${plain}`);
  });
}
