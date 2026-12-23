# faketime

[English](README.md) | [中文](README.zh-CN.md)

A building-block time planner for Obsidian: stack what you actually did from bottom to top into a main tower, sort upcoming tasks into four priority quadrants whose tapered colour ribbons converge on the tower's now line, drag, pause, insert breaks, and see when everything will be finished.

## Features

- **Main tower**: a real clock timeline that grows upward from bottom to top, with hour ticks and `+1 / -1` labels for overnight hours. Finished blocks, the running block and reserved blocks sit at their actual clock times. The "now" line stays centred automatically at most once every 5 minutes by default (adjustable or switchable off; starting/pausing/resizing still centres immediately). Scroll freely, press `⌖` to jump back to now, or use `▼ / ▲` to jump to the previous or next reserved block. Dragging into the tower only reserves a block; press `▶ Start` to begin timing.
- **Short block readability**: blocks shorter than 42 px switch to a compact single-line style (the second line and time range are hidden); shorter than 24 px keep only the title; slivers under 14 px become a colour strip. Hovering still shows full details.
- **Height meter / standard height**: the meter to the right of the tower shows today's blended score relative to the standard height. The standard is your chosen hours × the **Important, not urgent** quadrant score (default 8 hours × 0.9 = 432 points). The hours are editable in settings and never hardcoded.
- **Four quadrants**: Important & urgent (top-left), Important & not urgent (top-right), Urgent & not important (bottom-left), Neither (bottom-right), with red / orange / purple / grey default colours. Each quadrant sends a tapered gradient ribbon that curves toward the now line on the tower and ends at a softly glowing hub marker; the ribbons follow the now line as it moves or scrolls.
- **Pending blocks**: name, minutes and quadrant. Press "Schedule" to reserve on the tower, or "Start now" to begin immediately. Supports drag sorting with an insertion line, dragging into a quadrant to recategorise, and double-click to edit.
- **Pause & switch**: pressing Pause or starting another event / preset / reserved block / break keeps the elapsed part as a solid done block on the tower and puts the unfinished remainder first in the reserved queue (keeping its original quadrant colour and done-ratio shadow) so you can focus and return to finish it. Use the reserved block's `↩ Return` button or drag it to a quadrant if you prefer to put it back.
- **Complete**: pressing Complete on the running block locks the actual elapsed time onto the tower; unused estimate no longer returns to a quadrant.
- **Presets & breaks**: presets belong to a quadrant and appear as a small block shelf on the right side of that quadrant: click one to add it to that quadrant, or drag it onto the tower to reserve it. Short and long breaks live in the header palette; clicking inserts after the selected block or at the end. Presets can be added, edited, retimed, re-quadranted and deleted in the manager.
- **Break cooldown**: optionally set "Minimum work between breaks" in settings (off by default). When enabled and the interval has not been met, the Short break / Long break buttons grey out and refuse insertion; hover or click explains how many work minutes are still required.
- **Reminders & overtime**: optional flash notice and sound when a block reaches its planned time; sound supports volume, tone (bright / soft) and a "Test reminder sound" action. An optional setting inserts a short break automatically after completing a focus block. Overtime blocks turn red, pulse, and expose quick actions: Complete current, Give 5 more min, or Move to later.
- **Gap scoring & backfill**: a header button (and command "Score unrecorded gaps") detects periods of today's elapsed timeline that no block covers. Rate each gap with a quadrant (colour) and a score from 0–5 points per minute (weight), then press Fill. Each rated gap is filled as a completed, dashed-border backfill block and blends into today's colour and score. Pressing the button later detects any new unfilled gap since the last fill (gaps shorter than 1 minute are ignored); if none exist it says there are no unrecorded gaps today.
- **Undo**: after deleting a pending block or preset, the notice includes an Undo button (valid for the current day).
- **Touch support**: selecting a reserved block pins its action buttons (start, edit, move up/down, return/delete) in the detail row below the title, so no hover is required.
- **Colour blend & score**: each quadrant has a colour and score (default 1.0 / 0.9 / 0.4 / 0.1). Finished blocks blend by "actual minutes × score" into one daily colour; the header score pill and bottom-right status tag use that colour. The unified white tooltip appears after about 0.9 s of hover.
- **Overtime & density**: timeline density is selectable in settings (compact / standard / roomy = 2 / 4 / 6 px per minute) with stronger 2-hour lines and 30-minute half-hour ticks; running progress bars and blocks get a subtle glow.
- **Export MD**: the header "Export MD" button copies today's tower as a Markdown to-do list to the clipboard.
- **Statistics**: a separate view charts the last N days (default 7, adjustable in settings): bar height is the day's score, bar colour is the day's blended colour, with a standard-height reference line. Cards show score, standard height, consecutive days meeting the standard, focus total, break total and reserved time; a quadrant-mix stacked bar shows category proportions. Hover shows breakdown; clicking any day's bar or date expands its block detail (quadrant, status, duration, time range, score contribution).
- **Daily history**: data is archived daily. At midnight the day ends: completed blocks archive into history and the tower and quadrants clear for the next day (presets and settings are kept).
- **Data backup**: Settings → Data provides Export data (copy JSON) and Import data (paste JSON) covering settings, today's tower and daily history. Import warns that it replaces current data and rejects invalid JSON.
- **Bilingual UI & docs**: the interface automatically follows Obsidian's language (Chinese or English) with all texts translated; documentation is available as [README.md](README.md) (English) and [README.zh-CN.md](README.zh-CN.md) (Chinese).
- **Sidebar**: the same view is reused, not a separate UI. Settings can keep a time-tower copy in the right sidebar; it adapts to narrow widths and reflows while dragging the sidebar, and "Back to tower" always opens the main tab instead of only revealing the sidebar.
- **Storage**: all data is stored in the plugin's own `data.json`.

