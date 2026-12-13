import { describe, it, expect, vi, afterEach } from "vitest";
import { christmasOn } from "../lib/features.ts";

describe("Christmas decorations", () => {
  afterEach(() => vi.unstubAllEnvs());
  it("are on from 1 December to 6 January", () => {
    for (const d of ["2026-12-01T10:00:00", "2026-12-25T00:00:00", "2026-12-31T23:59:00", "2027-01-01T08:00:00", "2027-01-06T20:00:00"]) expect(christmasOn(new Date(d)), d).toBe(true);
  });
  it("are off the rest of the year", () => {
    for (const d of ["2026-11-30T23:59:00", "2027-01-07T00:00:00", "2026-07-04T12:00:00", "2026-10-31T12:00:00"]) expect(christmasOn(new Date(d)), d).toBe(false);
  });
  it("can be forced off or on with VITE_CHRISTMAS", () => {
    vi.stubEnv("VITE_CHRISTMAS", "false"); expect(christmasOn(new Date("2026-12-25T00:00:00"))).toBe(false);
    vi.stubEnv("VITE_CHRISTMAS", "true"); expect(christmasOn(new Date("2026-07-04T12:00:00"))).toBe(true);
  });
});
