# faketime

[English](README.md) | [中文](README.zh-CN.md)

A building-block time planner: stack what you actually did into a real-clock tower, organize upcoming tasks in four priority quadrants whose gradient ribbons converge on the tower's now line, pause and switch tasks without losing their place, and see when everything is likely to finish.

Requires Obsidian **1.13.1** or newer. Works on desktop and mobile (UI follows Obsidian's Chinese or English language setting). Plugin `id` and `name` are `faketime`.

## Highlights

- **Four priority quadrants**: Important & urgent (q1), Important, not urgent (q2), Urgent, not important (q3), and Not important & not urgent (q4). Each quadrant sends a tapered color ribbon toward glowing hubs on both ends of the now line (not fixed-direction dashes); the ribbons follow the now line when time moves or you scroll. Narrow views hide the ribbons and stack the tower cleanly above the quadrants.
- **Real-clock tower**: finished segments sit at their actual clock ranges. The running block grows from below and planned blocks are projected from now in queue order (their clock ranges are estimates, so they shift as time passes or estimates change). Dragging into the tower only reserves a block; it never starts timing until you press Start.
- **Adaptive timeline window**: settings offer `Around activity` (default — focuses on today's recorded blocks and the next few hours) or `Full 24 hours`. Density options are compact / standard / roomy (2 / 4 / 6 px per minute), with local-minute ruler ticks that handle daylight-saving 23h/25h days. The current clock time appears in the left hour gutter (never over block text), and offsets from today's date are labeled `+1d` / `-1d`. Optional `Show estimated times on reserved blocks` (default **off**) displays each not-yet-done reserved block's estimated start–end clock times (e.g. `14:00–14:25`) beside its title, updating live as the running block advances and remaining readable even on short compact blocks; turn it on/off in Settings.
- **Scroll and follow behavior**: selecting a block or changing settings preserves where you scrolled. With `Keep the now line centered automatically` on, auto-centering happens at most once per configured interval and pauses for one interval after manual scrolling. Press `⌖` (crosshair) to center now immediately, or use the chevron buttons to jump between reserved blocks.
- **Short block readability**: blocks smaller than 14 px render as thin color slivers (select to see details below); tiny blocks keep only a short title; compact blocks use a single line. Hover action buttons never cover compact text — use the detail row below. Height classes update live as running blocks grow.

## Tasks, flow and breaks

- **Pool cards**: edit title, remaining minutes, quadrant and an optional linked note. `Schedule` reserves a block on the tower without starting the timer (`Reserve on the tower (does not start timer)`); `Start now` starts it immediately. Double-click a card or press Edit to change it.
- **Pool ordering**: drag a pool card within its quadrant with an insertion indicator, or use the card's `↑ / ↓` buttons (also works on touch devices). Dropping a card into another quadrant moves/recategorizes it at the drop position.
- **Presets and daily auto-numbering**: presets live on a shelf in each quadrant. Click a preset to add to its quadrant, drag it to another quadrant to add there, or drag to the tower to reserve. Every block added from a preset is numbered per preset-name series for today using Chinese numerals — e.g. `工作一`, `工作二`, `工作三` (different presets count independently, and manual New event items are not numbered). The sequence resets each day. Deleting a numbered block from the pool or reserved tower (or manually renaming it to a custom name) immediately compacts remaining numbers to 1..N with no gaps in creation order; Undo restores exact positions and numbers. Carry-over items from yesterday append without collisions and archived history titles are never rewritten.
- **Pause & switch (focus blocks)**: pausing or starting another event keeps elapsed time as a completed block on the tower and puts the unfinished remainder **first in the reserved queue** with its original quadrant color and done-ratio shadow. Use the reserved block's Return button or drag it back to a quadrant (focus blocks only) if you want it in a quadrant instead.
- **Breaks (one-click start)**: short/long breaks live in the header palette with Lucide icons and a distinct teal-slate hatched style (separate from q4 grey). Clicking a break (or running `Start short break` / `Start long break`) **starts it immediately and pauses whatever is running**. A paused focus task's elapsed time is locked with real timestamps and its remainder stays **first on the reserved tower** in its own quadrant colour, ready to resume when the break ends. Pausing a break ends it and does **not** keep the remaining break time. Planned breaks can be retimed individually via the pencil button or double-click (`Break duration`). Deleting a break offers Undo, and dragging a break onto a quadrant never silently deletes it. The optional `autoBreakAfterComplete` setting still inserts a *planned* short break after completing a focus block.
- **Minimum work between breaks (queue spacing, off by default)**: this is **not** a real-time cooldown timer. When enabled, starting (or inserting) a break is refused if it would leave fewer than `N` focus minutes between adjacent breaks — for an immediate break the lower side uses **actual focus minutes worked so far** (so the buttons unlock as you work) and the upper side uses queued focus minutes before the next break. Disabled break buttons grey out and show each failing side's missing minutes in tooltip/notice.
- **Complete, +5m and overtime**: `Complete` locks actual elapsed time and discards unused estimate. `+5m` is available on the running card **at any time** and adds 5 minutes to remaining time (repeated clicks stack). At overtime the block turns red/pulses and offers Complete current, Give 5 more min (stacks), and `Plan more time…` — clicking it opens a dialog asking how many minutes you plan to spend next (empty input; you type the minutes). The current segment ends at the moment you clicked and is saved as done with the real elapsed time, then a fresh block for the **same task** (same title, quadrant and linked note) with exactly the minutes you entered is created at the **top of the reserved queue**, ready to start next; the old automatic end-of-queue/default-estimate behavior is gone. Cancel leaves the current timer running untouched. Overtime breaks only show the first two options.
- **Reminders & sound**: optional pop-up notice + block highlight and optional sound at planned time. Volume, tone (bright/soft) and Test reminder sound are in settings. Optional auto-insert of a short break after completing a focus block.

## Timekeeping, midnight and unrecorded time

- **Real timestamps and no sleep inflation**: running blocks keep their real start timestamp. On normal reload, work from before the app closed is banked as a completed segment ending at the last heartbeat, and a fresh segment resumes at reopen time for the remaining estimate (pre-close and post-reopen ranges stay truthful). Long inactive gaps (≥2 minutes without ticks, such as laptop sleep) are cut at the last tick and **not** counted as work; waking up shows a notice, and clicking Pause/Complete/Start right after sleep also settles prior work at the sleep boundary first.
- **Unrecorded time stays blank**: sleep, off-screen time and other gaps on the timeline are not treated as mistakes and are never auto-filled (the experimental gap-scoring feature was removed in 0.2.1).
- **Midnight**: at local midnight completed blocks archive into daily history and the tower, planned queue and quadrant pool clear, so each new day starts fresh. Exact midnight boundary is used even if a rollover tick runs slightly late. Moving the system clock/timezone **backward** never clears your board.
- **Carry-over review banner**: although the board clears at midnight, all unfinished pool items, reserved focus blocks and current focus remainders are remembered for the next day. A banner at the top offers `Bring into today` or `Ignore`; the command `Carry over unfinished tasks` (or localized name) does the same. Unaccepted offers carry forward across days.

## Color blend, score and statistics

- **Scores and daily blend**: each quadrant has a color and score (default 1.0 / 0.9 / 0.4 / 0.1). Only completed focus blocks count: `actual minutes × quadrant score` gives meaningful minutes (score) and weights the day's blended color. The header score pill, right-side meter and bottom-right status tag show the daily blend. Foreground text colors use WCAG contrast for readability.
- **Finished block color**: setting `Color of finished blocks` chooses `Daily blend` (default) or `By quadrant color`. Breaks always use the break style, not quadrant focus colors.
- **Standard height**: `standardHours × Important, not urgent score × 60` (default `8 × 0.9 × 60 = 432` meaningful minutes). Hours are editable in 0.5-hour steps. Setting the q2 score to 0 cleanly disables the target line and streak cards instead of showing contradictory zeros.
- **Statistics view**: bar height is daily score and bar color is daily blend. Cards explicitly label today's values (`Today score`, `Today focus`, `Today break`, `Reserved today`) alongside target, streak and a live-updating Reserved value. Includes quadrant mix bar (percentages sum to exactly 100%), standard reference line, last-N-days met count and consecutive-days streak (**not** capped at 90 days). Click a bar/date (or focus and press Enter/Space) to expand day details with earned vs potential score labels. Changing quadrant scores/colors recomputes stored-block summaries consistently, so contributions add up to the displayed score.
- **History retention**: daily totals (score, focus/break time, quadrant totals and mix color) are kept indefinitely in `data.json`. Block-by-block detail lists beyond the newest 400 daily records are trimmed to keep files small; old day detail panels state this explicitly.

## Linked notes, commands and Markdown journal

- **Linked notes**: in New event / Edit block, enter a vault path such as `Projects/Plan.md` or `[[Note]]`. Link buttons appear on pool cards, the current card and the detail row and open the note in Obsidian (`openLinkText`). Links are exported as `[[note]]` references.
- **Keyboard-friendly commands** (no default hotkeys; assign your own in Obsidian settings; shown here for English UI with automatic `faketime:` prefix):
  - `Open time tower`, `Open statistics view`, `New event`
  - `Quick add and start now` (dialog where primary CTA and Enter both start immediately)
  - `Start or pause focus` (idle → resumes first reserved focus, else first pool item, else opens quick-add dialog)
  - `Complete current and start next` (completes current, then starts next planned/pool item)
  - `Pause current block`, `Complete current block`, `Start short break`, `Start long break`, `Manage preset blocks` (break commands keep their original IDs `insert-short-break` / `insert-long-break`, so existing hotkeys still work and start breaks immediately)
  - `Carry over unfinished tasks`, `Write today's tower to a note`
- **Add dialog safety**: in a normal `New event` dialog, plain **Add** is the accent CTA and what Enter triggers — Enter never starts a timer by accident. `Add & start now` remains a separate button. Opening on a coarse pointer device skips forced input autofocus so the mobile keyboard does not cover the dialog.
- **Copy MD button**: header `Copy MD` (Chinese `复制 MD`) copies today's focus checklist (excludes breaks) plus score/focus summary as Markdown to the clipboard.
- **Write to a note (journal)**: set `Journal folder` in Settings (default `faketime`; empty = vault root) and use the command `Write today's tower to a note` or the settings action. Creates/updates `YYYY-MM-DD.md` with summary, timeline, links and backlog. If the note already exists, only the section between `<!-- faketime:begin -->` and `<!-- faketime:end -->` is replaced (appended if markers are absent); your own notes are preserved. Setting `Save tower note automatically before midnight` writes the day's note right before midnight clears the board. Pointing the folder to your Daily Notes folder safely appends/updates faketime's section inside daily notes.

## Data safety, backup and undo

- **Backups**: `data.json` stores settings, today's board and daily history. Startup writes a last-known-good snapshot (`data.last-known-good.json`) before any migration/normalization writes back, and imports write a pre-import safety file (`data.pre-import.json`) next to `data.json`.
- **Safe import**: import by pasting JSON or choosing a `.json` file. Only version-1 backup objects with `settings` and a valid `state` (`dayKey`, `tower`, `pool`, `history` arrays and real calendar date) are accepted — `{}` and `[]` are rejected without touching current data. Candidate data is persisted before replacing live state, with Undo available to restore pre-import state, and settings/sidebar views refreshed. Importing an older backup archives its completed blocks into history and brings its unfinished tasks into today's pool instead of dropping them.
- **Serialized saves**: every save is queued in order and snapshots are deep-copied at enqueue time. Routine saves also snapshot the heartbeat without shifting a running block's real start time; UI updates are not blocked on slow disk writes, and write failures show a throttled notice while keeping changes in memory.
- **Undo consistency**: deleting pool blocks, presets or planned blocks (including breaks) restores them at their original positions. Undo is valid on the same day; after midnight an expired Undo explains that it can no longer run instead of failing silently.

## Interface, accessibility and sidebars

- **Bilingual UI**: all settings names, descriptions, options, buttons, tooltips and notices use Chinese when Obsidian's language is Chinese and English otherwise (checked automatically for missing/unused keys and placeholders).
- **Tooltips and keyboard access**: controls in the tower view show **only one** tooltip — the custom white hover card after ~0.9s (also opened when tabbing onto controls). Elements are no longer given `aria-label` because Obsidian turns `aria-label` into a second native dark tooltip; screen-reader names use a visually hidden `aria-labelledby` span instead. In the Statistics view, chart bars and the day-detail close button use Obsidian's native tooltip once (no custom white tooltip there, so no duplication either). Hovering a child button inside a block or pool card shows only that button's tooltip, not the parent card's details. Icon buttons use Lucide icons with accessible names. Tower blocks and chart bars are keyboard focusable (`Enter`/`Space` to select). The status bar chip opens the main tower on click or Enter/Space. `prefers-reduced-motion` disables non-essential animations and transitions.
- **Responsive & sidebar view**: three columns on wide layouts; narrow layouts stack tower above quadrants without nested scroll traps (only the outer view scrolls). `Show time tower in the right sidebar` reuses the same view class. Turning it off detaches **only right-sidebar copies** — popout windows and other panes are never closed. Closing the sidebar copy manually turns the setting switch off to match.

## Development and tests

```powershell
npm install
npm run build
npm run lint          # includes manifest.json and LICENSE
npm run check:i18n
npm test              # 53 unit tests
npm run check         # all of the above
```

Maintainer-local Obsidian UI smoke harness (paths and companion plugins default to the maintainer's test setup; override parameters for other machines):

```powershell
# Parameters: -VaultPath, -Port, -ProfileRoot, -SkipDeploy
# Script enables faketime together with companion fakecard/fakelink plugins in the test vault.
.\scripts\test-obsidian.ps1
# ... drive and assert UI via CDP on port 9222 ...
.\scripts\test-obsidian-cleanup.ps1 -Port 9222 -CloseWindow
```

## Documentation and releasing

- User docs: `README.md` (English) and `README.zh-CN.md` (Chinese).
- In-app What's New: `src/whatsNew.en.ts` and `src/whatsNew.zh-CN.ts`, selected automatically by Obsidian language through `src/whatsNew.ts`. Updates appear as a non-modal Notice with a button (no startup modal stealing focus).
- Per-release notes: `RELEASE_NOTES.md` (English) and `RELEASE_NOTES.zh-CN.md` (Chinese), both starting with `# <version>`.
- Version sync: run `npm version patch|minor|major --no-git-tag-version` (or `release.ps1`), whose lifecycle script updates `manifest.json`, `versions.json` and `WHATS_NEW_VERSION`. `scripts/verify-release.mjs <version>` verifies tag, manifest, package, versions map, What's New and release-note headings.
- GitHub Actions Release runs on pushed tags, verifies metadata and runs full `npm run check` before attaching `main.js`, `manifest.json` and `styles.css`. Obsidian Community directory submissions are managed at https://community.obsidian.md (initial submission is reviewed once; later updates are read from GitHub Releases).

## License

MIT © 2026 godfatherlg. See [LICENSE](LICENSE).
