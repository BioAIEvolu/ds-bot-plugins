# Pomodoro sit timer (番茄钟)

A DS Bot side app that counts one work segment at a time and chimes when it
ends, so you remember to stand up. It only counts: it never locks you out, never
forces a break and never starts anything by itself.

| Phase | What the button does | What Space does |
| --- | --- | --- |
| Idle | Starts a fresh full segment | Nothing |
| Running | Pauses and keeps the remaining time | Nothing |
| Paused | Resumes the same segment; 放弃本段 is offered too | Nothing |
| Reminded | Starts a fresh full segment | Resumes, if the panel has keyboard focus |

- One segment, 25 minutes by default, 1–180 minutes, with 15/25/45/60 presets.
- A new duration applies to the next segment only; a running or paused segment
  keeps its length.
- The countdown runs from a deadline, so a throttled or hidden panel cannot
  drift it, and the reminder fires while the panel is hidden.
- Stats: completed segments count only segments that reached the deadline;
  focus time accrues whenever a segment runs, including one you pause and then
  discard. Clearing them is an inline two-step confirm and leaves the timer alone.
- The chime is synthesised in the renderer. **No audio files, no network, no
  account, no backend.**

## Install

Install **Pomodoro sit timer** from DS Bot's Plugins panel. The registry entry
installs this directory from the repository, so the plugin files stay in sync
with the pinned commit.

## Settings

Everything is stored in the renderer's localStorage: the timer and the stats
under `ds-bot-plugin-pomodoro-timer:state`, the interface language (中文,
English, 日本語, 한국어) under `ds-bot-plugin-pomodoro-timer:lang`. Nothing
leaves the machine.

## Development

```sh
node --test plugins/pomodoro-timer/test/
node plugins/pomodoro-timer/scripts/extract-strings.mjs <upstream index.html>
```

The second command regenerates `ui/lib/strings.js` from the upstream page's
string table, so the wording is never retyped by hand.

## Licence and attribution

Apache-2.0, with material adapted from pomodoro-sit-timer by 1602WinXP under the
MIT licence. See [`NOTICE.md`](NOTICE.md) for the source, the file-by-file
mapping and the list of deliberate changes.
