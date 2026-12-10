import { readFileSync } from "node:fs";
import { EXTENSION_DIR, expect, test } from "./extension";

const { version } = JSON.parse(readFileSync(`${EXTENSION_DIR}manifest.json`, "utf8")) as {
  version: string;
};

test("panel and settings open without errors", async ({ context, extensionId }) => {
  const errors: string[] = [];
  for (const name of ["sidepanel.html", "options.html"]) {
    const page = await context.newPage();
    page.on("pageerror", (e) => errors.push(`${name}: ${e.message}`));
    await page.goto(`chrome-extension://${extensionId}/${name}`);
    await expect(page.locator("body")).toContainText("Speqify");
  }
  expect(errors).toEqual([]);
});

test("settings show the built version", async ({ context, extensionId }) => {
  const page = await context.newPage();
  await page.goto(`chrome-extension://${extensionId}/options.html`);
  await page.getByText("About", { exact: true }).first().click();
  await expect(page.locator("body")).toContainText(version);
});
