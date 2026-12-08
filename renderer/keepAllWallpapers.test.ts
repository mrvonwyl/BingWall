import { describe, expect, it } from "vitest";
import { needsTrimConfirmation } from "./keepAllWallpapers.js";

describe("needsTrimConfirmation", () => {
  it("asks when switching off with more than 8 images stored", () => {
    expect(needsTrimConfirmation({ keepAllWallpapers: false, storedCount: 9 })).toBe(true);
  });

  it("does not ask when switching off with 8 or fewer images stored", () => {
    expect(needsTrimConfirmation({ keepAllWallpapers: false, storedCount: 8 })).toBe(false);
    expect(needsTrimConfirmation({ keepAllWallpapers: false, storedCount: 0 })).toBe(false);
  });

  it("never asks when switching on", () => {
    expect(needsTrimConfirmation({ keepAllWallpapers: true, storedCount: 300 })).toBe(false);
  });
});
