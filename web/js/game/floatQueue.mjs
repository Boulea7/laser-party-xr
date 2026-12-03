// js/game/floatQueue.mjs — pure queue policy for HUD score popups.
//
// The DOM layer (ui.js) owns elements and timers; this module owns the
// presentation rules from the QA review:
//   * at most MAX_ROWS popups are live at the same time (hard cap);
//   * same-kind bursts inside MERGE_MS aggregate into one row
//     ("擦弹 ×3 +270") instead of stacking ghosted copies;
//   * every row has one fixed lifetime, so hold/fade timing is unified.
//
// No DOM / timer / performance dependency: `now` is injected so the policy
// is fully unit-testable under node --test.

export const FLOAT_MAX_ROWS = 3;
export const FLOAT_MERGE_MS = 750; // sliding aggregation window per kind
export const FLOAT_LIFE_MS = 1150; // unified hold before the fade-out class
export const FLOAT_FADE_MS = 280; // CSS fade duration (keep in sync with hud.css)

const POINTS_RE = /[+＋]\s*(\d+)/;
const STRIP_POINTS_RE = /\s*[+＋]\s*\d+.*$/;

export function extractPoints(text) {
  const m = String(text ?? '').match(POINTS_RE);
  return m ? Number(m[1]) || 0 : 0;
}

export function stripPoints(text) {
  return String(text ?? '').replace(STRIP_POINTS_RE, '').trim();
}

// Compact aggregated label: "擦弹 ×3 +270"; a lone event keeps its original
// shape ("擦弹 +90"). Non-point rows (e.g. combo milestones) only get a count.
// A base ending in a terminal CJK/ASCII exclamation or question mark already
// carries its own side bearing; the usual ASCII space before the count would
// leave an awkward gap ("极限擦弹！ ×2"), so the separator is omitted then.
const COUNT_SEP_RE = /[！!？?]$/;

export function formatFloatRow(label, count, points) {
  const base = String(label ?? '').trim();
  if (count > 1) {
    const sep = COUNT_SEP_RE.test(base) ? '' : ' ';
    return points > 0 ? `${base}${sep}×${count} +${points}` : `${base}${sep}×${count}`;
  }
  return points > 0 ? `${base} +${points}` : base;
}

/**
 * Registry + merge/cap policy. Rows are plain records; the UI maps each row
 * to a DOM element. A row moves to state 'out' when its unified hold elapses
 * (the UI starts the CSS fade) and is removed from the registry after the fade.
 */
export class FloatQueue {
  constructor({ maxRows = FLOAT_MAX_ROWS, mergeMs = FLOAT_MERGE_MS } = {}) {
    this.maxRows = maxRows;
    this.mergeMs = mergeMs;
    this.rows = [];
  }

  /**
   * Ingest one popup request.
   * @param {{key?:string, cls?:string, text?:string, label?:string, points?:number}} entry
   * @param {number} now monotonic ms
   * @returns {{action:'merge', row:object, text:string} |
   *           {action:'add', row:object, text:string, evicted:object[]}}
   */
  push(entry, now) {
    const key = String(entry.key ?? entry.cls ?? 'score');
    const points = entry.points ?? extractPoints(entry.text);
    const label = entry.label ?? stripPoints(entry.text ?? '');

    const existing = this.rows.find((r) => r.key === key && r.state === 'live');
    if (existing && now - existing.lastMerge <= this.mergeMs && now - existing.born < FLOAT_LIFE_MS) {
      existing.count += 1;
      existing.points += points;
      existing.lastMerge = now;
      return { action: 'merge', row: existing, text: formatFloatRow(existing.label, existing.count, existing.points) };
    }

    const row = {
      key, label, count: 1, points,
      born: now, lastMerge: now,
      deadline: now + FLOAT_LIFE_MS,
      state: 'live',
    };
    this.rows.push(row);

    // Hard cap on rows still in the registry (including rows fading out):
    // the oldest row is evicted immediately so the screen never shows > max.
    const evicted = [];
    while (this.rows.length > this.maxRows) evicted.push(this.rows.shift());
    return { action: 'add', row, text: formatFloatRow(label, 1, points), evicted };
  }

  // Rows whose unified hold time has elapsed. The UI applies the out class.
  dueRows(now) {
    return this.rows.filter((r) => r.state === 'live' && now >= r.deadline);
  }

  markOut(row) {
    if (row && row.state === 'live') row.state = 'out';
  }

  // Remove by identity (a key can recur across generations after a fade).
  remove(row) {
    const i = this.rows.indexOf(row);
    if (i >= 0) return this.rows.splice(i, 1)[0];
    return null;
  }

  clear() { this.rows.length = 0; }
}
