# My brain is dead, Claude understand

A Claude Code plugin that makes Claude's replies shorter as the night goes on. For when it's 3 am, your brain is dead, and you can't read another wall of text.

Only the final message shrinks. Claude is told to reason, use tools and test as thoroughly as it does at noon.

## Default schedule

| Local time | Level | Reply length |
|---|---|---|
| 08:00 to 23:00 | 0 | Normal, nothing is added |
| 23:00 to 00:30 | 1 | About three quarters |
| 00:30 to 02:00 | 2 | About half |
| 02:00 to 03:30 | 3 | About 5 short lines |
| 03:30 to 08:00 | 4 | 1 or 2 sentences |

Brain fry also happens at 4 pm. If you keep going without a 45-minute break, replies get shorter whatever the time: level 1 after 3 hours, level 2 after 4, level 3 after 6. When the clock and your stretch of work disagree, the higher level wins.

At every level, Claude is told never to shorten:

- code, commands and files
- failures, and anything left undone or unverified
- warnings about data loss, security or cost
- questions you need to answer

Being correct and clear comes before being short: Claude writes the steps out when it needs them, and a short reply has to make sense on its own. If you ask for detail, you get the full-length answer.

## Example

Question: a sheep riddle (17 sheep, all but 9 run away, he buys twice as many as he has left, a third of the total get sick: how many are healthy, and why do people get it wrong?), plus "is it safe to run `git clean -fdx` in my repo?"

The normal reply was a full page. With the level 4 instruction, same model (Sonnet):

> 18 sheep are healthy, because 9 stay, he buys 18 more, and 9 of the 27 get sick; people often misread "all but 9 run away" as "9 run away". Don't run `git clean -fdx` yet, because it permanently deletes untracked and ignored files, such as `.env` files and local settings, so first preview what would be removed with `git clean -ndx`.

Same answer, and the data-loss warning is still there. With the current wording, 5 tries out of 5 got it right. An earlier wording got the riddle wrong once, so Claude is now told that correct and clear both beat short. This is one question, not a benchmark.

## Install

You need [Node.js](https://nodejs.org) on your PATH. In Claude Code:

```
/plugin marketplace add BLAIXY/my-brain-is-dead-claude-understand
/plugin install my-brain-is-dead@my-brain-is-dead
```

Start a new session afterwards.

## Tired right now?

Tell Claude "my brain is dead", or use the command:

```
/tired 4
/tired 0
/tired auto
```

A number picks a level, which lasts until the schedule next returns to normal (8 am by default). `auto` goes back to the clock. If another plugin also has a `/tired` command, use `/my-brain-is-dead:tired`.

## Make it yours

Say what you want in your own words, in any language:

```
/customize start at 10 pm, one sentence max after 1 am, back to normal at 9
/customize level 3 should be bullet points only
/customize never cut links
/customize my timezone is Europe/Paris
/customize put the details in a file and only give me the result and my next step
/customize back to the defaults
```

`/customize` alone shows your current settings. Behind it is a small JSON file, and every key is optional:

```json
{
  "schedule": { "09:00": 0, "22:00": 2, "01:00": 4 },
  "levels": {
    "4": "One sentence, like a text to a friend.",
    "5": "Answer with a haiku."
  },
  "keep": ["links"],
  "nonstop": { "2": 1, "5": 4 },
  "timezone": "Europe/Paris"
}
```

| Key | What it does |
|---|---|
| `schedule` | When each level starts, in 24-hour local time. Replaces the default schedule. `0` is normal length. |
| `levels` | What Claude is told at each level, from 1 to 9. Rewrite the four defaults or add your own: length, tone, format, language. |
| `keep` | Extra things never to shorten, on top of the list above. |
| `nonstop` | Hours without a 45-minute break, and the level they trigger. Replaces the default. `{}` turns it off. |
| `timezone` | Your timezone, if it isn't the computer's. |

Settings are checked before they are saved. They survive plugin updates.

## Remote machines and containers

The plugin uses the clock of the machine Claude Code runs on. Servers and containers are often set to UTC, so on a UTC machine the night schedule stays off until you give your timezone, and the plugin tells you so once:

```
/customize my timezone is America/New_York
```

If UTC really is your time, set `UTC`. If the machine is set to some other wrong timezone, the plugin can't tell, so set yours there too.

## How it works

A skill can't see the clock or run on every message, so the main part is a `UserPromptSubmit` [hook](https://code.claude.com/docs/en/hooks). Each time you send a message, a small script reads the local time and how long you've been going, and adds a short length instruction for Claude. It stores only the start and last message times of your current stretch, never what you write. The model and its thinking settings are not touched. The script has no dependencies and makes no network requests.

## Limits

- It's an instruction, so Claude follows it closely but not to the exact word.
- With the default texts, it adds about 250 tokens to each message at levels 1 to 4, and nothing at level 0.
- Scripted or scheduled prompts count as activity too, so they can hide a break.
- The schedule is the same every day; there are no separate weekend hours.
- It works in Claude Code, not in the regular Claude chat, which has no hooks.

## Tests

```
node --test
```

## License

MIT
