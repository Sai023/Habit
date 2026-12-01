// geometry.js — the shapes the v2 charts are made of, as numbers.
//
// Every v2 chart is a thin renderer over one of these: the day dial, the meters, race lanes, the
// you-vs-a-friend dot pairs, columns against a budget line, and the trend line. The renderer draws;
// this decides where things go. Pure and DOM-free, so the geometry is tested on Node rather than
// eyeballed in a WebView, which is where every past chart bug was found (see history.js).
//
// Conventions: angles in radians, 0 at three o'clock, increasing clockwise (SVG's y runs down).
// Marks follow the chart rules in RULES.md: bars at most 24px thick with a 4px rounded data end and
// a square base, so nothing here returns a bar wider than that.

export const TAU = Math.PI * 2;
export const TOP = -Math.PI / 2;

/** The widest a bar or column may be, whatever space it is given. */
export const BAR_MAX = 24;

const round2 = (n) => Math.round(n * 100) / 100;
const clamp01 = (n) => (Number.isFinite(n) ? Math.max(0, Math.min(1, n)) : 0);

/** The point at angle [a] on a circle of radius [r] around ([cx], [cy]). */
export function polar(cx, cy, r, a) {
  return [round2(cx + r * Math.cos(a)), round2(cy + r * Math.sin(a))];
}

/**
 * An annular sector, as an SVG path: the ring between [rInner] and [rOuter] from [a0] to [a1].
 * Empty for a zero or negative sweep, so a segment with nothing earned draws nothing rather than
 * a sliver.
 */
export function arcPath(cx, cy, rOuter, rInner, a0, a1) {
  const sweep = a1 - a0;
  if (!(sweep > 0)) return "";
  // A full circle cannot be one arc command; split it in two halves.
  if (sweep >= TAU - 1e-9) {
    const mid = a0 + Math.PI;
    return arcPath(cx, cy, rOuter, rInner, a0, mid) + " " + arcPath(cx, cy, rOuter, rInner, mid, a0 + TAU);
  }
  const large = sweep > Math.PI ? 1 : 0;
  const [ox0, oy0] = polar(cx, cy, rOuter, a0);
  const [ox1, oy1] = polar(cx, cy, rOuter, a1);
  const [ix1, iy1] = polar(cx, cy, rInner, a1);
  const [ix0, iy0] = polar(cx, cy, rInner, a0);
  return `M ${ox0} ${oy0} A ${rOuter} ${rOuter} 0 ${large} 1 ${ox1} ${oy1} `
    + `L ${ix1} ${iy1} A ${rInner} ${rInner} 0 ${large} 0 ${ix0} ${iy0} Z`;
}

/**
 * The day dial: one segment per part, sized by its weight, with a gap between neighbours.
 *
 * [parts] are `{ key, weight, fraction, extra }` — weight is what the part is worth, fraction how
 * much of it is earned (0..1), and `extra`, in the same units as weight, what it earned past that
 * for others. Each segment comes back with its track (`a0`..`a1`), how far its fill reaches
 * (`fillTo`) and, where it has an extra, the arc for it centred under the segment
 * (`extraFrom`..`extraTo`, else null): as long as the same points on the ring, never longer than
 * the segment. Parts worth nothing get no segment. The gaps come out of the circle before it is
 * shared, so a part's arc is always in proportion to its weight.
 */
export function dialSegments(parts, { gap = (3.2 * Math.PI) / 180, start = TOP } = {}) {
  const live = (parts || []).filter((p) => p && p.weight > 0);
  if (!live.length) return [];
  const total = live.reduce((s, p) => s + p.weight, 0);
  const usable = TAU - gap * live.length;
  const out = [];
  let a = start + gap / 2;
  for (const p of live) {
    const sweep = (usable * p.weight) / total;
    const extra = Math.min(sweep, (usable * Math.max(0, p.extra || 0)) / total);
    const mid = a + sweep / 2;
    out.push({
      ...p, a0: a, a1: a + sweep, fillTo: a + sweep * clamp01(p.fraction),
      extraFrom: extra > 0 ? mid - extra / 2 : null,
      extraTo: extra > 0 ? mid + extra / 2 : null,
    });
    a += sweep + gap;
  }
  return out;
}

