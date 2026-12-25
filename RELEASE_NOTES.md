# 0.3.9

- **Visual break suggestions**: all recorded focus work counts regardless of quadrant or task (including parallel handling and backfills); pauses and idle time do not. After the configured minutes (default 25), the Short break or Long break button turns red — no sound or pop-up. Every Nth suggestion (default 3) suggests a long break instead, and taking a long break restarts the cycle.
- **Space no longer exits parallel handling**: pressing Space during parallel handling shows a hint instead of settling the segment; use "Done for now, go back" or "Finish completely, go back".
- **Pause/resume continuations keep their preset number**: splitting a numbered preset task no longer renames its remainder (e.g. 错题十 → 错题十一); all segments of the same instance share one number.
- **Undo stack**: Ctrl/Cmd+Z and a header button undo the last actions (up to 8 in-session steps; no cross-midnight undo).
- **Compact status bar score chip**: shows only today's score with the daily mixed color, narrower and with a hover tooltip.
