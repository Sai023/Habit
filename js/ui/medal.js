// ui/medal.js — the struck medal, in six materials, plus the empty socket.
//
// The Figma components (Medal/Slate … Medal/Prism, Medal/Socket) drawn in SVG from the same recipe,
// so one medal is crisp at 40px in a row and at 210px in a moment, carries a live number, and
// costs no image files. Each is a bevelled hexagon with a metal edge under it for thickness, and
// every material is a visible step up from the last:
//
//   slate    grain                       gold     + rivets, rays and a glow
//   bronze   warm metal, grain           diamond  + cut facets, a table, sparkle
//   silver   polish, rivets              prism    + holographic facets, an orbit ring
//
// Rays, glow, orbit and sparkle only at hero sizes: at 40px they would spill over the next medal.
// Built with createElementNS throughout (no markup strings — see the ESLint no-unsanitized rule).

const NS = "http://www.w3.org/2000/svg";
let uid = 0;

/** [lightest … darkest], the emblem colour, the glow, and the rank that decides the effects. */
const MATS = {
  slate:   { s: ["#E3E9F5", "#A7B1C6", "#6F7A93", "#444D64", "#262C3D"], emb: "#232A3B", glow: null, rank: 0 },
  bronze:  { s: ["#FFE0C2", "#EDB27F", "#C97B3C", "#8A4C22", "#4E2A12"], emb: "#47250F", glow: null, rank: 1 },
  silver:  { s: ["#FFFFFF", "#E8EDF6", "#BAC4D4", "#7E889B", "#4A5263"], emb: "#3A4252", glow: null, rank: 2 },
  gold:    { s: ["#FFF7DA", "#FFDB80", "#F0B429", "#B07B10", "#6A4604"], emb: "#553602", glow: "#F0B429", rank: 3 },
  diamond: { s: ["#F2FFFC", "#A6F6E8", "#3EE0C4", "#1A9C86", "#0B4C42"], emb: "#FFFFFF", glow: "#3EE0C4", rank: 4 },
  prism:   { s: ["#FFFFFF", "#D7C8FF", "#8FD9FF", "#3EE0C4", "#2A1D5C"], emb: "#FFFFFF", glow: "#B18CFF", rank: 5 },
};
const HOLO = [[0, "#3EE0C4"], [0.25, "#5DB0FF"], [0.5, "#B18CFF"], [0.75, "#FF7EB6"], [1, "#3EE0C4"]];

/** The pictures, on the 24-unit grid the rest of the app's icons use. */
const EMBLEMS = {
  flame: [["path", { d: "M8.5 14.5A2.5 2.5 0 0 0 11 12c0-1.38-.5-2-1-3-1.07-2.14-.22-4.05 2-6 .5 2.5 2 4.9 4 6.5 2 1.6 3 3.5 3 5.5a7 7 0 1 1-14 0c0-1.15.43-2.29 1-3a2.5 2.5 0 0 0 2.5 2.5z" }]],
  steps: [["polyline", { points: "22 12 18 12 15 21 9 3 6 12 2 12" }]],
  sleep: [["path", { d: "M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z" }]],
  vape: [["path", { d: "M9.59 4.59A2 2 0 1 1 11 8H2" }], ["path", { d: "M12.59 19.41A2 2 0 1 0 14 16H2" }], ["path", { d: "M17.73 7.73A2.5 2.5 0 1 1 19.5 12H2" }]],
  phone: [["rect", { x: 6, y: 2, width: 12, height: 20, rx: 2.5 }], ["line", { x1: 11, y1: 18, x2: 13, y2: 18 }]],
  workouts: [["path", { d: "M6 7v10" }], ["path", { d: "M18 7v10" }], ["path", { d: "M3 10v4" }], ["path", { d: "M21 10v4" }], ["path", { d: "M6 12h12" }]],
  savings: [["ellipse", { cx: 12, cy: 6, rx: 7, ry: 3 }], ["path", { d: "M5 6v6c0 1.7 3.1 3 7 3s7-1.3 7-3V6" }], ["path", { d: "M5 12v6c0 1.7 3.1 3 7 3s7-1.3 7-3v-6" }]],
  check: [["polyline", { points: "20 6 9 17 4 12" }]],
};

function n(tag, attrs = {}, kids = []) {
  const e = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) if (v != null) e.setAttribute(k, String(v));
  for (const k of kids) if (k) e.append(k);
  return e;
}

