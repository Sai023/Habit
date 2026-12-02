// sheet.js — the one bottom sheet, shared by everything that opens one.
//
// Extracted from logsheet.js, which had it inline and got two things right that are easy to get
// wrong the second and third time:
//
//   • It mounts on <body>, NOT on the app root. A sync landing mid-edit repaints the root, and
//     anything living inside it vanishes with the form half filled in. That was a real bug, found
//     by opening the thing rather than reading it.
//   • It dismisses on the backdrop, not only on a button, because a sheet you cannot get out of by
//     tapping beside it feels broken on a phone.
//
// Escape is new here — free on a desktop browser, and the app is still used in one.

import { el, render } from "../dom.js";
import { showProblem } from "./problem.js";
import { setSheetOpen } from "../bridge.js";
import { moreBelow } from "./sheetfade.js";

/**
 * How tall the window really is, as opposed to how tall it says it is.
 *
 * Inside Pause the page is hosted in a WebView that Compose measures with WRAP_CONTENT, so the
 * view grows to the height of its own CONTENT and is then clipped to the box it is given. The page
 * has no idea: window.innerHeight reports that oversized height, `position: fixed; inset: 0`
 * faithfully spans it, and anything anchored to the bottom — every sheet in this app — lands below
 * the visible edge. Only the top forty pixels of it ever showed, which reads as "the button does
 * nothing" and dims the screen for good measure.
 *
 * The screen is the check, because the layout viewport cannot be larger than the display and still
 * be honest. When it is, the excess is the part being clipped away.
 */
/**
 * What the shell measured, when there is a shell.
 *
 * Read off the window rather than imported from bridge.js, deliberately. This module is loaded by
 * dynamic import, and a dynamic import can be served from a DIFFERENT service-worker generation
 * than the page that asked for it — so a static import of a newly added symbol is not a missing
 * feature, it is a hard module error that takes the whole screen down. It did exactly that: a page
 * running yesterday's bridge, asked for today's sheet, and every sheet in the app died on
 * "does not provide an export named 'shellViewportHeight'".
 *
 * A global is simply absent on an old build, which is what degrading gracefully looks like.
 */
function toldHeight() {
  const h = typeof window !== "undefined" ? Number(window.__shellViewport) : 0;
  return Number.isFinite(h) && h > 0 ? h : 0;
}

export function visibleHeight() {
  const told = toldHeight();
  if (told > 0) return told;

  // Otherwise: a layout viewport cannot be taller than the display and still be honest. This is a
  // guess and it was not a good enough one on its own — the overshoot on a real phone turned out
  // to be roughly the height of the navigation bar rather than the whole page, which is well
  // inside any sensible threshold. It stays as a floor under the case where the shell is too old
  // to report, and the sheet anchors to the TOP whenever it fires, because the top of the viewport
  // is the one place guaranteed to be on screen no matter how much is being clipped off the
  // bottom.
  const inner = window.innerHeight || 0;
  const screenH = (window.screen && window.screen.height) || 0;
  if (!screenH || inner <= screenH) return inner;
  return screenH;
}

/**
 * How many sheets are open right now, across every caller — a workout sheet can have an exercise
 * sheet open on top of it, a Focus sheet can have Apps open on top of IT. Only the 0→1 and 1→0
 * transitions are worth telling the shell about: it only needs to know whether the back button has
 * anything to do here, not how deep the stack is.
 */
let openCount = 0;

/**
 * Open a sheet. Returns a handle: `paint` replaces its contents, `close` dismisses it.
 *
 * `onClose` fires exactly once, however the sheet went away — dismissed or closed by its own
 * button — so callers can refresh on the way out without tracking which happened.
 *
 * `onBack` is for a sheet with steps of its own (Settings: a search, a page inside it). Back and
 * Escape call it first, and close the sheet only when it returns false. The backdrop, the drag and
 * the close button still close outright.
 *
 * `label` names the sheet to a screen reader and marks it as a dialog, so what is behind it is set
 * aside while it is open. Without one, the sheet is as it always was.
 */
