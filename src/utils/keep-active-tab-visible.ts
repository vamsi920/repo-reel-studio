/**
 * Ref for a horizontally scrolling tab row that keeps its active tab visible.
 * On a phone the later tabs start off screen, so opening their page directly
 * showed a row with no tab selected. Moves only the row, never the page.
 *
 * It watches the attributes that mark the active tab, because a layout route
 * is not re-rendered when one of its links becomes active.
 */
export function keepActiveTabVisible(row: HTMLElement | null) {
  if (!row) return undefined;

  const reveal = () => {
    const active = row.querySelector<HTMLElement>(
      '[aria-current="page"], [aria-selected="true"]',
    );
    if (!active) return;
    const start = active.offsetLeft - row.offsetLeft;
    const end = start + active.offsetWidth;
    if (start >= row.scrollLeft && end <= row.scrollLeft + row.clientWidth)
      return;
    // eslint-disable-next-line no-param-reassign -- scrolling the row is the point
    row.scrollLeft = Math.max(
      0,
      start - (row.clientWidth - active.offsetWidth) / 2,
    );
  };

  reveal();
  const observer = new MutationObserver(reveal);
  observer.observe(row, {
    subtree: true,
    attributes: true,
    attributeFilter: ["aria-current", "aria-selected"],
  });
  return () => observer.disconnect();
}