const r2 = (x) => Math.round(x * 100) / 100;

/** A pointy-top hexagon's corners at [scale] of the 100-unit medal (88 wide, as Figma's polygon). */
function corners(scale, dy = 0) {
  const ry = 50 * scale;
  const rx = 44 * scale;
  const cx = 50;
  const cy = 50 + dy;
  return [[cx, cy - ry], [cx + rx, cy - ry / 2], [cx + rx, cy + ry / 2], [cx, cy + ry], [cx - rx, cy + ry / 2], [cx - rx, cy - ry / 2]];
}

/** The hexagon as a path, corners rounded by [r]. Starts on the top corner, runs clockwise. */
function hexPath(scale, r = 0, dy = 0) {
  const v = corners(scale, dy);
  if (!r) return "M " + v.map(([x, y]) => r2(x) + " " + r2(y)).join(" L ") + " Z";
  const k = v.length;
  const toward = (a, b, d) => {
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    return [a[0] + ((b[0] - a[0]) * d) / len, a[1] + ((b[1] - a[1]) * d) / len];
  };
  let d = "";
  for (let i = 0; i < k; i += 1) {
    const p = v[i];
    const a = toward(p, v[(i - 1 + k) % k], r);
    const b = toward(p, v[(i + 1) % k], r);
    d += (i ? " L " : "M ") + r2(a[0]) + " " + r2(a[1]) + " Q " + r2(p[0]) + " " + r2(p[1]) + " " + r2(b[0]) + " " + r2(b[1]);
  }
  return d + " Z";
}

function linear(id, stops, { x1 = 0, y1 = 0, x2 = 0, y2 = 1 } = {}) {
  return n("linearGradient", { id, x1, y1, x2, y2 },
    stops.map(([o, c, a = 1]) => n("stop", { offset: o, "stop-color": c, "stop-opacity": a })));
}
function radial(id, stops, { cx = 0.5, cy = 0.5, r = 0.5 } = {}) {
  return n("radialGradient", { id, cx, cy, r },
    stops.map(([o, c, a = 1]) => n("stop", { offset: o, "stop-color": c, "stop-opacity": a })));
}
const url = (id) => "url(#" + id + ")";

/** The emblem's strokes, centred, at 34% of the medal as in the components. */
function emblemGroup(name, color, width = 2.2) {
  const shapes = EMBLEMS[name] || EMBLEMS.check;
  const g = n("g", { transform: "translate(33 33) scale(" + r2(34 / 24) + ")", fill: "none", stroke: color, "stroke-width": width, "stroke-linecap": "round", "stroke-linejoin": "round" });
  for (const [tag, attrs] of shapes) g.append(n(tag, attrs));
  return g;
}

function starPath(cx, cy, outer, inner, points) {
  let d = "";
  for (let i = 0; i < points * 2; i += 1) {
    const a = -Math.PI / 2 + (i * Math.PI) / points;
    const rr = i % 2 ? inner : outer;
    d += (i ? " L " : "M ") + r2(cx + rr * Math.cos(a)) + " " + r2(cy + rr * Math.sin(a));
  }
  return d + " Z";
}

/** A four-point sparkle centred on (x, y). */
function sparkle(x, y, d) {
  return starPath(x, y, d / 2, d * 0.11, 4);
}

/**
 * One medal. [material] is a MATS key, or null for the empty socket.
 *
 *   size      px on screen (the drawing is 100 units square, plus the plaque)
 *   emblem    an EMBLEMS key, shown unless [number] is given
 *   number    a level for a crest
 *   plaque    the days ribbon under it ("20"), when it should carry one
 *   frac      on a socket, how far the run is towards it, drawn as a ring along its edge
 *   hero      the effects that only read large (rays, glow, orbit, sparkle)
 *   label     what a screen reader hears; without one it is decoration
 */
