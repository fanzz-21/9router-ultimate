// Pure window maths for long lists that render a prefix of the data and grow it
// with a "Load more" / "Show more" button. Used by the provider connections list
// and the Import from /models picker. The data itself is never sliced here, so
// selection, bulk actions and totals keep working on the full list.

export const WINDOW_PAGE_SIZE = 100;

function toCount(value) {
  const n = Math.floor(Number(value));
  return Number.isFinite(n) && n > 0 ? n : 0;
}

/**
 * Describe the window over `total` rows when `shown` rows are requested.
 * `shown` may exceed `total` (the list shrank): visibleCount is clamped.
 * nextShown is the value to store when the user asks for the next batch.
 */
export function sliceWindow(total, shown = WINDOW_PAGE_SIZE, step = WINDOW_PAGE_SIZE) {
  const count = toCount(total);
  const size = toCount(step) || WINDOW_PAGE_SIZE;
  const visibleCount = Math.min(toCount(shown), count);
  const remaining = count - visibleCount;
  return {
    visibleCount,
    hasMore: remaining > 0,
    remaining,
    total: count,
    nextShown: Math.min(count, visibleCount + size),
  };
}

/**
 * Smallest window (in whole steps) that renders the row at `index`, never
 * smaller than `shown`. Returns `shown` unchanged when the row is already
 * visible or the index is unknown (-1).
 */
export function windowToShowIndex(shown, index, step = WINDOW_PAGE_SIZE) {
  const current = toCount(shown);
  if (!Number.isInteger(index) || index < 0 || index < current) return current;
  const size = toCount(step) || WINDOW_PAGE_SIZE;
  return Math.ceil((index + 1) / size) * size;
}