/** How full a meter is: [value] of [max], clamped to 0..1. A zero or missing max is empty. */
export function meterFill(value, max) {
  return max > 0 ? clamp01(value / max) : 0;
}

/**
 * A clean top for an axis: 1, 2, 2.5 or 5 times a power of ten, at or above [n]. Zero for nothing
 * to draw, so a chart of zeros has an honest flat line rather than a scale invented for it.
 */
export function niceMax(n) {
  if (!(n > 0)) return 0;
  const p = Math.pow(10, Math.floor(Math.log10(n)));
  for (const m of [1, 2, 2.5, 5, 10]) if (n <= m * p + 1e-9) return round2(m * p);
  return round2(10 * p);
}

/** Where [value] sits on a vertical axis [height] tall whose top is [max], measured from [top]. */
export function yOf(value, max, height, top = 0) {
  return round2(top + height - height * meterFill(value, max));
}

/**
 * Columns, one per value, each centred in an equal slot across [width], never wider than BAR_MAX,
 * growing up from a baseline at [top] + [height]. `max` defaults to a nice top over the values.
 */
export function columns(values, { width, height, max = null, top = 0, barMax = BAR_MAX } = {}) {
  const list = values || [];
  const n = list.length;
  if (!n || !(width > 0)) return { bars: [], slot: 0, max: 0 };
  const scaleMax = max != null ? max : niceMax(Math.max(0, ...list.map((v) => v || 0)));
  const slot = width / n;
  const w = Math.min(barMax, Math.max(2, Math.floor(slot * 0.6)));
  const bars = list.map((v, i) => {
    const h = round2(height * meterFill(v || 0, scaleMax));
    return { i, value: v, x: round2(slot * i + (slot - w) / 2), y: round2(top + height - h), w, h };
  });
  return { bars, slot: round2(slot), max: scaleMax };
}

/**
 * A column's outline: a 4px rounded data end and a square base, the bar spec. A bar shorter than
 * its radius gets a radius it can hold, so a one-pixel day is still a bar and not a blob.
 */
export function columnPath(x, y, w, h, r = 4) {
  if (!(h > 0) || !(w > 0)) return "";
  const rr = Math.min(r, h, w / 2);
  return `M ${x} ${round2(y + h)} L ${x} ${round2(y + rr)} Q ${x} ${y} ${round2(x + rr)} ${y} `
    + `L ${round2(x + w - rr)} ${y} Q ${round2(x + w)} ${y} ${round2(x + w)} ${round2(y + rr)} `
    + `L ${round2(x + w)} ${round2(y + h)} Z`;
}

/** A polyline through [points] ([x, y] pairs), as an SVG path. */
export function linePath(points) {
  return (points || []).map(([x, y], i) => `${i ? "L" : "M"} ${round2(x)} ${round2(y)}`).join(" ");
}

/** The same line closed down to [baseY], for the faint area under a single trend. */
export function areaPath(points, baseY) {
  if (!points || !points.length) return "";
  const first = points[0];
  const last = points[points.length - 1];
  return `${linePath(points)} L ${round2(last[0])} ${round2(baseY)} L ${round2(first[0])} ${round2(baseY)} Z`;
}

/**
 * Race lanes: each row's points, and how far it could still reach, on one shared scale of
 * [width] for [max] points. `lead` is where the leader stands, drawn as one mark across every lane.
 */
export function laneGeometry(rows, { width, max }) {
  const x = (v) => round2(width * meterFill(v, max));
  const lead = Math.max(0, ...(rows || []).map((r) => r.points || 0));
  return {
    lead: x(lead),
    rows: (rows || []).map((r) => ({ ...r, x: x(r.points || 0), reachX: x(r.reachable != null ? r.reachable : r.points || 0) })),
  };
}

/**
 * Two people on one 0..1 track: where each dot sits, and the connector between them. `same` when
 * they are close enough that two dots would overlap, so the renderer draws one shared mark.
 */
export function dotPair(a, b, width, { overlap = 8 } = {}) {
  const xa = round2(width * clamp01(a));
  const xb = round2(width * clamp01(b));
  return { xa, xb, lo: Math.min(xa, xb), hi: Math.max(xa, xb), same: Math.abs(xa - xb) < overlap };
}
