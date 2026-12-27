import { describe, it, expect, vi } from "vitest";
vi.mock("../lib/supabaseClient", () => ({ supabase: {} }));
const { addOnFromForm, packageFromForm, packageToForm, servicePeso, validatePriceList } = await import("../lib/services.ts");

const pkg = (o = {}) => ({ name: "Registration", summary: "", includes: [], price: 3500, ...o });
const list = (o = {}) => ({ packages: [pkg()], add_ons: [{ name: "Poster", price: 800 }], not_included: null, ...o });

describe("the price list", () => {
  it("writes prices with a comma, and centavos only when there are some", () => { expect(servicePeso(15000)).toBe("₱15,000"); expect(servicePeso(99.5)).toBe("₱99.50"); expect(servicePeso(null)).toBe("₱0"); });
  it("reads what an admin types: one included item per line, and prices with a peso sign or comma", () => {
    expect(packageFromForm({ name: " Full ", summary: " x ", includes: "One\n\n  Two \n", price: "₱15,000" })).toEqual({ name: "Full", summary: "x", includes: ["One", "Two"], price: 15000 });
    expect(addOnFromForm({ name: "Poster", price: "" }).price).toBeNull();
    const p = pkg({ includes: ["One", "Two"] }); expect(packageFromForm(packageToForm(p))).toEqual(p);
  });
  it("can be saved without prices while hidden, but not shown on the site", () => {
    const l = list({ packages: [pkg({ price: null })] });
    expect(validatePriceList(l, false)).toBe(""); expect(validatePriceList(l, true)).toContain("Add a price for \"Registration\"");
    expect(validatePriceList(list({ add_ons: [{ name: "Poster", price: null }] }), true)).toContain("Poster");
    expect(validatePriceList(list({ packages: [] }), true)).toContain("at least one package"); expect(validatePriceList(list(), true)).toBe("");
  });
  it("refuses a missing name and a price that is not a number above 0", () => {
    expect(validatePriceList(list({ packages: [pkg({ name: "" })] }), false)).toBe("Package 1 needs a name.");
    for (const price of ["abc", "0", "-5"]) expect(validatePriceList(list({ add_ons: [addOnFromForm({ name: "Poster", price })] }), false), price).toContain("above 0");
  });
});