export function openSheet(host = document.body, { onClose, variant = null, onBack = null, label = null } = {}) {
  let closed = false;
  openCount++;
  if (openCount === 1) setSheetOpen(true);

  // Tapping the backdrop dismisses. DRAGGING across it does not — which is not the same thing,
  // and the difference is the whole of a real complaint: a sheet that does not fill the screen
  // leaves backdrop above it, a finger swiping down starts there, and the browser reports the
  // whole gesture as a click on the backdrop. Trying to scroll the page behind, or just moving
  // your thumb, closed the sheet.
  let downAt = null;
  const layer = el("div.sheet-layer", {
    onpointerdown: (e) => { downAt = { x: e.clientX, y: e.clientY }; },
    onclick: (e) => {
      if (e.target !== layer) return;
      const from = downAt;
      downAt = null;
      // A tap wanders a few pixels; a swipe does not stay inside ten.
      if (from && Math.hypot(e.clientX - from.x, e.clientY - from.y) > 10) return;
      close();
    },
  });

  // Pin the layer to the part of the window that can actually be seen. On a normal browser the two
  // agree and these lines change nothing.
  const visible = visibleHeight();
  const mismatch = visible > 0 && Math.abs(visible - (window.innerHeight || 0)) > 1;
  if (mismatch) {
    layer.style.height = visible + "px";
    layer.style.bottom = "auto";
    // Anchored from the top when the numbers disagree and nothing has told us the true height.
    // A bottom-anchored sheet is only as right as the height it is measured against; the top of
    // the viewport is where the view begins whatever it was sized to.
    if (toldHeight() <= 0) layer.classList.add("sheet-stuck");
  }

  const back = () => { if (onBack && onBack()) return; close(); };
  // Only the sheet on top answers, so Escape steps back through a stack one sheet at a time. The
  // sheet underneath hears the key first, while the one above it is still there.
  const onKey = (e) => {
    if (e.key !== "Escape") return;
    const stack = document.querySelectorAll(".sheet-layer");
    if (stack[stack.length - 1] === layer) back();
  };
  document.addEventListener("keydown", onKey);
  host.append(layer);
  attachDrag(layer, close);
  // The system back button's only way to find this sheet — see window.onShellBack in bridge.js.
  // A plain DOM expando rather than a module-level registry, so it works from a global that has
  // no reason to import this module and no way to know which layer is "on top" except by asking
  // the DOM, which already keeps them in open order.
  layer.__close = back;

  function close() {
    if (closed) return; // dismissing twice must not fire onClose twice
    closed = true;
    document.removeEventListener("keydown", onKey);
    layer.remove();
    openCount = Math.max(0, openCount - 1);
    if (openCount === 0) setSheetOpen(false);
    if (onClose) onClose();
  }

  function paint(...children) {
    // The panel is REPLACED on every paint, and a new panel starts at the top. Every control that
    // repaints — the reps stepper mid-workout, a chip on the week sheet — therefore threw the
    // reader back to the top of a sheet they had scrolled down, which on a twelve-exercise
    // workout meant scrolling back to the active set after every tap. The old panel's offset
    // is carried across; a sheet that got shorter simply clamps.
    const before = layer.querySelector(".sheet");
    const scrolled = before ? before.scrollTop : 0;
    // [variant] is one extra class on the panel ("v2" for the layered screens), so a v2 sheet keeps
    // this component's drag, Back and visibility checks and only looks different.
    const named = label ? { role: "dialog", "aria-modal": "true", "aria-label": label } : null;
    render(layer, el("div.sheet" + (variant ? "." + variant : ""), named, el("div.sheet-grip"), ...children));
    if (scrolled > 0) {
      const after = layer.querySelector(".sheet");
      if (after) after.scrollTop = scrolled;
    }
    // Whether this sheet has anything to scroll decides who owns a vertical drag — see the
    // touch-action rules in app.css. Measured after render rather than guessed, because the same
    // sheet is short with three habits and long with six.
    markScrollable(layer);
    verify();
  }

  /**
   * Did the sheet actually land somewhere a person can see?
   *
   * Because a backdrop with nothing visible on it is the worst failure this component has: the
   * screen dims, the app looks broken, and there is no error anywhere because nothing threw. That
   * is exactly what the menu did on a phone while rendering perfectly in a browser at the same
   * size — the DOM was right, the CSS was right, and it still could not be seen.
   *
   * So it measures itself. If the sheet has no height, or sits entirely below the fold, the layer
   * switches to a full-height layout that cannot be positioned off-screen, and says so with the
   * numbers in it. A fallback nobody is told about is a second bug hiding the first.
   */
  function verify() {
    // A timer rather than requestAnimationFrame. rAF does not fire while a page is hidden or
    // throttled, and a WebView the shell has moved off-screen is exactly that — so the one check
    // meant to catch an invisible sheet would itself have been skipped in the case it was written
    // for. A short timeout runs either way and layout has settled by then.
    setTimeout(() => {
      if (closed) return;
      const sheet = layer.querySelector(".sheet");
      if (!sheet) return;
      const r = sheet.getBoundingClientRect();
      // Measured against what is visible, not against what the window claims. Comparing with
      // innerHeight was why this check stayed quiet through the exact bug it was written for: the
      // sheet was inside the reported viewport and nowhere near the screen.
      const vh = visibleHeight();
      const offScreen = r.height < 24 || r.top >= vh - 8 || r.bottom <= 8;
      if (!offScreen) return;
      layer.classList.add("sheet-stuck");
      showProblem(
        "A panel opened where it can't be seen, so it's been moved. " +
        "Please send this: " + Math.round(r.width) + "×" + Math.round(r.height) +
        " at " + Math.round(r.top) + ", viewport " + vh + ".",
      );
    }, 60);
  }

  return { paint, close, layer };
}

