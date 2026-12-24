# 0.3.7

- **Midnight no longer force-closes the day**: a running task keeps timing normally across midnight; the day refreshes only when nothing is being timed. On completion, the day refreshes *before* `autoStartNext` picks up the next task, so the next task starts on the new day and never blocks the rollover.
- **Midnight refresh keeps unfinished work**: only completed done blocks are archived into yesterday's history; reserved blocks, pool items and parallel watches stay in place for auto-start instead of being cleared into carry-over.
- **Blank-gap backfill**: dropping a card or preset onto an unrecorded gap records it after the fact as a done block sized to the drop point + card duration (with a dashed preview). Very short filtered fragments now attribute their time back to the main task they interrupted, so they never carve a white hole in its band.
- **Reload-safe open-ended parallel handling**: fixed a blank gap that appeared after reloading the plugin while a parallel handling segment was running — the segment's start and settlement now use real elapsed time instead of the reload timestamp.
- **Overtime confirmation fixes**: interrupting an overtime task now asks how many minutes to record before starting the requested card, and confirming a short duration no longer spawns a future reserved remainder.
- **CSS `!important` warnings cleared** and the tower column is centered symmetrically.
