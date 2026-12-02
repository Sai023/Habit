// sheetfade.spec.mjs — the "there is more below" fade never lands on a control.
//
// Found on a real phone: the level-up screen's "Onwards" button had its top half darkened with a hard
// edge across its label. The fade that hints a sheet scrolls was held 28px above the panel's foot by
// the panel's own padding, and was drawn whenever the panel could scroll at all, so a sheet that
// overflowed by a few pixels, or one scrolled to its end, wore it over its LAST control. A sweep of
// every sheet found the same on the celebrations, Settings, a habit's page, the season and versus
// pages and How scoring works. This is the part only a browser can show, as the app hosts the page:
// embedded, with the shell saying how tall the page is.

import { test, expect } from "@playwright/test";

const DEMO = "/?demo=1&v2=1";

// The narrowest phones, the one this was seen on, and a tall one.
const PHONES = [[320, 568], [365, 627], [411, 707]];

let errors;

test.beforeEach(async ({ page }) => {
  errors = [];
  page.on("pageerror", (err) => { throw new Error(`Uncaught page error: ${err.message}`); });
  page.on("console", (msg) => { if (msg.type() === "error") errors.push(msg.text()); });
});

test.afterEach(() => {
  expect(errors, `console errors:\n${errors.join("\n")}`).toEqual([]);
});

/** The page as Pause hosts it: embedded, the shell draws the tab bar and says how tall the page is. */
async function inTheApp(page, width, height) {
  await page.setViewportSize({ width, height });
  await page.goto(DEMO);
  await expect(page.locator(".v2-dial")).toBeVisible();
  await page.evaluate((h) => {
    window.HabitBridge.onBridgeReady(JSON.stringify({ embedded: true, meTab: true, settingsPages: true }));
    window.onShellViewport(h);
  }, height);
}

/** Wait for a box to stop moving: a sheet rises into place and its medal settles. */
async function stable(locator) {
  let last = "";
  for (let i = 0; i < 40; i += 1) {
    const now = JSON.stringify(await locator.boundingBox());
    if (now === last) return;
    last = now;
    await locator.page().waitForTimeout(150);
  }
}

/** The colour of one pixel of the screen, [r, g, b]. */
async function pixel(page, x, y) {
  const png = await page.screenshot({ clip: { x: Math.floor(x), y: Math.floor(y), width: 1, height: 1 } });
  return page.evaluate(async (b64) => {
    const img = new Image();
    img.src = "data:image/png;base64," + b64;
    await img.decode();
    const canvas = document.createElement("canvas");
    canvas.width = 1; canvas.height = 1;
    const ctx = canvas.getContext("2d");
    ctx.drawImage(img, 0, 0);
    return [...ctx.getImageData(0, 0, 1, 1).data].slice(0, 3);
  }, png.toString("base64"));
}

const near = (a, b, tolerance = 10) => a.every((v, i) => Math.abs(v - b[i]) <= tolerance);

/** The button's own colour, and its colour on screen a little in from its top and bottom edges. */
async function buttonColours(page, button) {
  const own = await button.evaluate((b) => getComputedStyle(b).backgroundColor.match(/\d+/g).slice(0, 3).map(Number));
  const box = await button.boundingBox();
  const x = box.x + box.width * 0.18;               // clear of the label, inside the rounded end
  return {
    own,
    top: await pixel(page, x, box.y + box.height * 0.14),
    bottom: await pixel(page, x, box.y + box.height * 0.86),
    box,
  };
}

for (const [width, height] of PHONES) {
  test(`the level-up button is not covered, at rest or at the end, on a ${width}x${height} page`, async ({ page }) => {
    await inTheApp(page, width, height);
    await page.evaluate(async () => {
      const m = await import("/js/ui/awardsv2sheet.js");
      m.openLevelMoment(document.body, { level: 16, from: 15, onDone() {} });
    });
    const button = page.locator(".sheet-layer .v2-cele-actions .v2-cta");
    await expect(button).toBeVisible();
    await stable(button);

    // At rest, with no scrolling needed to find "Onwards": the button is on screen, and wears its own
    // colour all the way down. (Overflowing by a few pixels, into the panel's padding, is not below
    // the fold: the button is on screen, which is checked next.)
    let c = await buttonColours(page, button);
    expect(c.box.y + c.box.height, "the button is above the foot of the page").toBeLessThanOrEqual(height + 1);
    expect(near(c.top, c.own), `top of the button is ${c.top}, its colour is ${c.own}`).toBe(true);
    expect(near(c.bottom, c.own), `bottom of the button is ${c.bottom}, its colour is ${c.own}`).toBe(true);

    // And at the end of the scroll, which is the same place when nothing scrolls.
    await page.evaluate(() => { const p = document.querySelector(".sheet-layer .sheet"); p.scrollTop = p.scrollHeight; });
    await page.waitForTimeout(250);
    await stable(button);
    c = await buttonColours(page, button);
    expect(near(c.top, c.own), `at the end, top of the button is ${c.top}, its colour is ${c.own}`).toBe(true);
    expect(near(c.bottom, c.own), `at the end, bottom of the button is ${c.bottom}, its colour is ${c.own}`).toBe(true);
  });
}

