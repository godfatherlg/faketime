/** English What's New entries for the current release. */
export const WHATS_NEW_EN: string[] = [
    'Midnight no longer force-closes the day: a running task keeps timing across midnight, and on completion the day refreshes before autoStartNext picks up the next task on the new day.',
    'Midnight refresh archives only completed work and keeps reserved/pool/parallel items in place. Dropping a card onto a blank gap backfills it as a done block; very short filtered fragments no longer leave white holes.',
    'Fixed a blank gap when reloading the plugin during parallel handling, and overtime interruption now asks how many minutes to record without spawning a future reserved remainder.',
    'CSS !important warnings cleared and the tower is centered symmetrically. Plugin id and name remain "faketime".',
];