export function medal(material, { size = 48, emblem = "flame", number = null, plaque = null, frac = null, hero = false, label = "" } = {}) {
  const id = "md" + (++uid);
  const mat = material ? MATS[material] : null;
  const socket = !mat;
  const rank = mat ? mat.rank : 0;
  const s = mat ? mat.s : MATS.slate.s;
  const big = size >= 96 || hero;
  const textured = size >= 56;
  const height = plaque != null ? 116 : 104;

  const defs = n("defs");
  const svg = n("svg", {
    viewBox: "0 0 100 " + height, width: size, height: r2((size * height) / 100),
    class: "medal-svg", "aria-hidden": "true", focusable: "false",
  }, [defs]);

  // ---- behind the medal: rays, glow, orbit (gold and up, large only) ----
  if (!socket && big && rank >= 3) {
    if (rank >= 5) defs.append(linear(id + "holo", HOLO, { x1: 0, y1: 0, x2: 1, y2: 1 }));
    defs.append(radial(id + "rays", [[0, mat.glow, 0.9], [1, mat.glow, 0]]));
    svg.append(n("path", { d: starPath(50, 50, 80, 34, rank >= 5 ? 28 : 20), fill: rank >= 5 ? url(id + "holo") : url(id + "rays"), opacity: rank >= 5 ? 0.42 : 0.32 }));
    defs.append(n("filter", { id: id + "blur", x: "-50%", y: "-50%", width: "200%", height: "200%" }, [n("feGaussianBlur", { stdDeviation: 12 })]));
    svg.append(n("circle", { cx: 50, cy: 50, r: 46, fill: mat.glow, opacity: rank >= 5 ? 0.55 : 0.4, filter: url(id + "blur") }));
    if (rank >= 5) svg.append(n("circle", { cx: 50, cy: 50, r: 66, fill: "none", stroke: url(id + "holo"), "stroke-width": 1.4, opacity: 0.8 }));
  }

  const body = n("g");
  svg.append(body);

  if (socket) {
    // ---- the empty socket: sunk, a dashed ring, the emblem barely there ----
    defs.append(linear(id + "sock", [[0, "#060A1C"], [0.35, "#0C1230"], [1, "#121A3C"]]));
    body.append(n("path", { d: hexPath(1, 6), fill: url(id + "sock"), stroke: "#1A2246", "stroke-width": 1 }));
    body.append(n("path", { d: hexPath(0.8, 4), fill: "none", stroke: "#232C50", "stroke-width": 1.5, "stroke-dasharray": "3 5" }));
  } else {
    defs.append(n("filter", { id: id + "drop", x: "-30%", y: "-30%", width: "160%", height: "170%" },
      [n("feDropShadow", { dx: 0, dy: 5, stdDeviation: 4, "flood-color": "#000", "flood-opacity": 0.55 })]));
    body.setAttribute("filter", url(id + "drop"));

    // The metal edge: the same hexagon, darkest shade, set down a little. This is the thickness.
    body.append(n("path", { d: hexPath(1, 6, 3.5), fill: s[4] }));
    // The rim, catching the light from the top left.
    defs.append(linear(id + "rim", [[0, s[1]], [0.22, s[0]], [0.5, s[2]], [0.72, s[1]], [1, s[3]]], { x1: 0, y1: 0, x2: 1, y2: 1 }));
    body.append(n("path", { d: hexPath(1, 6), fill: url(id + "rim") }));

    // The bevel: six facets between the rim and the face, each lit by which way it faces.
    const outer = corners(0.9);
    const inner = corners(0.74);
    const lit = [s[1], s[2], s[3], s[2], s[1], s[0]]; // upper-right, right, lower-right, lower-left, left, upper-left
    for (let i = 0; i < 6; i += 1) {
      const j = (i + 1) % 6;
      const pts = [outer[i], outer[j], inner[j], inner[i]].map(([x, y]) => r2(x) + "," + r2(y)).join(" ");
      body.append(n("polygon", { points: pts, fill: lit[i] }));
    }

    if (rank >= 2) {
      defs.append(radial(id + "rivet", [[0, s[0]], [1, s[3]]], { cx: 0.35, cy: 0.3, r: 0.7 }));
      for (const [x, y] of corners(0.82)) body.append(n("circle", { cx: r2(x), cy: r2(y), r: 2.3, fill: url(id + "rivet") }));
    }

    if (rank >= 4) {
      // Cut crystal: six facets from the centre, a table on top, holographic on prism.
      const face = corners(0.74);
      const shades = rank >= 5 ? ["#3B2A7A", "#5A4BB0", "#8FD9FF", "#D7C8FF", "#7A6BD0", "#2A1D5C"] : [s[3], s[2], s[0], s[1], s[2], s[4]];
      for (let i = 0; i < 6; i += 1) {
        const gid = id + "f" + i;
        defs.append(linear(gid, [[0, shades[i]], [1, shades[(i + 3) % 6]]], { x1: 0, y1: 0, x2: 1, y2: 1 }));
        const a = face[i];
        const b = face[(i + 1) % 6];
        body.append(n("polygon", { points: "50,50 " + r2(a[0]) + "," + r2(a[1]) + " " + r2(b[0]) + "," + r2(b[1]), fill: url(gid) }));
      }
      defs.append(linear(id + "table", rank >= 5 ? [[0, "#FFFFFF"], [1, "#8FD9FF"]] : [[0, s[0]], [1, s[2]]], { x1: 0, y1: 0, x2: 1, y2: 1 }));
      body.append(n("path", { d: hexPath(0.74 * 0.48), fill: url(id + "table"), stroke: "#FFFFFF", "stroke-opacity": 0.6, "stroke-width": 0.6 }));
      if (rank >= 5) {
        if (!big) defs.append(linear(id + "holo", HOLO, { x1: 0, y1: 0, x2: 1, y2: 1 }));
        body.append(n("path", { d: hexPath(0.74), fill: url(id + "holo"), opacity: 0.5, style: "mix-blend-mode:screen" }));
      }
    } else {
      // A struck face, lit off-centre, with grain on the rougher metals.
      defs.append(radial(id + "face", [[0, s[0]], [0.35, s[1]], [0.75, s[2]], [1, s[3]]], { cx: 0.38, cy: 0.28, r: 0.85 }));
      body.append(n("path", { d: hexPath(0.74, 4), fill: url(id + "face") }));
      if (textured && rank <= 2) {
        const freq = rank === 0 ? 1.1 : rank === 1 ? 1.5 : 2.4;
        const alpha = rank === 2 ? "0.9 0 0 0 -0.45" : "1.3 0 0 0 -0.55";
        defs.append(n("filter", { id: id + "grain", x: 0, y: 0, width: 1, height: 1 }, [
          n("feTurbulence", { type: "fractalNoise", baseFrequency: freq, numOctaves: 2, seed: 3, stitchTiles: "stitch" }),
          n("feColorMatrix", { type: "matrix", values: "0 0 0 0 1  0 0 0 0 1  0 0 0 0 1  " + alpha }),
          n("feComposite", { operator: "in", in2: "SourceGraphic" }),
        ]));
        body.append(n("path", { d: hexPath(0.74, 4), fill: "#fff", filter: url(id + "grain"), opacity: rank === 2 ? 0.14 : 0.22, style: "mix-blend-mode:overlay" }));
      }
    }

    // Gloss across the top half of the face.
    const gA = [0.15, 0.28, 0.5, 0.5, 0.55, 0.55][rank];
    defs.append(linear(id + "gloss", [[0, "#FFFFFF", gA], [0.46, "#FFFFFF", 0], [1, "#FFFFFF", 0]]));
    body.append(n("path", { d: hexPath(0.74, rank >= 4 ? 0 : 4), fill: url(id + "gloss") }));
  }

  // ---- the run towards it, as a ring along the edge: hugging a socket, just outside a struck
  // medal (one won before, being earned again) so it never covers the metal ----
  if (frac != null) {
    const at = socket ? 1.02 : 1.1;
    const ring = n("g");
    ring.append(n("path", { d: hexPath(at, 6), fill: "none", stroke: "#1E2748", "stroke-width": 3.4 }));
    if (frac > 0) {
      ring.append(n("path", {
        d: hexPath(at, 6), fill: "none", stroke: "var(--teal, #3EE0C4)", "stroke-width": 3.4, "stroke-linecap": "round",
        pathLength: 100, "stroke-dasharray": r2(Math.min(1, frac) * 100) + " 100",
      }));
    }
    if (socket) body.append(ring);
    else svg.insertBefore(ring, body);
  }

  // ---- the emblem or the number, engraved (or lit, on the crystal ones) ----
  const ink = socket ? "#2B355E" : mat.emb;
  const lit = !socket && rank >= 4;
  if (lit) {
    defs.append(n("filter", { id: id + "lit", x: "-40%", y: "-40%", width: "180%", height: "180%" },
      [n("feDropShadow", { dx: 0, dy: 0, stdDeviation: 2.2, "flood-color": mat.glow, "flood-opacity": 0.95 })]));
  }
  const mark = (color, dy) => {
    if (number != null) {
      const t = n("text", {
        x: 50, y: r2(50 + dy), "text-anchor": "middle", "dominant-baseline": "central",
        "font-size": String(number).length > 2 ? 22 : 26, "font-weight": 800, fill: color, class: "medal-num",
      });
      t.textContent = String(number);
      return t;
    }
    const g = emblemGroup(emblem, color, emblem === "steps" ? 2.4 : 2.2);
    if (dy) g.setAttribute("transform", "translate(33 " + r2(33 + dy) + ") scale(" + r2(34 / 24) + ")");
    return g;
  };
  if (!socket && !lit) {
    // Engraving: a light edge below and a dark one above the stroke, as the Figma emblem's shadows.
    const hi = mark("#FFFFFF", 1.1); hi.setAttribute("opacity", "0.45"); svg.append(hi);
    const lo = mark("#000000", -0.8); lo.setAttribute("opacity", "0.25"); svg.append(lo);
  }
  const main = mark(ink, 0);
  if (lit) main.setAttribute("filter", url(id + "lit"));
  svg.append(main);

  // ---- sparkle (diamond and prism, large) ----
  if (!socket && big && rank >= 4) {
    defs.append(n("filter", { id: id + "spark", x: "-100%", y: "-100%", width: "300%", height: "300%" },
      [n("feDropShadow", { dx: 0, dy: 0, stdDeviation: 2, "flood-color": mat.glow, "flood-opacity": 1 })]));
    const spots = rank >= 5 ? [[82, 6, 15], [6, 20, 10], [86, 70, 8], [18, 86, 6]] : [[80, 8, 12.5], [10, 24, 7.5]];
    for (const [x, y, d] of spots) svg.append(n("path", { d: sparkle(x, y, d), fill: "#FFFFFF", filter: url(id + "spark") }));
  }

  // ---- the plaque: the days, on a ribbon under the medal ----
  if (plaque != null) {
    const text = String(plaque);
    const w = Math.max(30, 12 + text.length * 6.4);
    const g = n("g");
    if (socket) {
      g.append(n("rect", { x: r2(50 - w / 2), y: 92, width: r2(w), height: 16, rx: 8, fill: "#141B3A", stroke: "#232C50", "stroke-width": 0.8 }));
    } else {
      if (rank >= 5) defs.append(linear(id + "plq", [[0, "#D7C8FF"], [0.5, "#8FD9FF"], [1, "#7FF0DA"]], { x1: 0, y1: 0, x2: 1, y2: 0 }));
      else defs.append(linear(id + "plq", [[0, s[0]], [0.5, s[1]], [1, s[2]]]));
      g.append(n("rect", { x: r2(50 - w / 2), y: 94, width: r2(w), height: 16, rx: 8, fill: "#000", opacity: 0.35 }));
      g.append(n("rect", { x: r2(50 - w / 2), y: 92, width: r2(w), height: 16, rx: 8, fill: url(id + "plq"), stroke: "#FFFFFF", "stroke-opacity": 0.5, "stroke-width": 0.7 }));
    }
    const t = n("text", {
      x: 50, y: 100.5, "text-anchor": "middle", "dominant-baseline": "central", "font-size": 9.5, "font-weight": 800,
      fill: socket ? "#9AA6C9" : rank >= 5 ? "#1B1340" : s[4], class: "medal-num",
    });
    t.textContent = text;
    g.append(t);
    svg.append(g);
  }

  const wrap = document.createElement("span");
  wrap.className = "medal" + (socket ? " is-socket" : " is-" + material) + (hero ? " is-hero" : "");
  if (label) { wrap.setAttribute("role", "img"); wrap.setAttribute("aria-label", label); }
  else wrap.setAttribute("aria-hidden", "true");
  wrap.append(svg);
  return wrap;
}

/**
 * A medal on a 3D stage: perspective, a tilt, and a slow sway (still, when motion is reduced).
 * [rx]/[ry] in degrees, as the Figma hero poses (e.g. 10, -18).
 */
export function tiltedMedal(material, opts = {}, { rx = 8, ry = -16, enter = false } = {}) {
  const stage = document.createElement("span");
  stage.className = "medal-stage" + (enter ? " is-enter" : "");
  stage.style.setProperty("--rx", rx + "deg");
  stage.style.setProperty("--ry", ry + "deg");
  const pose = document.createElement("span");
  pose.className = "medal-pose";
  pose.append(medal(material, { ...opts, hero: true }));
  stage.append(pose);
  return stage;
}