// ---------------------------------------------------------------------------
// Drag down to dismiss
// ---------------------------------------------------------------------------

/**
 * Far enough down to mean it, or a flick fast enough to mean it sooner.
 *
 * A quarter of the sheet, capped. Ninety-six pixels is a reasonable pull on a full-height sheet and
 * most of the way down a short one — the menu is about two hundred tall, so a fixed threshold asked
 * for half of it before anything happened.
 */
const DISMISS_PX = 96;
const dismissAt = (panel) => Math.min(DISMISS_PX, Math.max(48, panel.offsetHeight * 0.25));
const FLICK_VELOCITY = 0.5;   // px per ms
const FLICK_MIN_PX = 28;

/**
 * Pull the sheet down to close it.
 *
 * ---- What this has to avoid ----
 *
 * The panel scrolls itself — `max-height: 88vh; overflow-y: auto` — so a downward drag is already
 * a meaningful gesture inside it. Stealing every one of them would make a long sheet, which is
 * most of them, impossible to read. So the drag only begins at the top of the scroll, which is the
 * one place a downward pull cannot mean "scroll up".
 *
 * It is delegated from the layer rather than bound to the panel, because `paint()` replaces the
 * panel wholesale on every repaint and a handler bound to the old one would go with it.
 *
 * The finger tracks 1:1 while dragging. Rubber-banding or easing the follow feels considered on a
 * page and wrong here: this is a physical object being moved, and anything other than "it is where
 * your thumb is" reads as lag.
 */
function attachDrag(layer, close) {
  let panel = null;
  let startY = 0;
  let startAt = 0;
  let dy = 0;
  let dragging = false;

  const panelAt = (target) => (target && target.closest ? target.closest(".sheet") : null);

  layer.addEventListener("pointerdown", (e) => {
    if (e.button != null && e.button !== 0) return;
    const p = panelAt(e.target);
    // Not on the panel is the backdrop's business, and it has its own tap handling.
    if (!p) return;
    // Mid-scroll. A pull from here means "show me what is above", not "put this away".
    if (p.scrollTop > 0) return;
    // A control that is about to be used. Dragging off a stepper or a time field would fight it.
    if (e.target.closest("input, select, textarea")) return;
    panel = p;
    startY = e.clientY;
    startAt = e.timeStamp;
    dy = 0;
    dragging = false;
  });

  layer.addEventListener("pointermove", (e) => {
    if (!panel) return;
    const delta = e.clientY - startY;

    if (!dragging) {
      // Upward, or not yet decisive. Let it be a scroll until it is clearly not one.
      if (delta <= 6) { if (delta < -6) panel = null; return; }
      dragging = true;
      panel.style.transition = "none";
      // Capture so the drag survives the finger leaving the panel — which it does on any dismiss
      // that travels far enough to matter. Guarded because a pointer id that was never really
      // captured throws, and losing the capture is a worse gesture rather than a broken one.
      try { panel.setPointerCapture(e.pointerId); } catch { /* keep dragging without it */ }
    }

    dy = Math.max(0, delta);
    panel.style.transform = "translateY(" + dy + "px)";
    // The ground goes with it, so the sheet reads as lifting away rather than sliding off a
    // backdrop that stays put.
    layer.style.opacity = String(Math.max(0.35, 1 - dy / 520));
    e.preventDefault();
  }, { passive: false });

  function release(e) {
    if (!panel) return;
    const p = panel;
    const wasDragging = dragging;
    panel = null;
    dragging = false;
    if (!wasDragging) return;

    const velocity = dy / Math.max(1, e.timeStamp - startAt);
    const go = dy > dismissAt(p) || (velocity > FLICK_VELOCITY && dy > FLICK_MIN_PX);

    // A drag that ends on a button must not also press it.
    const swallow = (click) => { click.stopPropagation(); click.preventDefault(); };
    layer.addEventListener("click", swallow, { capture: true, once: true });
    setTimeout(() => layer.removeEventListener("click", swallow, { capture: true }), 0);

    p.style.transition = "transform 200ms cubic-bezier(0.32, 0.72, 0, 1)";
    layer.style.transition = "opacity 200ms linear";

    if (go) {
      // Somebody who has asked for less motion gets the result, not the journey. The stylesheet
      // kills the transition for them anyway, which would leave the code below waiting on a
      // transitionend that never comes.
      if (window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
        close();
        return;
      }
      // Out through the bottom, then gone. Closing on the spot leaves the sheet vanishing from
      // wherever the thumb happened to stop, which reads as a glitch rather than a dismissal.
      p.style.transform = "translateY(" + (p.offsetHeight + 40) + "px)";
      layer.style.opacity = "0";
      let done = false;
      const finish = () => { if (!done) { done = true; close(); } };
      p.addEventListener("transitionend", finish, { once: true });
      // A transition that never fires — an interrupted animation, a hidden tab — would otherwise
      // leave the sheet open and untouchable.
      setTimeout(finish, 320);
    } else {
      p.style.transform = "";
      layer.style.opacity = "";
    }
  }

  layer.addEventListener("pointerup", release);
  layer.addEventListener("pointercancel", release);

  // The half that pointer events cannot do.
  //
  // A scrollable sheet keeps touch-action: pan-y so it can still be read, which tells the browser
  // that vertical gestures are its business — and at the top of the sheet its business is an
  // overscroll that rubber-bands and springs back. preventDefault on the touchmove is what takes
  // the gesture back, and it only works from a NON-PASSIVE listener, which is why this exists
  // separately from the pointermove above rather than being folded into it.
  //
  // Only once we have decided this is a dismiss. Before that the browser must stay free to scroll,
  // or a long sheet becomes unreadable.
  layer.addEventListener("touchmove", (e) => {
    if (dragging && e.cancelable) e.preventDefault();
  }, { passive: false });
}