## Usage

1. Click the timer ribbon icon or run `faketime: Open time tower` from the command palette to open the main tab.
2. Press "New event" or `+` in any quadrant to add a pending block. "Add & start now" in the dialog creates and starts it immediately, auto-pausing the current block and putting its remainder first on the tower. You can also save it as a preset in the selected quadrant.
3. Drag a block to the tower, press "Schedule", or press "Start now" to begin immediately.
4. Use the header Short break / Long break buttons to insert breaks; open Statistics from the header or the `Open statistics view` command.
5. Press "Gap score" whenever you notice time on today's timeline has no record, rate each gap, and fill it.
6. Adjust break lengths, default focus minutes, break cooldown, quadrant colours/scores, stats days, standard hours, reminders (volume/tone/preview), auto-follow now and interval, auto short break, timeline density, sidebar visibility and data backup in plugin settings.

## Layout

The main view uses three columns: two quadrant panels on the left (Important & urgent, Urgent & not important), the main tower in the middle, and two quadrant panels on the right (Important & not urgent, Neither). Colour ribbons from the quadrant panels converge on glowing hubs at both ends of the now line rather than running in fixed directions. Narrow windows switch to a responsive stacked / two-column layout.

## Development and tests

```powershell
npm install
npm run build
npm run lint
npm run check:i18n
npm test
```

UI tests run in Obsidian with the shared test profile and the `F:\OBtest\test` vault (the script also enables the companion `fakecard` and `fakelink` plugins so conflicts are exercised together):

```powershell
.\scripts\test-obsidian.ps1
# ... drive the UI / take screenshots via CDP ...
.\scripts\test-obsidian-cleanup.ps1 -Port 9222 -CloseWindow
```

## Documentation and releasing

- User docs: `README.md` (English) and `README.zh-CN.md` (Chinese).
- In-app What's New: `src/whatsNew.en.ts` and `src/whatsNew.zh-CN.ts`, selected automatically by Obsidian's language via `src/whatsNew.ts`.
- Per-release notes: `RELEASE_NOTES.md` (English) and `RELEASE_NOTES.zh-CN.md` (Chinese); both start with `# <version>` and are combined into the GitHub release body by the workflow.
- Settings: all setting names, descriptions, options and actions are translated in `src/i18n.ts` for both Chinese and English.
- Releases are published by pushing a version tag matching `manifest.json`; the GitHub Actions workflow builds the plugin and attaches `main.js`, `manifest.json` and `styles.css`. The plugin is submitted to the Obsidian Community directory at https://community.obsidian.md.

## License

MIT © 2026 godfatherlg. See [LICENSE](LICENSE).
