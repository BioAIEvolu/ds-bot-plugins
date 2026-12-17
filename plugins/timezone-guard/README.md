# Timezone Guard (时差保安)

A DS Bot side app that answers one question: is now a reasonable time to message
someone in another city? The verdict follows **their** local time, because their
convenience is what matters; your own city is shown for reference.

| Their local time | Band | Verdict |
| --- | --- | --- |
| 09:00–18:00 | Day (green) | 现在可以聊 |
| 18:00–22:00 | Evening (yellow) | 短聊就好 |
| 06:00–09:00 | Early morning (yellow) | 先别展开 |
| 22:00–06:00 | Night (red) | 先睡，别发 |

The panel shows the verdict, both clocks with date and zone label, a 24-cell
strip of their day with the current hour marked, and the time difference in one
line. Either city is searchable in Chinese, English or by IANA zone name, and the
⇄ button swaps the pair.

Everything is computed in the renderer with `Intl` and the runtime's own time
zone database, so daylight saving time is handled for you. **No network, no
account, no backend.**

## Install

Install **Timezone Guard** from DS Bot's Plugins panel. The registry entry
installs this directory from the repository, so the plugin files stay in sync
with the pinned commit.

## Settings

Interface preferences only — the chosen city pair and the 12/24-hour format —
under the localStorage key `ds-bot-plugin-timezone-guard:prefs`. Nothing else is
stored, and nothing leaves the machine.

## Development

```sh
node --test plugins/timezone-guard/test/
```

## Licence and attribution

Apache-2.0, with material adapted from A/时差保安 by FineCat under the MIT
licence. See [`NOTICE.md`](NOTICE.md) for the source, the file-by-file mapping
and the list of deliberate changes.
