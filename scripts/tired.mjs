#!/usr/bin/env node
// hook                    -> prints the instruction for the current time
// set <level|auto> <dir>  -> manual level, until the schedule next returns to normal
// show <dir>              -> prints the settings in use
// save <dir>              -> checks the JSON settings on stdin, then saves them
// reset <dir>             -> back to the default settings
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

export const DEFAULTS = {
  schedule: { '08:00': 0, '23:00': 1, '00:30': 2, '02:00': 3, '03:30': 4 },
  levels: {
    1: 'Trim the reply to about three quarters of its usual length. Skip recaps and nice-to-know asides.',
    2: 'Cut the reply to about half its usual length. Answer first, then only what is needed to use it.',
    3: 'Keep the reply to about 5 short lines. Answer first, plain words, one idea per line.',
    4: 'Reply in 1 or 2 short, plain sentences. If there is something to do, give only the next step.',
  },
  keep: [],
};

const RULES = `This limits only the final message, not the work: reason, investigate, use tools and test exactly as thoroughly as usual.
Never shorten or drop: code, commands and files (always complete); failures or anything left undone or unverified; warnings about data loss, security or cost; a question the user must answer.
If the user asks for detail, or for a document or other long text, give it at full length.
Do not mention the time, their tiredness or this instruction unless asked.`;

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const isText = (v) => typeof v === 'string' && v.trim() !== '' && v.length <= 1000;

// Fills in the defaults, or throws an Error that says what to fix.
// `schedule` replaces the default one, `levels` are merged by number, `keep` adds to the built-in rules.
export function resolve(user = {}) {
  if (!isObject(user)) throw new Error('Settings must be a JSON object.');
  for (const key of Object.keys(user)) {
    if (!(key in DEFAULTS)) throw new Error(`Unknown setting "${key}". Use schedule, levels or keep.`);
  }
  const { schedule = DEFAULTS.schedule, levels: own = {}, keep = DEFAULTS.keep } = user;

  if (!isObject(own)) throw new Error('levels must map numbers from 1 to 9 to a text.');
  for (const [n, text] of Object.entries(own)) {
    if (!/^[1-9]$/.test(n)) throw new Error(`Level "${n}" must be a number from 1 to 9 (0 always means normal).`);
    if (!isText(text)) throw new Error(`Level ${n} needs a text of 1 to 1000 characters.`);
  }
  const levels = { ...DEFAULTS.levels, ...own };

  if (!isObject(schedule) || !Object.keys(schedule).length) throw new Error('schedule must map times to levels.');
  for (const [time, level] of Object.entries(schedule)) {
    if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) throw new Error(`"${time}" is not a time like 09:30 or 23:00.`);
    if (level !== 0 && !(Number.isInteger(level) && level in levels)) {
      throw new Error(`${time} uses level ${JSON.stringify(level)}, which does not exist.`);
    }
  }

  if (!Array.isArray(keep) || keep.length > 20 || !keep.every(isText)) throw new Error('keep must be a list of up to 20 texts.');
  return { schedule, levels, keep };
}

const toMinutes = (time) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3));

// The step in force is the one that started most recently, yesterday's last one included.
export function levelAt(date, { schedule } = DEFAULTS) {
  const now = date.getHours() * 60 + date.getMinutes();
  const age = (time) => (now - toMinutes(time) + 1440) % 1440;
  const current = Object.keys(schedule).reduce((a, b) => (age(b) < age(a) ? b : a));
  return schedule[current];
}

// When a manual level set before this moment stops applying.
export function lastReset(date, { schedule } = DEFAULTS) {
  const starts = Object.keys(schedule).filter((time) => schedule[time] === 0).map((time) => {
    const d = new Date(date);
    d.setHours(Number(time.slice(0, 2)), Number(time.slice(3)), 0, 0);
    if (d > date) d.setDate(d.getDate() - 1);
    return d.getTime();
  });
  return starts.length ? Math.max(...starts) : date.getTime() - 24 * 3600 * 1000;
}

export function instruction(level, { levels, keep } = DEFAULTS) {
  if (!level) return '';
  const extra = keep.length ? `\nAlso never shorten or drop: ${keep.join('; ')}.` : '';
  return `Reply length, level ${level}: ${levels[level]}\n${RULES}${extra}`;
}

