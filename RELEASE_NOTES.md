# 0.3.2

- **Fixed duplicate black + white tooltips**:
  - Obsidian automatically turns `aria-label` into its native dark tooltip; our custom hints use `data-tip` for a white tooltip, so giving controls both produced two tooltip groups at once.
  - Removed `aria-label` from every control with custom hints (icon buttons, break buttons, tower nav, pool/task buttons, block and preset shelf). Screen-reader names now come from visually hidden `aria-labelledby` spans (`src/a11y.ts` + `.faketime-sr-only`), which Obsidian's native tooltip does not trigger (verified in Obsidian 1.16.2).
  - Removed the render-time loop that auto-filled `aria-label` from `data-tip` for every hint element.
  - Fixed parent/child precedence: hovering a child button inside a tower block or pool card now shows only that button's hint, not the parent card's details on top.
  - Statistics view now uses a single Obsidian native tooltip for chart bars and the day-detail close button (no browser `title` plus Obsidian tooltip duplication).
- **New setting: "Show estimated times on reserved blocks" (default off)**:
  - Added `showPlannedTimes` (Settings → Timeline / appearance group) defaulting to `false`; strict boolean normalization keeps it off unless explicitly enabled.
  - When enabled, every not-yet-done reserved block on the tower shows its estimated start–end clock times (e.g. `14:00–14:25`) beside its title, updates live each second as the running block advances, includes the time in its accessible name, and stays readable on compact/short planned blocks instead of being hidden.
  - Tooltip/detail estimated times remain available regardless of this display toggle.
- **Clarified the overtime "Pause, do later" option** (was "Move to later"):
  - Renamed the button to `Pause, do later` / `暂停，稍后再做` and rewrote the tooltip/notice to make the behavior clear: it pauses the current task now, banks elapsed time as a completed segment on the tower, and puts the unfinished continuation (remaining estimate, or the default new-block minutes when overtime) at the **end** of the reserved queue so it resumes after the tasks ahead. It does not merge tasks together.
- Plugin id and name remain `faketime`.
