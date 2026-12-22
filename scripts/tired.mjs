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
  nonstop: { 3: 1, 4: 2, 6: 3 }, // hours without a break -> level
  timezone: null, // null = the computer's own
};

const BREAK_MS = 45 * 60 * 1000;

const RULES = `This limits only the final message, not the work: reason, investigate, use tools and test exactly as thoroughly as usual.
Never shorten or drop: code, commands and files (always complete); failures or anything left undone or unverified; warnings about data loss, security or cost; a question the user must answer.
Correct beats short: work out the full answer and check every number before writing. If a calculation or deduction takes several steps and you have not already worked through them, write the steps out in the reply first, even if that makes it longer.
Clear beats short: someone who never saw a longer version must understand the reply on first read. Write whole, natural sentences, with no bracketed asides, fragments or symbols in place of words. Drop a minor point rather than squeeze it in.
If the user asks for detail, or for a document or other long text, give it at full length.
Do not mention the time, their tiredness or this instruction unless asked.`;

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const isText = (v) => typeof v === 'string' && v.trim() !== '' && v.length <= 1000;

// Fills in the defaults, or throws an Error that says what to fix.
// `schedule` replaces the default one, `levels` are merged by number, `keep` adds to the built-in rules,
// `nonstop` replaces the default one ({} turns it off).
export function resolve(user = {}) {
  if (!isObject(user)) throw new Error('Settings must be a JSON object.');
  for (const key of Object.keys(user)) {
    if (!(key in DEFAULTS)) throw new Error(`Unknown setting "${key}". Use ${Object.keys(DEFAULTS).join(', ')}.`);
  }
  const { schedule = DEFAULTS.schedule, levels: own = {}, keep = DEFAULTS.keep, nonstop = DEFAULTS.nonstop, timezone = null } = user;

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

  if (!isObject(nonstop)) throw new Error('nonstop must map hours to levels.');
  for (const [hours, level] of Object.entries(nonstop)) {
    if (!(Number(hours) > 0 && Number(hours) <= 24)) throw new Error(`nonstop: "${hours}" must be a number of hours up to 24.`);
    if (!(Number.isInteger(level) && level in levels)) {
      throw new Error(`nonstop: ${hours} hours uses level ${JSON.stringify(level)}, which does not exist.`);
    }
  }

  if (timezone !== null) {
    try {
      if (!isText(timezone)) throw new Error();
      new Intl.DateTimeFormat('en-GB', { timeZone: timezone });
    } catch {
      throw new Error(`"${timezone}" is not a timezone like Europe/Paris or America/New_York.`);
    }
  }
  return { schedule, levels, keep, nonstop, timezone };
}

const toMinutes = (time) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3));

