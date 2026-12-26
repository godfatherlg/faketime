/** English What's New entries for the current release. */
export const WHATS_NEW_EN: string[] = [
    'ColorBrewer quadrant ramps (Reds / Oranges / Purples / Blues): each block picks its shade linearly by its own weight; blank and daily time use Greys light gray-white #d9d9d9, and preset instances inherit their preset weight so colors stay consistent.',
    'Proportional day-color mix: S = Σ minutes × (weight − 0.3) maps strictly linearly onto the RdBu diverging ramp, with 0.3 contributing zero and Q4 actively reversing the blend.',
    'Quadrant first, weight second: choose the quadrant, then enter a weight inside its band (boundaries included); out-of-band input is refused and abnormal stored values fall back to the band midpoint.',
    'Six channel widths on both sides, quadrant-band focus switching, urgent-only parallel watches, unified Chinese numeral numbering, and a simplified overtime row with only "Plan more time…".',
];
