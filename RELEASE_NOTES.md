# 0.3.3

- **Replaced the confusing overtime "Pause, do later" with concrete "Plan more time…"**:
  - Clicking the overtime option on a focus block now opens a dialog `Plan more time for "{title}"` with an empty minutes field (no assumed default duration) and a short explanation.
  - After you enter the minutes and confirm, the current segment ends at the moment you clicked (elapsed time is locked as a done segment with real timestamps), and a new block for the **same task** (same title, quadrant and linked note) with exactly your entered minutes is added at the **top of the reserved queue** (first planned block, ready to start next). It does not auto-start and does not guess the duration.
  - Cancel closes the dialog and keeps the current timer running untouched. If the running task changed or the day rolled over while the dialog was open, nothing is mutated and an explanation is shown.
  - Removed the old `deferCurrent` / "put continuation at the end of queue with default new-block estimate" behavior, its code path, strings, tests and docs. Overtime breaks only show Complete current and Give 5 more min.
  - Added `planExtraBlock` engine logic (validates 1–1440 minutes, only running focus blocks, keeps the same block title stable rather than re-numbering preset series) with unit tests covering overtime completion, queue-front insertion, existing reservations order, validation, break rejection and preset-instance title stability.
- **Fixed marketplace lint warning `obsidianmd/prefer-create-el`**:
  - `src/a11y.ts` now creates its visually hidden screen-reader label span with Obsidian's `el.createSpan({ cls, text })` helper instead of `document.createElement`.
  - Screen-reader `aria-labelledby` names remain intact and Obsidian's native dark tooltip still stays silent (single white custom tooltip preserved).
- Plugin id and name remain `faketime`.
