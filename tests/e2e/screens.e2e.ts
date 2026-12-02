// Screen tour (runtime smoke test), scripted against the real app on the §13.4 gate dataset: every screen,
// every Settings tab and the till's main dialogs open in English and Sinhala, in light and dark, at the
// 1024×768 minimum and at 1920×1080, with no uncaught error, no console error and no sideways page scroll.
// Each view leaves a screenshot in $GAYANSHOP_E2E_SHOTS (or the temp folder) for a person to look over.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { $, browser, expect } from "@wdio/globals";
import { Key } from "webdriverio";
import { click, login, seeText, type } from "./helpers";

const OWNER_PIN = "246810";
const SHOTS = process.env.GAYANSHOP_E2E_SHOTS ?? path.join(os.tmpdir(), "gayanshop-e2e-shots");

const SCREENS = [
  "/",
  "/pos",
  "/orders",
  "/cash",
  "/customers",
  "/products",
  "/quick-sales",
  "/reports",
  "/staff",
  "/settings",
  "/audit",
];
const SETTINGS_TABS = ["printers", "general", "backup", "sync", "maintenance"];

interface Problems {
  errors: string[];
  overflowX: number;
}

/** Collect uncaught errors, rejected promises and console errors from here on (survives hash navigation). */
async function watchErrors() {
  await browser.execute(() => {
    const w = window as unknown as { __errs?: string[] };
    if (w.__errs) return;
    w.__errs = [];
    const errs = w.__errs;
    /* eslint-disable no-console -- the tour wraps the page's console.error to collect errors */
    const original = console.error.bind(console);
    console.error = (...args: unknown[]) => {
      errs.push(`console.error: ${args.map(String).join(" ").slice(0, 300)}`);
      original(...args);
    };
    /* eslint-enable no-console */
    window.addEventListener("error", (e) => errs.push(`error: ${e.message}`));
    window.addEventListener("unhandledrejection", (e) =>
      errs.push(`rejection: ${String(e.reason).slice(0, 300)}`),
    );
  });
}

async function problems(): Promise<Problems> {
  return browser.execute(() => {
    const w = window as unknown as { __errs?: string[] };
    const errors = w.__errs?.splice(0) ?? [];
    const doc = document.documentElement;
    return { errors, overflowX: Math.max(doc.scrollWidth, document.body.scrollWidth) - window.innerWidth };
  });
}

async function go(hash: string) {
  await browser.execute((h: string) => {
    window.location.hash = h;
  }, hash);
  // Let queries settle and the screen paint (the dataset is large).
  await browser.pause(1_500);
}

async function shot(name: string) {
  fs.mkdirSync(SHOTS, { recursive: true });
  await browser.saveScreenshot(path.join(SHOTS, `${name.replace(/[^\w.-]+/g, "_")}.png`));
}

/** Visit, screenshot, and record what went wrong; the test fails at the end with the whole list. */
async function visit(found: string[], hash: string, label: string) {
  await go(hash);
  await shot(label);
  const p = await problems();
  for (const e of p.errors) found.push(`${label}: ${e}`);
  if (p.overflowX > 1) found.push(`${label}: page scrolls sideways by ${p.overflowX}px`);
}

async function setDark(dark: boolean) {
  await browser.execute((d: boolean) => {
    document.documentElement.classList.toggle("dark", d);
  }, dark);
}

async function settingsTabs(found: string[], prefix: string) {
  await go("#/settings");
  for (const tab of SETTINGS_TABS) {
    const trigger = await $(`[role="tab"][id$="-trigger-${tab}"]`);
    if (!(await trigger.isExisting())) {
      found.push(`${prefix}: no Settings tab "${tab}"`);
      continue;
    }
    await trigger.click();
    await browser.pause(800);
    await shot(`${prefix}-settings-${tab}`);
    const p = await problems();
    for (const e of p.errors) found.push(`${prefix} settings/${tab}: ${e}`);
    if (p.overflowX > 1) found.push(`${prefix} settings/${tab}: page scrolls sideways by ${p.overflowX}px`);
  }
}

async function tillDialogs(found: string[], prefix: string) {
  await go("#/pos");
  for (const [key, name] of [
    [Key.F1, "shortcuts"],
    [Key.F11, "recall"],
  ] as const) {
    await browser.keys(key);
    await browser.pause(700);
    const open = await $("[role='dialog']").isExisting();
    await shot(`${prefix}-pos-${name}`);
    if (!open) found.push(`${prefix}: ${name} dialog did not open`);
    await browser.keys(Key.Escape);
    await browser.pause(400);
    const p = await problems();
    for (const e of p.errors) found.push(`${prefix} pos/${name}: ${e}`);
  }
}

describe("Screen tour: every screen opens cleanly", () => {
  it("signs in, watches for errors and opens the drawer", async () => {
    await login("Gayan", OWNER_PIN);
    await watchErrors();
    // Before a shift starts the till shows a "start your shift" card; it must sit below any banner, never over it.
    await go("#/pos");
    await shot("no-shift-pos");
    const overlap = await browser.execute(() => {
      const banner = document.querySelector('[role="status"]');
      const card = document.querySelector("main .rounded-3xl");
      if (!banner || !card) return 0;
      return banner.getBoundingClientRect().bottom - card.getBoundingClientRect().top;
    });
    expect(overlap).toBeLessThanOrEqual(0);
    // The till needs an open cash session on this counter before its dialogs exist.
    await go("#/cash");
    await type("Opening float (Rs)", "5000");
    await click("Open session");
    await seeText("Session open");
  });

  for (const [w, h] of [
    [1024, 768],
    [1920, 1080],
  ] as const) {
    it(`walks every screen at ${w}×${h} in English and Sinhala, light and dark`, async () => {
      await browser.setWindowSize(w, h);
      await browser.pause(500);
      const found: string[] = [];
      const size = await browser.execute(() => `${window.innerWidth}x${window.innerHeight}`);
      process.stdout.write(`screen tour viewport for ${w}x${h}: ${size}
`);
      for (const lang of ["en", "si"] as const) {
        const shown = await browser.execute(() => document.documentElement.lang);
        if (shown !== lang) found.push(`${w}x${h}: expected the UI in ${lang}, it is in ${shown}`);
        for (const dark of [false, true]) {
          await setDark(dark);
          const prefix = `${w}x${h}-${lang}-${dark ? "dark" : "light"}`;
          for (const s of SCREENS)
            await visit(found, `#${s}`, `${prefix}${s === "/" ? "-home" : s.replace("/", "-")}`);
          // Dialogs and tabs once per language, in light only (the dark pass above already covers the screens).
          if (!dark) {
            await settingsTabs(found, prefix);
            await tillDialogs(found, prefix);
          }
        }
        // Ctrl+Shift+L switches the language anywhere in the shell.
        await go("#/");
        await browser.keys([Key.Ctrl, Key.Shift, "l"]);
        await browser.pause(800);
      }
      await setDark(false);
      expect(found).toEqual([]);
    });
  }
});