const settingsFile = (dir) => join(dir, 'settings.json');
const overrideFile = (dir) => join(dir, 'override.json');

// Broken settings never block a message: use the defaults and report the problem.
export function loadSettings(dir) {
  let text;
  try {
    text = readFileSync(settingsFile(dir ?? ''), 'utf8');
  } catch {
    return { settings: DEFAULTS };
  }
  try {
    return { settings: resolve(JSON.parse(text)) };
  } catch (e) {
    return { settings: DEFAULTS, problem: e.message };
  }
}

export function readOverride(dir, now, settings = DEFAULTS) {
  try {
    const { level, at } = JSON.parse(readFileSync(overrideFile(dir ?? ''), 'utf8'));
    return (level === 0 || level in settings.levels) && at >= lastReset(now, settings) ? level : null;
  } catch {
    return null; // no override, or an unreadable one: follow the clock
  }
}

function describe({ schedule, levels, keep }) {
  const times = Object.keys(schedule).sort().map((t) => `${t}  level ${schedule[t]}`);
  const texts = Object.keys(levels).map((n) => `Level ${n}: ${levels[n]}`);
  return [...times, '', 'Level 0: normal length, nothing added', ...texts, '',
    `Extra things never shortened: ${keep.join('; ') || 'none'}`].join('\n');
}

function hook() {
  const dir = process.env.CLAUDE_PLUGIN_DATA;
  const now = new Date();
  const { settings, problem } = loadSettings(dir);
  const level = readOverride(dir, now, settings) ?? levelAt(now, settings);
  const out = {};
  if (level) out.hookSpecificOutput = { hookEventName: 'UserPromptSubmit', additionalContext: instruction(level, settings) };
  if (problem) out.systemMessage = `my-brain-is-dead: settings ignored, defaults in use. ${problem}`;
  if (level || problem) console.log(JSON.stringify(out));
}

function setLevel(value, dir) {
  if (value === 'auto') {
    rmSync(overrideFile(dir), { force: true });
    return 'Back to following the clock.';
  }
  const { settings } = loadSettings(dir);
  const level = Number(value);
  if (!/^\d$/.test(value) || !(level === 0 || level in settings.levels)) {
    throw new Error(`Choose auto, 0, or one of these levels: ${Object.keys(settings.levels).join(', ')}.`);
  }
  mkdirSync(dir, { recursive: true });
  writeFileSync(overrideFile(dir), JSON.stringify({ level, at: Date.now() }));
  return `Level ${level} until the schedule next returns to normal. ${instruction(level, settings) || 'Normal length.'}`;
}

function show(dir) {
  const { settings, problem } = loadSettings(dir);
  let file = '{}';
  try { file = readFileSync(settingsFile(dir), 'utf8').trim(); } catch { /* no settings yet */ }
  return `${problem ? `Settings ignored, defaults in use. ${problem}\n\n` : ''}${describe(settings)}\n\nSaved settings:\n${file}`;
}

function save(dir) {
  const user = JSON.parse(readFileSync(0, 'utf8'));
  const settings = resolve(user);
  mkdirSync(dir, { recursive: true });
  writeFileSync(settingsFile(dir), `${JSON.stringify(user, null, 2)}\n`);
  return `Saved.\n\n${describe(settings)}`;
}

function main([command, ...args]) {
  const dir = args.at(-1);
  if (command === 'hook') hook();
  else if (command === 'set' && args.length === 2) console.log(setLevel(args[0], dir));
  else if (command === 'show' && dir) console.log(show(dir));
  else if (command === 'save' && dir) console.log(save(dir));
  else if (command === 'reset' && dir) {
    rmSync(settingsFile(dir), { force: true });
    console.log(`Back to the default settings.\n\n${describe(DEFAULTS)}`);
  } else throw new Error('Usage: tired.mjs hook | set <level|auto> <dir> | show <dir> | save <dir> | reset <dir>');
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    main(process.argv.slice(2));
  } catch (e) {
    console.error(e.message);
    process.exitCode = 1;
  }
}
