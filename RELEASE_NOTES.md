# 0.3.0

## Safety and correctness

- **Real timestamps and sleep protection**: running segments keep their actual start timestamp (no longer reconstructed as `now - elapsedSec` after reload). Work spanning midnight is cut at local midnight; laptop sleep or ≥2-minute heartbeat gaps are cut at the last tick so unrecorded/away time stays blank, with optional resume of the remaining focus estimate.
- **Safe imports**: `{}` and `[]` and invalid dates/versions are rejected before touching state. Valid backups are normalized, written to disk first, and then swapped in; failures preserve current data and report a save error rather than "invalid JSON". Includes a pre-import safety file (`data.pre-import.json`), Undo toast, a startup `data.last-known-good.json` backup, and a file picker alongside paste.
- **Serialized saves & lossless normalization**: all `saveData` writes go through a single queue, with in-memory UI updated regardless of disk latency. Duplicate block/preset IDs are deduplicated and surplus `current` blocks become planned tasks instead of being silently dropped. History dates are validated and deduplicated; backward system-clock changes never clear the board; duplicate-day imports never delete pending tasks (unfinished items are carried into today's pool).
- **Midnight cut + carry-over offer**: the board still clears at midnight by design, with completed work archived at midnight. Unfinished pool items, reserved focus blocks and current focus remainders are kept in a next-day review banner (`Bring into today` / `Ignore`) or command instead of disappearing.
- **Fixed interaction bugs**: self-drop of a planned block is a no-op (no longer jumps to the end); pausing a break for <1s commits cleanly without a ghost block; pausing a break no longer promises a focus-style remainder; overtime `Move to later` really queues a continuation at the end; break-spacing hints report both failing sides separately; planned break drag-to-quadrant no longer deletes it silently (delete has Undo); `+5m` is additive; editing only a title no longer rounds remaining duration.

## New features

- **Vault daily journal**: write today's summary, timeline and quadrant backlog to `YYYY-MM-DD.md` in a configurable folder (default `faketime`) via command or settings, with optional auto-save before midnight rollover. Uses `<!-- faketime:begin/end -->` managed markers so existing user text is preserved.
- **Linked notes**: optional vault note path / wikilink on blocks (`Projects/Plan.md` or `[[Note]]`), with open buttons on pool cards, the current card and the detail row, plus `[[note]]` links in exported Markdown and journal notes.
- **Pool ordering & keyboard flow**: drag pool cards within a quadrant with insertion feedback or use ↑/↓ buttons (touch-friendly); new commands `Start or pause focus`, `Complete current and start next`, `Quick add and start now` (no default hotkeys). Plain Add is now the default CTA and Enter action so Enter never starts a timer by surprise.
- **Convenience controls**: `+5m` button available while a block runs (not only in overtime); per-break duration editor for planned breaks; new-event default quadrant is Important, not urgent (q2); Undo restores deleted items to their original position and is consistent across midnight; preset manager refreshes after Undo.

## Views, stats, accessibility and visuals

- **Stable rendering & scrolling**: block selection only updates selection classes and detail; routine re-renders preserve scroll position even when `autoFollowNow` is off; auto-follow respects an interval-long manual-scroll grace period. The detail DOM is rebuilt only when its structure changes; buttons keep focus. Tooltips compute fresh schedule values on hover, and per-tick block lookups use a map.
- **Adaptive timeline & DST-safe ruler**: `Timeline range` setting chooses Around activity (default) or Full 24 hours; half-hour local-minute tick generation handles 23h/25h DST days and labels day offsets as `+1d` / `-1d`. The `now` clock label moves into the left hour gutter so it never covers block text. `is-slab`/`is-tiny`/`is-compact` classes stay consistent as blocks grow, and current blocks are no longer marked draggable without a handler.
- **Colors & contrast**: `Color of finished blocks` option switches between Daily blend (default) and By quadrant color; breaks get a distinct teal-slate color and diagonal hatch instead of matching q4 grey; foreground text colors are chosen with WCAG contrast ratios. Presets button uses a clear icon and label; preset modal wraps cleanly and labels inputs.
- **Statistics**: daily cards are labeled with their scope (`Today score`, `Today focus`, etc.); streaks are no longer capped at 90 days; historical bars recompute from stored blocks with current scores/colors so bars, tooltips and detail rows agree; `q2` score 0 cleanly disables the target line and streak (and zero-score focus days no longer show "No data yet"); the Reserved card updates live; per-bar click does not replay bar-height animations; mix percentages round to exactly 100%; dates include localized weekdays; old (>400 days) block-detail trimming is explained in place.
- **Accessibility & sidebars**: icon buttons get `aria-label` and Lucide icons, tooltips also open on keyboard focus, blocks and chart bars support Tab + Enter/Space, the status chip is keyboard operable, and reduced-motion covers animations/transitions. Only right-sidebar leaves are managed by `sidebarView` (popouts and other panes are never detached); closing a sidebar copy manually updates the setting switch.

## Tooling and marketplace readiness

- Minimum app version raised to **1.13.1** and `obsidian` dev dependency pinned exactly to `1.13.1` (`versions.json` maps 0.3.0 to 1.13.1; older entries unchanged).
- `npm run lint` now checks `manifest.json` and `LICENSE` (they pass). Package lock resolved URLs point to `registry.npmjs.org`.
- `version-bump.mjs` automatically syncs `WHATS_NEW_VERSION` alongside `manifest.json`, `package.json` and `versions.json`. The Release workflow verifies tag == version across all files, requires English + Chinese release-note headings, and runs full `npm run check` before creating a release. `release.ps1` runs full checks and metadata verification.
- What's New no longer auto-opens a modal 1.5s after startup; it shows a dismissible Notice with a button, and lists only current-release changes. i18n checker now validates ternary literal keys, unused keys, duplicate keys and placeholder parity (241 strings clean).
- Test cleanup script now requires both the test profile and exact CDP port to match so sibling test instances are never killed.

> Plugin `id` and `name` remain unchanged (`faketime`).
