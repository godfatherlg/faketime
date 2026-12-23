# 0.3.1

- **Fix marketplace type-aware lint warnings** (`statsView.ts` lines 22–24):
  - Removed `moment` usage from both `src/statsView.ts` and `src/i18n.ts` and replaced it with a pure, strongly typed `formatDayLabel` helper in `src/timing.ts` (native `Date` + explicit English/Chinese month and weekday tables). This eliminates `no-unsafe-assignment`, `no-unsafe-call`, `no-unsafe-member-access`, and `no-unsafe-return` warnings caused by cross-environment `moment` typing in marketplace review.
  - Enabled all four `@typescript-eslint/no-unsafe-*` rules in `eslint.config.mjs` and verified zero violations across `main.ts` and `src/`.
- **Clicking a break starts it immediately**:
  - Short break / Long break buttons in the header palette now start the break right away instead of inserting a planned break that still needs Start.
  - Any currently running block is paused first using standard pause rules: a focus block's elapsed work is locked as a completed segment with real timestamps, and its remainder stays **first on the tower** in its original quadrant colour (with its done shadow), ready to resume when the break ends. A running break is ended and replaced cleanly.
  - Palette tooltips updated to `Start short break/long break now...`. Break commands (`insert-short-break` / `insert-long-break`, same IDs so existing hotkeys are preserved) are renamed `Start short break` / `Start long break` (`开始短休息` / `开始长休息`) and also start the break immediately.
  - Queue-spacing cooldown checks for immediate breaks use actual focus minutes worked so far on the lower side and queued focus minutes until the next break on the upper side; buttons update live each second and grey out with clear missing-minute explanations. Added double-click in-flight protection and sleep-gap settlement before starting a break.
  - The `Auto-insert short break after completing a focus block` setting intentionally continues to insert a *planned* break; planned break duration editing also remains available.
- **Daily preset block numbering with automatic gap compaction**:
  - Each block added from a preset — by clicking its preset chip, dragging to a quadrant, or dragging to the tower — gets a Chinese-numeral suffix in its preset-name series: `工作一`, `工作二`, `工作三` (also `十`, `十一`, …). Different presets count independently (`阅读一`, `工作一`). Manual `New event` items are not auto-numbered.
  - Counters are scoped to today's board and quadrant pool, so numbering resets to `一` on a new day. Carry-over items brought into a new day are appended to same-name series without collisions, and archived history titles are never rewritten.
  - Deleting from pool or planned tower (or manually renaming a numbered item to a custom title, which detaches it from the series) immediately compacts remaining numbers to 1..N by creation order across both pool and tower, with no gaps. Undo restores the exact original rank and numbering. Import normalization also compacts today's series while leaving archived history untouched.
- Plugin `id` and `name` remain unchanged (`faketime`).
