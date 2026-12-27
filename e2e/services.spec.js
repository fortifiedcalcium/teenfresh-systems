import { test, expect, scan, formatViolations } from "./fixtures.js";

const ready = async (page) => { await page.waitForLoadState("networkidle"); await page.locator("html[data-hydrated]").waitFor({ state: "attached" }); };
const hide = (page) => page.route("**/rest/v1/service_settings**", (r) => (r.request().method() === "GET" ? r.fulfill({ status: 200, headers: { "access-control-allow-origin": "*", "content-type": "application/json" }, body: "[]" }) : r.fallback()));

test("visitors see the published price list", async ({ page, as }) => {
  await as(null); await page.goto("/services"); await ready(page);
  await expect(page.getByRole("heading", { level: 2, name: "Full event" })).toBeVisible();
  for (const t of ["₱3,500", "₱8,500", "₱15,000", "₱1,200", "Venue rental, food and drinks are not included."]) await expect(page.getByText(t, { exact: true })).toBeVisible();
});

test("while it is hidden there is no Services link in the menu", async ({ page, as }) => {
  await as(null); await hide(page);
  await page.goto("/cart"); await ready(page);                                   // drawn in the browser, so the hidden list is what it reads
  await expect(page.getByRole("link", { name: "Shop", exact: true }).first()).toBeAttached();
  await expect(page.getByRole("link", { name: "Services", exact: true })).toHaveCount(0);
});

test("admin: edit, preview, refuse to show it without a price, then save", async ({ page, as }) => {
  await as("admin");
  const saved = [];
  await page.route("**/rest/v1/service_settings**", (r) => { if (r.request().method() !== "PATCH") return r.fallback(); saved.push(r.request().postDataJSON()); return r.fulfill({ status: 200, headers: { "access-control-allow-origin": "*", "content-type": "application/json" }, body: JSON.stringify([{ published: true }]) }); });
  await page.goto("/admin/services"); await ready(page);
  const form = page.getByRole("form", { name: "Price list" });
  const first = form.getByRole("group", { name: "Registration", exact: true });
  await expect(first.getByLabel("Price (₱)")).toHaveValue("3500");
  await first.getByLabel("Price (₱)").fill("");
  await form.getByRole("button", { name: "Save" }).click();
  await expect(page.locator(".alert-bad", { hasText: 'Add a price for "Registration"' })).toBeVisible();
  expect(saved).toHaveLength(0);
  await first.getByLabel("Price (₱)").fill("₱4,250");
  await expect(page.getByText("₱4,250", { exact: true })).toBeVisible();          // the preview follows
  await form.getByRole("button", { name: "Add a package" }).click();
  await expect(form.getByRole("group", { name: "Package 4" }).getByLabel(/^Name/)).toBeFocused();
  await page.keyboard.type("Mini");
  const mini = form.getByRole("group", { name: "Mini", exact: true });
  await mini.getByLabel("Price (₱)").fill("999"); await mini.getByLabel("What is included").fill("One\nTwo");
  await mini.getByRole("button", { name: "Move up" }).click();
  await form.getByRole("button", { name: "Remove Poster only" }).click();
  const v = await scan(page); expect(v, formatViolations(v)).toEqual([]);
  await form.getByRole("button", { name: "Save" }).click();
  await expect(page.getByText("Price list saved and shown on the site")).toBeVisible();
  expect(saved.at(-1)).toMatchObject({ published: true, add_ons: [{ name: "10 extra kits", price: 1200 }] });
  expect(saved.at(-1).packages.map((p) => [p.name, p.price])).toEqual([["Registration", 4250], ["Registration + kits", 8500], ["Mini", 999], ["Full event", 15000]]);
  expect(saved.at(-1).packages[2].includes).toEqual(["One", "Two"]);
});
