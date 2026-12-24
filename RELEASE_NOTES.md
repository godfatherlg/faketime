# 0.3.5

- **Main tower rebuilt as aligned building blocks**:
  - Every block shares the same left/right column edges so the tower stacks cleanly like bricks; only truly unrecorded, unassigned time is left blank.
  - One task = one color, with a continuous accent pole (spine) in the same color; the pole is solid below the "now" line and semi-transparent above it, and splits precisely at the now line even for a current block that crosses it.
  - Normal main tasks (A) grow from a left pole to the right; parallel tasks (B) mirror from a right pole to the left; independent tasks (C) sit between the two poles. Teeth meet the opposite pole flush so there are no ragged steps, and when a parallel task completes its right pole is removed and all right edges align to the same line.
  - No rounded corners, no grid, no heavy ribbons or decorative dots; whole-card hover highlights the entire task (all segments + pole) while the hover tooltip still shows only the segment under the cursor.
- **Parallel lanes**: parallel tasks get a stable lane assigned when created (reused only after the previous unfinished parallel task completes), keeping their multi-session segments visible as one continuous card without crossing.
- **Completed-block deletion**: right-click a completed block (or use Delete in its edit dialog) to delete it as if no work was recorded, with undo.
- **Editable weights**: any weight 0–1 is accepted on cards and presets; a mistyped weight can always be corrected and always drives its own color.
- **Tiny segments**: very short bars no longer render text; new setting "Ignore very short completed segments" (default 5 min, 0–60, 0 = keep all) treats brief accidental segments as no record.
- **Empty-state hint**: "No reserved time yet" moves below the urgent bar at the top of the tower instead of floating in the middle.
- **Reload continuity**: reloading the plugin keeps the same current block and continues its elapsed time instead of settling it and starting a new count.
