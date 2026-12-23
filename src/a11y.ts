let srLabelSeq = 0;

/**
 * Give an element a screen-reader name without using `aria-label`.
 * Obsidian shows its own dark tooltip for elements that carry `aria-label`,
 * which would duplicate our custom white `data-tip` tooltip. `aria-labelledby`
 * pointing at a visually hidden span is announced by screen readers but does
 * not trigger Obsidian's native tooltip.
 */
export function setAccessibleName(el: HTMLElement, text: string): void {
    const existingId = el.getAttribute('aria-labelledby');
    if (existingId) {
        const existing = el.ownerDocument.getElementById(existingId);
        if (existing && el.contains(existing)) {
            existing.setText(text);
            el.removeAttribute('aria-label');
            return;
        }
    }
    const span = el.ownerDocument.createElement('span');
    span.className = 'faketime-sr-only';
    span.id = `faketime-sr-${++srLabelSeq}`;
    span.setText(text);
    el.appendChild(span);
    el.removeAttribute('aria-label');
    el.setAttribute('aria-labelledby', span.id);
}
