/** English What's New entries for the current release. */
export const WHATS_NEW_EN: string[] = [
    'Replaced the confusing overtime "Pause, do later" option with "Plan more time…": clicking it opens a dialog asking how many minutes you plan to spend next (empty input; you type the minutes). The current segment ends at the click moment and is saved as done, then a fresh block for the same task (same title, quadrant and linked note) with exactly your entered minutes is created at the top of the reserved queue, ready to start next. Cancel keeps the timer running. The old automatic end-of-queue continuation and default-duration estimate are removed.',
    'Overtime breaks now show only Complete current and Give 5 more min; the same-task follow-up option is for focus blocks.',
    'Marketplace lint fix: the accessibility helper now creates its hidden screen-reader label span with Obsidian\'s createSpan helper instead of document.createElement.',
    'Plugin id and name remain "faketime".',
];
