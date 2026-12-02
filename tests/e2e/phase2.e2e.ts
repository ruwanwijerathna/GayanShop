// Block 2.10 — Phase 2 acceptance (doc §8 Phase 2 exit), scripted against the real app on the §13.4 gate
// dataset (50,000 products, 100,000 order items over a year at three counters; see src-tauri/tests/
// e2e_dataset.rs). It walks the Phase 2 back office in the real WebView2 at that scale: the dashboard, finding
// one product among 50,000, every bill with Load more down to a receipt, the yearly P&L with its charts, a
// customer's history, promoting a frequent quick sale, and rebuilding the reports. (The product and bill lists
// are paged now, so the old 60 fps virtual-scroll measurement no longer applies; Expenses is retired.)
// Printing and scanning real labels need the hardware: docs/qa/phase2-acceptance.md covers them.
import { $, browser, expect } from "@wdio/globals";
import { Key } from "webdriverio";
import { click, login, seeText, type } from "./helpers";

const OWNER_PIN = "246810";

/** Settings is not in the sidebar: the shell routes by hash. */
async function go(hash: string) {
  await browser.execute((h: string) => {
    window.location.hash = h;
  }, hash);
}

async function nav(to: string) {
  await click(to);
}

async function grid(name: string) {
  const el = await $(`[role="grid"][aria-label="${name}"]`);
  await el.waitForExist();
  return el;
}

describe("Phase 2 acceptance: the back office at full scale", () => {
  it("logs in and shows today's dashboard", async () => {
    await login("Gayan", OWNER_PIN);
    await seeText("Today");
    await $(`figure[aria-label="Sales trend"]`).waitForExist();
    await $(`figure[aria-label="Payment methods"]`).waitForExist();
  });

  it("finds one product among 50,000 in a moment", async () => {
    await nav("Products & Stock");
    await seeText("50000 products");
    const search = await $('input[placeholder="Search name, SKU or barcode"]');
    await search.waitForDisplayed();
    const started = Date.now();
    await search.setValue("Blue Bowl 17");
    await $(`//td//*[normalize-space()="Blue Bowl 17"]`).waitForExist();
    expect(Date.now() - started).toBeLessThan(3_000);
  });

  it("lists every bill, pages forward and opens a receipt", async () => {
    await nav("Bills");
    const g = await grid("Bills");
    // Pages of bills come from the server as the table pages forward.
    const firstReceipt = await g.$("tbody tr td").getText();
    await click("Next page");
    await browser.waitUntil(async () => (await g.$("tbody tr td").getText()) !== firstReceipt);
    const first = await g.$("tbody tr");
    await first.waitForClickable();
    await first.click();
    await seeText("Receipt Preview");
    await seeText("TOTAL");
    await click("Close");
  });

  it("reports the year with its charts", async () => {
    await nav("Reports");
    const period = await $('button[role="combobox"][aria-label="Period"]');
    await period.waitForClickable();
    await period.click();
    const year = await $('//*[@role="option"][normalize-space()="Year"]');
    await year.waitForClickable();
    await year.click();
    await $(`table[aria-label="Profit and loss"]`).waitForExist({ timeout: 30_000 });
    await seeText("Net profit");
    await $(`figure[aria-label="Sales trend"]`).waitForExist({ timeout: 30_000 });
    await $(`figure[aria-label="Revenue and expenses"]`).waitForExist();
    await $(`figure[aria-label="Payment methods"]`).waitForExist();
  });

  it("finds a customer by phone and shows their history", async () => {
    await nav("Customers");
    const search = await $('input[placeholder="Search by phone or name"]');
    await search.waitForDisplayed();
    await search.setValue("0710000042");
    const row = await $(`//td[normalize-space()="Customer 42"]`);
    await row.waitForClickable({ timeout: 30_000 });
    await row.click();
    await seeText("Purchase history");
    await browser.keys(Key.Escape);
  });

  it("promotes a frequent quick sale to a product", async () => {
    await nav("Unlisted Items");
    const item = await $(
      `//table[@aria-label="Unlisted Items"]//tbody//button[starts-with(normalize-space(), "Quick item")]`,
    );
    await item.waitForClickable({ timeout: 30_000 });
    const name = await item.getText();
    await item.click();
    await type("Cost per unit (Rs)", "120");
    await click("Promote");
    await seeText(`${name} is now a product.`);
  });

  it("rebuilds the reports from the base tables", async () => {
    await go("#/settings");
    await click("Maintenance");
    await click("Rebuild reports");
    await click("Rebuild now");
    await seeText("Reports rebuilt.");
    await seeText("day totals");
  });
});
