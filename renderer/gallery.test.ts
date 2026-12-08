import { describe, expect, it } from "vitest";
import { stripOffset, thumbnailsToLoad } from "./gallery.js";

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

describe("thumbnailsToLoad", () => {
  it("loads the thumbnails within the radius on both sides of a selection mid-archive", () => {
    const indices = thumbnailsToLoad({ itemCount: 300, selectedIndex: 150, radius: 21 });
    expect(indices[0]).toBe(129);
    expect(indices.at(-1)).toBe(171);
    expect(indices).toHaveLength(43);
  });

  it("stops at the oldest thumbnail when the oldest is selected", () => {
    const indices = thumbnailsToLoad({ itemCount: 300, selectedIndex: 0, radius: 21 });
    expect(indices[0]).toBe(0);
    expect(indices.at(-1)).toBe(21);
    expect(indices).toHaveLength(22);
  });

  it("stops at the newest thumbnail when the newest is selected", () => {
    const indices = thumbnailsToLoad({ itemCount: 300, selectedIndex: 299, radius: 21 });
    expect(indices[0]).toBe(278);
    expect(indices.at(-1)).toBe(299);
    expect(indices).toHaveLength(22);
  });

  it("loads every thumbnail of a short history, as before", () => {
    expect(thumbnailsToLoad({ itemCount: 8, selectedIndex: 7, radius: 21 })).toEqual([0, 1, 2, 3, 4, 5, 6, 7]);
  });

  it("loads nothing when the history is empty", () => {
    expect(thumbnailsToLoad({ itemCount: 0, selectedIndex: -1, radius: 21 })).toEqual([]);
  });
});
