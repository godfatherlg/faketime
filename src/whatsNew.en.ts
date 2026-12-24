/** English What's New entries for the current release. */
export const WHATS_NEW_EN: string[] = [
    'Main tower rebuilt as aligned building blocks: every block shares the same left/right edges, one task = one color with a continuous same-color spine, solid below the "now" line and semi-transparent above it (splitting precisely at the line for a current block that crosses it).',
    'Normal tasks grow from a left pole to the right, parallel tasks mirror from a right pole to the left, and independent tasks sit between the two poles; teeth meet the opposite pole flush with no ragged steps, and a completed parallel task drops its right pole so every right edge aligns.',
    'No rounded corners, grid or heavy decorations; hovering anywhere highlights the whole task card while the tooltip still shows only the segment under the cursor.',
    'Parallel tasks get a stable lane until they complete, keeping their multi-session segments in one continuous card; completed blocks can be deleted (with undo); any weight 0–1 is editable; tiny segments hide text and can be ignored via Settings (default 5 min).',
    'Reloading keeps the same current block and continues its elapsed time; "No reserved time yet" moves below the urgent bar. Plugin id and name remain "faketime".',
];
