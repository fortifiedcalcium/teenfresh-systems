import { describe, it, expect, vi, afterEach } from "vitest";
import { ADD_ONS, PACKAGES, SAMPLE_PRICES, wholePeso } from "../lib/services.ts";

const enabled = async (flag) => { vi.resetModules(); vi.stubEnv("VITE_SERVICES_ENABLED", flag); return (await import("../lib/features.ts")).SERVICES_ENABLED; };

describe("the price list", () => {
  afterEach(() => vi.unstubAllEnvs());
  it("writes prices in whole pesos with a comma", () => { expect(wholePeso(15000)).toBe("₱15,000"); expect(wholePeso(800)).toBe("₱800"); });
  it("gives every package and add-on a name and a price", () => {
    for (const x of [...PACKAGES, ...ADD_ONS]) { expect(x.name).toBeTruthy(); expect(x.price).toBeGreaterThan(0); }
  });
  it("stays off the live site while the prices are samples, and can be shown on staging", async () => {
    expect(await enabled("")).toBe(!SAMPLE_PRICES);
    expect(await enabled("true")).toBe(true);
  });
});