function minutesNow(date, timezone) {
  if (!timezone) return date.getHours() * 60 + date.getMinutes();
  return toMinutes(new Intl.DateTimeFormat('en-GB', {
    timeZone: timezone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).format(date));
}

// Minutes since a schedule time last came round.
const ageOf = (date, timezone) => {
  const now = minutesNow(date, timezone);
  return (time) => (now - toMinutes(time) + 1440) % 1440;
};

// The step in force is the one that started most recently, yesterday's last one included.
export function levelAt(date, { schedule, timezone } = DEFAULTS) {
  const age = ageOf(date, timezone);
  const current = Object.keys(schedule).reduce((a, b) => (age(b) < age(a) ? b : a));
  return schedule[current];
}

// When a manual level set before this moment stops applying.
export function lastReset(date, { schedule, timezone } = DEFAULTS) {
  const ages = Object.keys(schedule).filter((time) => schedule[time] === 0).map(ageOf(date, timezone));
  const minute = Math.floor(date.getTime() / 60000) * 60000;
  return ages.length ? minute - Math.min(...ages) * 60000 : date.getTime() - 24 * 3600 * 1000;
}

// The level for a stretch of work without a break.
export function nonstopLevel(ms, { nonstop } = DEFAULTS) {
  const reached = Object.keys(nonstop).filter((hours) => ms >= Number(hours) * 3600 * 1000);
  return Math.max(0, ...reached.map((hours) => nonstop[hours]));
}

// Remote machines and containers are often on UTC, wherever their user lives.
export const clockIsTrusted = ({ timezone }, system = Intl.DateTimeFormat().resolvedOptions().timeZone) =>
  Boolean(timezone) || !/^(Etc\/)?(UTC|UCT|GMT|Universal|Zulu|Unknown)$/.test(system ?? 'UTC');

export function instruction(level, { levels, keep } = DEFAULTS) {
  if (!level) return '';
  const extra = keep.length ? `\nAlso never shorten or drop: ${keep.join('; ')}.` : '';
  return `Reply length, level ${level}: ${levels[level]}\n${RULES}${extra}`;
}

const settingsFile = (dir) => join(dir, 'settings.json');
const overrideFile = (dir) => join(dir, 'override.json');
const activityFile = (dir) => join(dir, 'activity.json');
const noticeFile = (dir) => join(dir, 'utc-notice');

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

// Notes this message and returns how long the user has been going, in ms.
// Shared by all sessions: it's the person who gets tired, not the session.
export function trackActivity(dir, now) {
  let start = now;
  try {
    const seen = JSON.parse(readFileSync(activityFile(dir), 'utf8'));
    if (seen.start <= seen.last && seen.last <= now && now - seen.last < BREAK_MS) start = seen.start;
  } catch { /* first message */ }
  try {
    mkdirSync(dir, { recursive: true });
    writeFileSync(activityFile(dir), JSON.stringify({ start, last: now }));
  } catch { /* not being able to count must not block the message */ }
  return now - start;
}

function firstUtcNotice(dir) {
  try {
    writeFileSync(noticeFile(dir), '', { flag: 'wx' });
    return true;
  } catch {
    return false;
  }
}

function describe({ schedule, levels, keep, nonstop, timezone }) {
  const times = Object.keys(schedule).sort().map((t) => `${t}  level ${schedule[t]}`);
  const texts = Object.keys(levels).map((n) => `Level ${n}: ${levels[n]}`);
  const stretches = Object.keys(nonstop).sort((a, b) => a - b).map((h) => `${h}h: level ${nonstop[h]}`);
  const zone = timezone ?? (clockIsTrusted({ timezone }) ? "the computer's" : "not set, and the computer is on UTC, so the schedule is off");
  return [`Timezone: ${zone}`, ...times, `Without a 45-minute break: ${stretches.join(', ') || 'off'}`, '', 'Level 0: normal length, nothing added', ...texts, '',
    `Extra things never shortened: ${keep.join('; ') || 'none'}`].join('\n');
}

function hook() {
  const dir = process.env.CLAUDE_PLUGIN_DATA;
  const now = new Date();
  const { settings, problem } = loadSettings(dir);
  const trusted = clockIsTrusted(settings);
  const worked = dir ? trackActivity(dir, now.getTime()) : 0;
  const level = readOverride(dir, now, settings)
    ?? Math.max(trusted ? levelAt(now, settings) : 0, nonstopLevel(worked, settings));
  const messages = [];
  if (problem) messages.push(`my-brain-is-dead: settings ignored, defaults in use. ${problem}`);
  if (!trusted && dir && firstUtcNotice(dir)) {
    messages.push('my-brain-is-dead: this machine is on UTC, so the night schedule is off. Tell me your timezone to turn it on, for example: /customize my timezone is Europe/Paris');
  }
  const out = {};
  if (level) out.hookSpecificOutput = { hookEventName: 'UserPromptSubmit', additionalContext: instruction(level, settings) };
  if (messages.length) out.systemMessage = messages.join('\n');
  if (level || messages.length) console.log(JSON.stringify(out));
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
