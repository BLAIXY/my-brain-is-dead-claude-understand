import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  DEFAULTS, clockIsTrusted, instruction, lastReset, levelAt, loadSettings, nonstopLevel, readOverride, resolve, trackActivity,
} from '../scripts/tired.mjs';

const at = (h, m = 0, day = 15) => new Date(2026, 0, day, h, m);
const script = fileURLToPath(new URL('../scripts/tired.mjs', import.meta.url));

function withDir(fn) {
  const dir = mkdtempSync(join(tmpdir(), 'tired-'));
  const run = (args, input = '', TZ = 'Europe/Paris') => execFileSync(process.execPath, [script, ...args], {
    encoding: 'utf8', input, stdio: 'pipe', env: { ...process.env, CLAUDE_PLUGIN_DATA: dir, TZ },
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
    { timezone: 'Paris' }, { timezone: 2 }, { nonstop: { 3: 9 } }, { nonstop: { x: 1 } }, { nonstop: { 0: 1 } }, { nonstop: 3 },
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

test('timezone setting wins over the machine clock', () => {
  const night = new Date('2026-01-15T14:45:00Z'); // 03:45 in Auckland, 09:45 in New York
  const auckland = resolve({ timezone: 'Pacific/Auckland' });
  assert.equal(levelAt(night, auckland), 4);
  assert.equal(levelAt(night, resolve({ timezone: 'America/New_York' })), 0);
  assert.equal(levelAt(new Date('2026-01-15T23:10:00Z'), resolve({ timezone: 'UTC' })), 1);
  assert.equal(new Date(lastReset(night, auckland)).toISOString(), '2026-01-14T19:00:00.000Z');
});

test('a UTC machine needs a timezone', () => {
  for (const zone of ['UTC', 'Etc/UTC', 'GMT']) assert.equal(clockIsTrusted(DEFAULTS, zone), false);
  assert.equal(clockIsTrusted(DEFAULTS, 'Europe/London'), true);
  assert.equal(clockIsTrusted({ timezone: 'UTC' }, 'UTC'), true);
});

test('on UTC: schedule off, one notice, on again once the timezone is set', () => withDir((dir, run) => {
  const always = { schedule: { '00:00': 4 } };
  run(['save', dir], JSON.stringify(always));
  const first = JSON.parse(run(['hook'], '', 'UTC'));
  assert.match(first.systemMessage, /on UTC/);
  assert.equal(first.hookSpecificOutput, undefined);
  assert.equal(run(['hook'], '', 'UTC'), '');
  run(['save', dir], JSON.stringify({ ...always, timezone: 'Europe/Paris' }));
  assert.match(run(['hook'], '', 'UTC'), /level 4/);
}));

test('hours without a break', () => withDir((dir) => {
  const hour = 3600 * 1000;
  let now = at(13).getTime();
  assert.equal(trackActivity(dir, now), 0);
  for (let i = 0; i < 6; i++) trackActivity(dir, now += hour / 2);
  assert.equal(trackActivity(dir, now), 3 * hour);
  assert.equal(trackActivity(dir, now + 0.75 * hour), 0); // a break starts over
  assert.deepEqual([0, 2.9, 3, 4, 5.9, 6, 12].map((h) => nonstopLevel(h * hour)), [0, 0, 1, 2, 2, 3, 3]);
  assert.equal(nonstopLevel(9 * hour, resolve({ nonstop: {} })), 0);
}));

test('a long stretch shortens replies in the daytime, and a manual level still wins', () => withDir((dir, run) => {
  run(['save', dir], '{"schedule":{"00:00":0}}');
  assert.equal(run(['hook']), '');
  const now = Date.now();
  writeFileSync(join(dir, 'activity.json'), JSON.stringify({ start: now - 4.5 * 3600 * 1000, last: now - 60000 }));
  assert.match(run(['hook']), /level 2/);
  run(['set', '0', dir]);
  assert.equal(run(['hook']), '');
}));