/**
 * Tell the stylesheet whether this sheet can scroll.
 *
 * A sheet that fits gets touch-action: none and drags anywhere. One that overflows keeps pan-y so
 * it can be read, and is dragged by its grip or title row instead. Getting this backwards is what
 * made the gesture look broken: with pan-y everywhere, the browser answered a downward drag with
 * its own overscroll and cancelled our pointer stream a few pixels in.
 *
 * It also says whether there is REAL content below the fold (has-more), which is a different
 * question and moves as the sheet is scrolled: the fade that hints "scroll for more" is drawn on
 * that, not on "can scroll at all". See sheetfade.js for why the two had to be told apart.
 */
function markScrollable(layer) {
  const panel = layer.querySelector(".sheet");
  if (!panel) return;

  const measure = () => {
    if (!panel.isConnected) return;
    panel.classList.toggle("is-scrollable", panel.scrollHeight > panel.clientHeight + 1);
    panel.classList.toggle("has-more", moreBelow({
      scrollHeight: panel.scrollHeight,
      clientHeight: panel.clientHeight,
      scrollTop: panel.scrollTop,
      paddingBottom: parseFloat(getComputedStyle(panel).paddingBottom) || 0,
    }));
  };

  // Scrolling moves it: more below at the top, nothing below at the end. Once a frame, not once an event.
  let scrollQueued = false;
  panel.addEventListener("scroll", () => {
    if (scrollQueued) return;
    scrollQueued = true;
    requestAnimationFrame(() => { scrollQueued = false; measure(); });
  }, { passive: true });

  // Measured repeatedly, not once.
  //
  // A single frame after render is too early and quietly wrong: the sheet is still animating in,
  // web fonts may not have landed, and a panel that will overflow still reports that it fits. The
  // class decides who owns a vertical drag, and it has to be right BEFORE a finger arrives — the
  // browser reads touch-action when the gesture starts, not when it ends — so it cannot be worked
  // out lazily at pointerdown.
  requestAnimationFrame(measure);
  // A resize observer catches the panel growing into its max-height, which is the exact moment
  // "fits" becomes "overflows". Kept for the life of the sheet: content changes on every repaint.
  if (typeof ResizeObserver === "function") {
    const ro = new ResizeObserver(measure);
    ro.observe(panel);
  }
  // And a late look, for anything neither of those sees — a font swapping in, an image settling.
  setTimeout(measure, 250);
}
