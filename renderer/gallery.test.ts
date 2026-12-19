import { describe, expect, it } from "vitest";
import {
  activate,
  applyReplied,
  browse,
  click,
  openNavigation,
  refreshed,
  stripOffset,
  thumbnailsToLoad,
  wheel,
} from "./gallery.js";
import { WHEEL_DELTA_MODE } from "./gallery.models.js";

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

// Gallery dates, oldest first, as the strip shows them.
const DATES = ["2026-12-01", "2026-12-02", "2026-12-03", "2026-12-04", "2026-12-05"];

describe("gallery navigation", () => {
  it("opens browsed to the applied wallpaper", () => {
    const nav = openNavigation({ dates: DATES, currentDate: "2026-12-03" });
    expect(nav.browsedIndex).toBe(2);
    expect(nav.appliedIndex).toBe(2);
  });

  it("opens on the newest image when the applied wallpaper isn't in the gallery", () => {
    const nav = openNavigation({ dates: DATES, currentDate: undefined });
    expect(nav.browsedIndex).toBe(4);
    expect(nav.appliedIndex).toBe(-1);
  });

  describe("browsing", () => {
    const opened = openNavigation({ dates: DATES, currentDate: "2026-12-03" });

    it("steps to an older and a newer image without moving the applied image", () => {
      expect(browse(opened, { by: -1 })).toMatchObject({ browsedIndex: 1, appliedIndex: 2 });
      expect(browse(opened, { by: 1 })).toMatchObject({ browsedIndex: 3, appliedIndex: 2 });
    });

    it("jumps to the oldest and newest image (Home/End) without moving the applied image", () => {
      expect(browse(opened, { to: 0 })).toMatchObject({ browsedIndex: 0, appliedIndex: 2 });
      expect(browse(opened, { to: 4 })).toMatchObject({ browsedIndex: 4, appliedIndex: 2 });
    });

    it("stops at the oldest and newest image instead of wrapping", () => {
      const atOldest = browse(opened, { to: 0 });
      expect(browse(atOldest, { by: -1 }).browsedIndex).toBe(0);
      const atNewest = browse(opened, { to: 4 });
      expect(browse(atNewest, { by: 1 }).browsedIndex).toBe(4);
      expect(browse(opened, { to: 99 }).browsedIndex).toBe(4);
      expect(browse(opened, { by: -99 }).browsedIndex).toBe(0);
    });

    it("stays empty when the gallery is empty", () => {
      const empty = openNavigation({ dates: [], currentDate: undefined });
      expect(browse(empty, { by: 1 }).browsedIndex).toBe(-1);
    });
  });

  describe("mouse wheel", () => {
    const opened = openNavigation({ dates: DATES, currentDate: "2026-12-03" });
    // One notch of a standard mouse wheel, as Chromium reports it in pixel mode.
    const NOTCH = 100;

    it("steps one image newer per notch down and one older per notch up, without moving the applied image", () => {
      const down = wheel(opened, { deltaX: 0, deltaY: NOTCH, deltaMode: WHEEL_DELTA_MODE.pixel });
      expect(down.steps).toBe(1);
      expect(down.state).toMatchObject({ browsedIndex: 3, appliedIndex: 2 });

      const up = wheel(opened, { deltaX: 0, deltaY: -NOTCH, deltaMode: WHEEL_DELTA_MODE.pixel });
      expect(up.steps).toBe(-1);
      expect(up.state).toMatchObject({ browsedIndex: 1, appliedIndex: 2 });
    });

    it("adds up small trackpad deltas into one step instead of stepping on every event", () => {
      let state = opened;
      const steps: number[] = [];
      for (const deltaY of [30, 30, 30, 30]) {
        const result = wheel(state, { deltaX: 0, deltaY, deltaMode: WHEEL_DELTA_MODE.pixel });
        steps.push(result.steps);
        state = result.state;
      }
      expect(steps).toEqual([0, 0, 0, 1]);
      expect(state.browsedIndex).toBe(3);
    });

    it("steps one image per notch when a notch reports more than the standard travel", () => {
      // Display scaling or a higher Windows "lines per notch" setting makes a notch report e.g. 125px.
      const dates = Array.from({ length: 10 }, (_, day) => `2026-11-${String(day + 1).padStart(2, "0")}`);
      let state = openNavigation({ dates, currentDate: dates[0] });
      const steps: number[] = [];
      for (let notch = 0; notch < 4; notch++) {
        const result = wheel(state, { deltaX: 0, deltaY: 125, deltaMode: WHEEL_DELTA_MODE.pixel });
        steps.push(result.steps);
        state = result.state;
      }
      expect(steps).toEqual([1, 1, 1, 1]);
      expect(state.browsedIndex).toBe(4);
    });

    it("starts the count afresh when the direction flips", () => {
      // 90px down, then 90px up: the up swipe must not first pay back the 90px down.
      const down = wheel(opened, { deltaX: 0, deltaY: 90, deltaMode: WHEEL_DELTA_MODE.pixel }).state;
      const upOnce = wheel(down, { deltaX: 0, deltaY: -90, deltaMode: WHEEL_DELTA_MODE.pixel });
      expect(upOnce.steps).toBe(0);
      const upTwice = wheel(upOnce.state, { deltaX: 0, deltaY: -20, deltaMode: WHEEL_DELTA_MODE.pixel });
      expect(upTwice.steps).toBe(-1);
      expect(upTwice.state.browsedIndex).toBe(1);
    });

    it("steps on a horizontal swipe too: right is newer, left is older", () => {
      expect(wheel(opened, { deltaX: NOTCH, deltaY: 0, deltaMode: WHEEL_DELTA_MODE.pixel }).state.browsedIndex).toBe(3);
      expect(wheel(opened, { deltaX: -NOTCH, deltaY: 0, deltaMode: WHEEL_DELTA_MODE.pixel }).state.browsedIndex).toBe(1);
    });

    it("steps one image per notch in line mode (three lines a notch)", () => {
      const result = wheel(opened, { deltaX: 0, deltaY: 3, deltaMode: WHEEL_DELTA_MODE.line });
      expect(result.steps).toBe(1);
      expect(wheel(opened, { deltaX: 0, deltaY: -3, deltaMode: WHEEL_DELTA_MODE.line }).steps).toBe(-1);
    });

    it("steps one image per notch in page mode (one page a notch)", () => {
      expect(wheel(opened, { deltaX: 0, deltaY: 1, deltaMode: WHEEL_DELTA_MODE.page }).steps).toBe(1);
      expect(wheel(opened, { deltaX: 0, deltaY: -1, deltaMode: WHEEL_DELTA_MODE.page }).steps).toBe(-1);
    });

    it("adds up single-line events into a step", () => {
      let state = opened;
      let steps = 0;
      for (let event = 0; event < 3; event++) {
        const result = wheel(state, { deltaX: 0, deltaY: 1, deltaMode: WHEEL_DELTA_MODE.line });
        steps += result.steps;
        state = result.state;
      }
      expect(steps).toBe(1);
    });

    it("stops at the oldest and newest image instead of wrapping", () => {
      const atNewest = browse(opened, { to: 4 });
      const pastNewest = wheel(atNewest, { deltaX: 0, deltaY: NOTCH, deltaMode: WHEEL_DELTA_MODE.pixel });
      expect(pastNewest.steps).toBe(0);
      expect(pastNewest.state.browsedIndex).toBe(4);

      const atOldest = browse(opened, { to: 0 });
      const pastOldest = wheel(atOldest, { deltaX: 0, deltaY: -NOTCH, deltaMode: WHEEL_DELTA_MODE.pixel });
      expect(pastOldest.steps).toBe(0);
      expect(pastOldest.state.browsedIndex).toBe(0);

      expect(wheel(opened, { deltaX: 0, deltaY: 10 * NOTCH, deltaMode: WHEEL_DELTA_MODE.pixel }).state.browsedIndex).toBe(4);
    });
  });

  describe("applying", () => {
    const opened = openNavigation({ dates: DATES, currentDate: "2026-12-03" });

    it("requests an apply of a clicked thumbnail and browses to it", () => {
      const { state, applyDate } = click(opened, 0);
      expect(applyDate).toBe("2026-12-01");
      expect(state).toMatchObject({ browsedIndex: 0, appliedIndex: 2 });
    });

    it("requests nothing when the applied image is clicked", () => {
      const browsedAway = browse(opened, { to: 4 });
      const { state, applyDate } = click(browsedAway, 2);
      expect(applyDate).toBeNull();
      expect(state).toMatchObject({ browsedIndex: 2, appliedIndex: 2 });
    });

    it("requests the applied image when it is clicked while another image's apply is pending, so the last click wins", () => {
      const pending = click(opened, 0).state;
      const { state, applyDate } = click(pending, 2);
      expect(applyDate).toBe("2026-12-03");
      expect(state).toMatchObject({ browsedIndex: 2, appliedIndex: 2 });
    });

    it("requests nothing again when the applied image is clicked once main answered the pending apply", () => {
      const answered = applyReplied(click(opened, 0).state, { status: "error" });
      expect(click(answered, 2).applyDate).toBeNull();
    });

    it("still requests the applied image when it is clicked while an apply is pending across a refresh", () => {
      const pending = click(opened, 0).state;
      const afterRefresh = refreshed(pending, { dates: DATES, currentDate: "2026-12-03", wallpaperChanged: false });
      expect(click(afterRefresh, 2).applyDate).toBe("2026-12-03");
    });

    it("requests an apply of the browsed image on Enter/Space", () => {
      const { state, applyDate } = activate(browse(opened, { by: 1 }));
      expect(applyDate).toBe("2026-12-04");
      expect(state).toMatchObject({ browsedIndex: 3, appliedIndex: 2 });
    });

    it("requests nothing on Enter/Space while the applied image is browsed", () => {
      expect(activate(opened).applyDate).toBeNull();
    });

    it("requests nothing in an empty gallery", () => {
      expect(activate(openNavigation({ dates: [], currentDate: undefined })).applyDate).toBeNull();
    });
  });

  describe("apply replies", () => {
    // Clicked the oldest image, then browsed on to the newest while main applied it.
    const clicked = click(openNavigation({ dates: DATES, currentDate: "2026-12-03" }), 0).state;
    const pending = browse(clicked, { to: 4 });

    it("moves the applied marker on `applied` and leaves the browsed image where it is", () => {
      const state = applyReplied(pending, { status: "applied", currentDate: "2026-12-01" });
      expect(state).toMatchObject({ browsedIndex: 4, appliedIndex: 0 });
    });

    it("leaves the applied marker and the browsed image in place on `error`", () => {
      expect(applyReplied(pending, { status: "error" })).toMatchObject({ browsedIndex: 4, appliedIndex: 2 });
    });

    it("leaves the applied marker and the browsed image in place on `superseded`", () => {
      expect(applyReplied(pending, { status: "superseded" })).toMatchObject({ browsedIndex: 4, appliedIndex: 2 });
    });
  });

  describe("refresh results", () => {
    // Applied 2026-12-03, browsed back to 2026-12-02.
    const browsing = browse(openNavigation({ dates: DATES, currentDate: "2026-12-03" }), { by: -1 });
    // The refresh brought a new image and trimmed the oldest.
    const newDates = ["2026-12-02", "2026-12-03", "2026-12-04", "2026-12-05", "2026-12-06"];

    it("keeps the browsed date when the refresh didn't change the wallpaper", () => {
      const state = refreshed(browsing, { dates: newDates, currentDate: "2026-12-03", wallpaperChanged: false });
      expect(state.dates[state.browsedIndex]).toBe("2026-12-02");
      expect(state.dates[state.appliedIndex]).toBe("2026-12-03");
    });

    it("browses to the new wallpaper when the refresh changed it", () => {
      const state = refreshed(browsing, { dates: newDates, currentDate: "2026-12-06", wallpaperChanged: true });
      expect(state.dates[state.browsedIndex]).toBe("2026-12-06");
      expect(state.dates[state.appliedIndex]).toBe("2026-12-06");
    });

    it("browses to the applied wallpaper when the browsed date left the gallery", () => {
      const onOldest = browse(browsing, { to: 0 });
      const state = refreshed(onOldest, { dates: newDates, currentDate: "2026-12-03", wallpaperChanged: false });
      expect(state.dates[state.browsedIndex]).toBe("2026-12-03");
    });

    it("browses to the newest image when neither the browsed date nor the wallpaper is in the gallery", () => {
      const onOldest = browse(browsing, { to: 0 });
      const state = refreshed(onOldest, { dates: newDates, currentDate: undefined, wallpaperChanged: false });
      expect(state).toMatchObject({ browsedIndex: 4, appliedIndex: -1 });
    });

    it("moves the applied marker to the reported wallpaper even when it says nothing changed", () => {
      const state = refreshed(browsing, { dates: newDates, currentDate: "2026-12-05", wallpaperChanged: false });
      expect(state.dates[state.appliedIndex]).toBe("2026-12-05");
      expect(state.dates[state.browsedIndex]).toBe("2026-12-02");
    });

    it("empties when the gallery is emptied", () => {
      const state = refreshed(browsing, { dates: [], currentDate: undefined, wallpaperChanged: false });
      expect(state).toMatchObject({ browsedIndex: -1, appliedIndex: -1 });
    });
  });
});
