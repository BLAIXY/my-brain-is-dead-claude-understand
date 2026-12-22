---
name: customize
description: Shows or changes the lasting settings of the my-brain-is-dead plugin - at what times or after how many hours of work replies get shorter, the timezone, how short each level is, and what must never be cut. Use when the user gives their timezone for it, wants different hours, levels, wording or tone for their tired-mode replies, or wants the defaults back.
argument-hint: "[what to change, in your own words]"
allowed-tools: Bash(node *tired.mjs* show *), Bash(node *tired.mjs* save *), Bash(node *tired.mjs* reset *)
---

Request: $ARGUMENTS

1. See the current settings:

```bash
node "${CLAUDE_PLUGIN_ROOT}/scripts/tired.mjs" show "${CLAUDE_PLUGIN_DATA}"
```

If there is no request, show them simply, ask what to change, and stop.

2. Start from the JSON under "Saved settings" and apply the request. Keep everything the user did not ask to change. Every key is optional:

- `schedule`: `"HH:MM"` (24-hour, local time) to a level number. A step lasts until the next one, across midnight. It replaces the whole default schedule, so include every step, with a `0` step for when replies go back to normal.
  The schedule is the same every day. If the request depends on the day (weekends, for example), say this is not possible and ask whether to apply it to every day before saving.
- `levels`: numbers from 1 to 9 to the instruction Claude gets, in any language. It can set a length, tone or format. Levels you leave out keep their default text. `0` always means normal.
- `keep`: extra things never to shorten, added to the built-in list (code, failures, warnings, questions).
- `nonstop`: hours without a 45-minute break (`"3"`, `"1.5"`) to the level they trigger, from 1. It replaces the default, `{ "3": 1, "4": 2, "6": 3 }`, and `{}` turns it off. The higher of this and the schedule applies.
- `timezone`: an IANA name such as `"Europe/Paris"`, when the computer's clock is not on the user's time. Turn a city or country into its IANA name, and ask if it has several.

3. Save by passing the full JSON on stdin. It is checked first, and nothing is saved if it is wrong:

```bash
node "${CLAUDE_PLUGIN_ROOT}/scripts/tired.mjs" save "${CLAUDE_PLUGIN_DATA}" <<'JSON'
{
  "schedule": { "08:00": 0, "21:00": 2, "23:30": 4 },
  "levels": { "4": "One sentence, no jargon." },
  "keep": ["file paths"]
}
JSON
```

To restore the defaults, run the same script with `reset "${CLAUDE_PLUGIN_DATA}"` instead.

4. Tell the user the resulting schedule in a few words. It applies from their next message.
