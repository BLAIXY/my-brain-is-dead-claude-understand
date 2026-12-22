---
name: tired
description: Sets how short Claude's replies are right now, whatever the time. Use when the user says they are exhausted or can't read much ("my brain is dead", "too tired to read", "je suis crevé"), or asks to go back to normal length. For lasting changes to the hours, timezone or levels, use the customize skill.
argument-hint: "[level | auto]"
allowed-tools: Bash(node *tired.mjs* set *)
---

Requested level: $ARGUMENTS

`0` is normal length, higher levels are shorter, and `auto` follows the clock again. By default, `1` is slightly shorter, `2` about half, `3` about 5 lines and `4` 1 or 2 sentences. The user may have changed or added levels.

If no level was given, use `4` when the user is tired and `auto` when they want normal behaviour back.

Run, with the chosen value in place of LEVEL:

```bash
node "${CLAUDE_PLUGIN_ROOT}/scripts/tired.mjs" set LEVEL "${CLAUDE_PLUGIN_DATA}"
```

If it refuses the value, tell the user which ones exist. Otherwise follow the length it prints from this reply on, confirm in a few words, then continue with anything else the user asked for.
