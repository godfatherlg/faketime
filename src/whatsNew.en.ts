/** English What's New entries for the current release. */
export const WHATS_NEW_EN: string[] = [
    'Fixed duplicate hover tooltips (one dark native tooltip + one white custom tooltip): controls with custom hints no longer carry aria-label (screen-reader names use hidden aria-labelledby spans), the automatic aria-label fill was removed, and child buttons inside blocks/pool cards no longer trigger the parent card tooltip. The Statistics view also uses a single native tooltip for bars and the close button.',
    'Added a Settings toggle "Show estimated times on reserved blocks", off by default: when enabled, every not-yet-done reserved block on the tower shows its estimated start–end clock times beside its title (e.g. 14:00–14:25), updating live while the current block runs and staying readable on short compact blocks.',
    'Clarified the overtime option previously called "Move to later": it is now "Pause, do later" with a tooltip explaining that elapsed time is banked as a done segment and the unfinished continuation is placed at the end of the reserved queue (overtime estimates using the default new-block minutes). Its toast message was updated to match.',
    'Plugin id and name remain "faketime".',
];
