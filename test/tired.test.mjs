import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DEFAULTS, instruction, levelAt, loadSettings, readOverride, resolve } from '../scripts/tired.mjs';

const at = (h, m = 0, day = 15) => new Date(2026, 0, day, h, m);
const script = fileURLToPath(new URL('../scripts/tired.mjs', import.meta.url));

function withDir(fn) {
  const dir = mkdtempSync(join(tmpdir(), 'tired-'));
  const run = (args, input = '') => execFileSync(process.execPath, [script, ...args], {
    encoding: 'utf8', input, stdio: 'pipe', env: { ...process.env, CLAUDE_PLUGIN_DATA: dir },
  });
  try { fn(dir, run); } finally { rmSync(dir, { recursive: true }); }
}

test('default schedule', () => {
  const expected = [
    [8, 0, 0], [18, 0, 0], [22, 59, 0], [23, 0, 1], [0, 0, 1], [0, 29, 1], [0, 30, 2],
    [1, 59, 2], [2, 0, 3], [3, 29, 3], [3, 30, 4], [7, 59, 4],
  ];
  for (const [h, m, level] of expected) assert.equal(levelAt(at(h, m)), level, `${h}:${m}`);
});

test('custom schedule, any order, across midnight', () => {
  const s = resolve({ schedule: { '23:15': 5, '09:00': 0 }, levels: { 5: 'Haiku only.' } });
  assert.equal(levelAt(at(23, 14), s), 0);
  assert.equal(levelAt(at(23, 15), s), 5);
  assert.equal(levelAt(at(8, 59), s), 5);
  assert.equal(levelAt(at(9), s), 0);
  assert.match(instruction(5, s), /Haiku only\./);
  assert.equal(levelAt(at(3), resolve({ schedule: { '12:00': 2 } })), 2);
});

test('settings merge with the defaults', () => {
  const s = resolve({ levels: { 4: 'One word.' }, keep: ['file paths'] });
  assert.equal(s.levels[4], 'One word.');
  assert.equal(s.levels[1], DEFAULTS.levels[1]);
  assert.deepEqual(s.schedule, DEFAULTS.schedule);
  assert.match(instruction(4, s), /Never shorten or drop: code[\s\S]*Also never shorten or drop: file paths\./);
  assert.deepEqual(resolve({}), DEFAULTS);
});

test('wrong settings are refused', () => {
  const bad = [
    [], null, { hours: 1 }, { schedule: {} }, { schedule: { '25:00': 1 } }, { schedule: { '9:00': 1 } },
    { schedule: { '09:00': 7 } }, { schedule: { '09:00': '1' } }, { levels: { 0: 'x' } }, { levels: { 1: '' } }, { keep: 'x' },
  ];
  for (const b of bad) assert.throws(() => resolve(b), Error, JSON.stringify(b));
});

test('level 0 adds nothing', () => assert.equal(instruction(0), ''));

test('manual level lasts until the schedule returns to normal', () => withDir((dir) => {
  const put = (v) => writeFileSync(join(dir, 'override.json'), typeof v === 'string' ? v : JSON.stringify(v));
  put({ level: 4, at: at(15).getTime() });
  assert.equal(readOverride(dir, at(23)), 4);
  assert.equal(readOverride(dir, at(7, 59, 16)), 4);
  assert.equal(readOverride(dir, at(8, 0, 16)), null);
  const noNormal = resolve({ schedule: { '12:00': 2 } });
  assert.equal(readOverride(dir, at(14, 0, 16), noNormal), 4);
  assert.equal(readOverride(dir, at(16, 0, 16), noNormal), null);
  put({ level: 8, at: at(15).getTime() });
  assert.equal(readOverride(dir, at(23)), null);
  put('broken');
  assert.equal(readOverride(dir, at(23)), null);
}));

test('command line: set and hook', () => withDir((dir, run) => {
  run(['set', '3', dir]);
  const out = JSON.parse(run(['hook'])).hookSpecificOutput;
  assert.equal(out.hookEventName, 'UserPromptSubmit');
  assert.equal(out.additionalContext, instruction(3));
  run(['set', '0', dir]);
  assert.equal(run(['hook']), '');
  run(['set', 'auto', dir]);
  assert.ok(!existsSync(join(dir, 'override.json')));
  assert.throws(() => run(['set', '9', dir]));
}));

test('command line: save, show, reset', () => withDir((dir, run) => {
  run(['save', dir], '{"schedule":{"00:00":6},"levels":{"6":"Réponds en un mot."}}');
  assert.match(JSON.parse(run(['hook'])).hookSpecificOutput.additionalContext, /Réponds en un mot\./);
  assert.match(run(['show', dir]), /00:00 {2}level 6/);
  assert.throws(() => run(['save', dir], '{"schedule":{"99:00":1}}'));
  assert.equal(loadSettings(dir).settings.schedule['00:00'], 6);
  run(['reset', dir]);
  assert.deepEqual(loadSettings(dir), { settings: DEFAULTS });
}));

test('a broken settings file falls back to the defaults and says so', () => withDir((dir, run) => {
  writeFileSync(join(dir, 'settings.json'), '{oops');
  assert.match(JSON.parse(run(['hook'])).systemMessage, /defaults in use/);
}));
