# 0.3.6

- **Main tower rebuilt as continuous task shapes (comb interlocking)**:
  - Each task is now one continuous SVG outline (its connecting channel + all timed segments in a single path, no seams): the channel is the task's spine, each timed segment is a tooth growing from it.
  - Done tasks are solid; unfinished tasks use a pre-blended opaque tint (light, but `opacity = 1`), so colours cover rather than mix — no muddy overlap.
  - Undisturbed tasks stay a narrow base column; only interrupted tasks grow a channel and widen: normal tasks to the left, parallel tasks to the right, with each additional parallel task stepping one layer further out. Unfinished parallel tasks extend a light channel upward toward "now" to show they are still active. Earlier tasks render in front and cover later ones.
  - Hovering any segment or channel highlights the whole task outline and dims the rest; clicking selects the whole task, double-clicking edits it. Paused / unrecorded time is a light empty slot with the channel passing through. Decorative side curves are hidden and the column is centered symmetrically.
- **Right-click add-to-tower menu**: right-clicking a card or preset now offers explicit options — reserve / add as parallel and start / start now (interrupt current), with the parallel option shown only when eligible.
- **Backfill by dragging into blank gaps**: drop a card or preset onto an unrecorded gap to record it after the fact as a done block sized to the drop point + card duration, with a dashed preview; no need to type exact start/end times.
- **Pause & Space key**: removed the per-block pause button (kept one in the shared current-card controls); Space toggles pause/resume only while the tower view is active (main tab or selected sidebar).
- **Overtime confirmation on interrupt**: starting another card while the current one is overtime now asks how many minutes to record before interrupting (same as Pause), then starts the requested card — no longer silently settling the overtime block into a future/done segment.
- **Completed-block deletion**: right-click a done block (or use Delete in its edit dialog) to delete it as if no work was recorded, with undo.
- **Editable weights**: any weight 0–1 is accepted on cards and presets; a mistyped weight can always be corrected.
- **Tiny & very short segments**: very short bars hide text; new setting "Ignore very short completed segments" (default 5 min, 0–60, 0 = keep all) treats brief accidental segments as no record.
- **Parallel lanes & empty state**: parallel watches get a stable lane until complete; "No reserved time yet" moves below the urgent bar; CSS `!important` warnings cleared.
