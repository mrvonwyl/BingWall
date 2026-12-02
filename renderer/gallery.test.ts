import { describe, expect, it } from "vitest";
import { stripOffset } from "./gallery.js";

describe("stripOffset", () => {
  it("pins the strip to the right when the newest image is selected", () => {
    // 1000px viewport, 3000px strip, newest thumbnail centred at 2950px.
    expect(stripOffset({ viewportWidth: 1000, stripWidth: 3000, activeCenter: 2950 })).toBe(-2000);
  });

  it("pins the strip to the left when the oldest image is selected", () => {
    expect(stripOffset({ viewportWidth: 1000, stripWidth: 3000, activeCenter: 50 })).toBe(0);
  });

  it("centres a middle image", () => {
    expect(stripOffset({ viewportWidth: 1000, stripWidth: 3000, activeCenter: 1500 })).toBe(-1000);
  });

  it("centres a strip narrower than the viewport", () => {
    expect(stripOffset({ viewportWidth: 1000, stripWidth: 600, activeCenter: 550 })).toBe(200);
  });
});