// A page too short for the celebration to fit still has to let the button be reached, uncovered.
test("on a page too short to fit it, the level-up button is whole and uncovered at the end of the scroll", async ({ page }) => {
  await inTheApp(page, 320, 480);
  await page.evaluate(async () => {
    const m = await import("/js/ui/awardsv2sheet.js");
    m.openLevelMoment(document.body, { level: 16, from: 15, onDone() {} });
  });
  const button = page.locator(".sheet-layer .v2-cele-actions .v2-cta");
  await expect(button).toBeVisible();
  await stable(button);
  await page.evaluate(() => { const p = document.querySelector(".sheet-layer .sheet"); p.scrollTop = p.scrollHeight; });
  await page.waitForTimeout(250);
  await stable(button);
  const c = await buttonColours(page, button);
  expect(c.box.y + c.box.height, "at the end the button is above the foot of the page").toBeLessThanOrEqual(481);
  expect(near(c.top, c.own), `at the end, top of the button is ${c.top}, its colour is ${c.own}`).toBe(true);
  expect(near(c.bottom, c.own), `at the end, bottom of the button is ${c.bottom}, its colour is ${c.own}`).toBe(true);
});

test("the fade belongs to real content below: not the panel's own padding, and not the end of the scroll", async ({ page }) => {
  await inTheApp(page, 365, 627);
  const seen = await page.evaluate(async () => {
    const { openSheet } = await import("/js/ui/sheet.js");
    const { el } = await import("/js/dom.js");
    const sheet = openSheet(document.body, { variant: "v2" });
    const wait = (ms) => new Promise((r) => setTimeout(r, ms));
    sheet.paint(el("div", { style: "height:0" }));            // the panel exists once it has been painted
    // The panel is REPLACED on every paint (a repaint carries the scroll position over), so it is
    // looked up each time rather than kept.
    const panel = () => document.querySelector(".sheet-layer .sheet");
    const cap = parseFloat(getComputedStyle(panel()).maxHeight);
    const pad = parseFloat(getComputedStyle(panel()).paddingBottom);
    await wait(400);
    const base = panel().scrollHeight;
    const read = () => ({
      overflow: Math.round(panel().scrollHeight - panel().clientHeight),
      scrollable: panel().classList.contains("is-scrollable"),
      more: panel().classList.contains("has-more"),
    });
    // A panel whose content is [extra] px taller than the most the panel can show.
    const withOverflow = async (extra) => {
      sheet.paint(el("div", { style: `height:${Math.round(cap - base + extra)}px` }));
      await wait(450);
      return read();
    };
    const out = { pad: Math.round(pad) };
    out.fits = await withOverflow(-30);
    out.paddingOnly = await withOverflow(10);                 // overflows, but only into its own padding
    out.real = await withOverflow(pad + 60);                  // a screenful of real content below
    // A little way down: more than the padding is still left. (The panel overflows by pad + 60.)
    panel().scrollTop = (panel().scrollHeight - panel().clientHeight) * 0.3; await wait(200); out.midway = read();
    panel().scrollTop = panel().scrollHeight; await wait(200); out.end = read();
    panel().scrollTop = 0; await wait(200); out.back = read();
    return out;
  });

  expect(seen.fits).toMatchObject({ scrollable: false, more: false });
  expect(seen.paddingOnly, "overflowing by less than its own padding is not more below").toMatchObject({ scrollable: true, more: false });
  expect(seen.real, "real content below, at rest").toMatchObject({ scrollable: true, more: true });
  expect(seen.midway, "real content below, midway").toMatchObject({ more: true });
  expect(seen.end, "at the end of the scroll there is nothing below").toMatchObject({ more: false });
  expect(seen.back, "and back at the top it is there again").toMatchObject({ more: true });
});
