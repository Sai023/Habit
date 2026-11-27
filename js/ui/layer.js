// layer.js — the top of every v2 sheet: a grabber, a title, an optional line under it, and Close.
//
// Stacking, the backdrop, and Back closing the top layer are already sheet.js's job and stay
// there; this is only the header every v2 layer shares, so twenty sheets cannot drift into twenty
// slightly different tops. Thin by design: no decisions, just structure and the v2 classes in
// app.css. Nothing uses it until the v2 screens switch on.

import { el } from "../dom.js";

const SVG = "http://www.w3.org/2000/svg";

/** The close cross, built as elements rather than markup, so nothing here touches innerHTML. */
export function closeIcon() {
  const svg = document.createElementNS(SVG, "svg");
  for (const [k, v] of Object.entries({ width: 16, height: 16, viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", "stroke-width": 2, "stroke-linecap": "round", "aria-hidden": "true" })) {
    svg.setAttribute(k, String(v));
  }
  for (const [x1, y1, x2, y2] of [[18, 6, 6, 18], [6, 6, 18, 18]]) {
    const line = document.createElementNS(SVG, "line");
    line.setAttribute("x1", x1); line.setAttribute("y1", y1); line.setAttribute("x2", x2); line.setAttribute("y2", y2);
    svg.append(line);
  }
  return svg;
}

/**
 * The header for a v2 layer. [onClose] is the sheet's own close, so the button, the backdrop and
 * the system Back all leave the same way. [grabber] false inside openSheet, whose panel already
 * draws the grip that drags it (styled as the v2 grabber under `.sheet.v2`).
 */
export function layerHeader({ title, sub = null, onClose, grabber = true }) {
  return [
    grabber ? el("div.v2-grabber", { "aria-hidden": "true" }) : null,
    el("div.v2-head",
      el("div.v2-head-text",
        el("h2.v2-head-title", { text: title }),
        sub ? el("p.v2-head-sub", { text: sub }) : null,
      ),
      el("button.v2-close", { type: "button", "aria-label": "Close", onclick: () => onClose && onClose() }, closeIcon()),
    ),
  ];
}
