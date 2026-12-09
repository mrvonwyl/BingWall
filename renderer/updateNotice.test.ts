import { describe, expect, it } from "vitest";
import type { UpdateStatus } from "./index.models.js";
import { updateNotice, updatesSection } from "./updateNotice.js";

describe("updateNotice", () => {
  it("offers a restart once an update is ready to install, on macOS as on Windows", () => {
    expect(
      updateNotice({ status: { state: "ready-to-install", version: "1.3.0" }, dismissedVersion: null }),
    ).toEqual({
      version: "1.3.0",
      message: "BingWall 1.3.0 is ready.",
      actionLabel: "Restart to update",
      hint: null,
    });
  });

  it("offers a download, installed by hand, when the Mac app can't update itself", () => {
    expect(
      updateNotice({
        status: {
          state: "download-available",
          version: "1.3.0",
          url: "https://github.com/mrvonwyl/BingWall/releases/tag/v1.3.0",
        },
        dismissedVersion: null,
      }),
    ).toEqual({
      version: "1.3.0",
      message: "BingWall 1.3.0 is available.",
      actionLabel: "Download",
      hint: "Install the new .dmg yourself. macOS asks you to confirm opening BingWall again.",
    });
  });

  it("offers Update for a newer version that isn't downloaded, because Automatic updates is off, on macOS as on Windows", () => {
    expect(
      updateNotice({ status: { state: "update-available", version: "1.3.0" }, dismissedVersion: null }),
    ).toEqual({
      version: "1.3.0",
      message: "BingWall 1.3.0 is available.",
      actionLabel: "Update",
      hint: null,
    });
  });

  it("stays hidden for an available update whose version was dismissed", () => {
    expect(
      updateNotice({ status: { state: "update-available", version: "1.3.0" }, dismissedVersion: "1.3.0" }),
    ).toBeNull();
  });

  it.each<UpdateStatus>([
    { state: "idle" },
    { state: "checking" },
    { state: "up-to-date" },
    { state: "downloading", version: "1.3.0" },
    { state: "check-failed", reason: "You're offline.", manual: true },
    { state: "unavailable" },
  ])("shows no notice while the status is $state", (status) => {
    expect(updateNotice({ status, dismissedVersion: null })).toBeNull();
    expect(updateNotice({ status, dismissedVersion: "1.2.0" })).toBeNull();
  });

  it("stays hidden once its version was dismissed", () => {
    expect(
      updateNotice({ status: { state: "ready-to-install", version: "1.3.0" }, dismissedVersion: "1.3.0" }),
    ).toBeNull();
    expect(
      updateNotice({
        status: { state: "download-available", version: "1.3.0", url: "https://example.test/v1.3.0" },
        dismissedVersion: "1.3.0",
      }),
    ).toBeNull();
  });

  it("comes back for any other version than the dismissed one", () => {
    expect(
      updateNotice({ status: { state: "ready-to-install", version: "1.3.0" }, dismissedVersion: "1.2.9" }),
    ).toMatchObject({ version: "1.3.0", message: "BingWall 1.3.0 is ready." });
    expect(
      updateNotice({
        status: { state: "download-available", version: "1.10.0", url: "https://example.test/v1.10.0" },
        dismissedVersion: "1.9.0",
      }),
    ).toMatchObject({ version: "1.10.0", message: "BingWall 1.10.0 is available." });
    // Releases only move forward, so a different version is the newer one: no comparing needed.
    expect(
      updateNotice({
        status: { state: "download-available", version: "1.3.0", url: "https://example.test/v1.3.0" },
        dismissedVersion: "1.10.0",
      }),
    ).toMatchObject({ version: "1.3.0" });
  });

});

describe("updatesSection", () => {
  it.each<{ status: UpdateStatus; message: string }>([
    { status: { state: "checking" }, message: "Checking for updates…" },
    { status: { state: "up-to-date" }, message: "BingWall is up to date." },
    { status: { state: "downloading", version: "1.3.0" }, message: "Downloading BingWall 1.3.0…" },
  ])("says what is happening while the status is $status.state, with no action", ({ status, message }) => {
    expect(updatesSection(status)).toEqual({ message, actionLabel: null, canCheck: true });
  });

  it("offers Restart to update once an update is ready to install, on macOS as on Windows", () => {
    expect(updatesSection({ state: "ready-to-install", version: "1.3.0" })).toEqual({
      message: "BingWall 1.3.0 is ready.",
      actionLabel: "Restart to update",
      canCheck: true,
    });
  });

  it("offers Update for a newer version that isn't downloaded, on macOS as on Windows", () => {
    expect(updatesSection({ state: "update-available", version: "1.3.0" })).toEqual({
      message: "BingWall 1.3.0 is available.",
      actionLabel: "Update",
      canCheck: true,
    });
  });

  it("offers Download when the Mac app can't update itself", () => {
    expect(
      updatesSection({
        state: "download-available",
        version: "1.3.0",
        url: "https://github.com/mrvonwyl/BingWall/releases/tag/v1.3.0",
      }),
    ).toEqual({ message: "BingWall 1.3.0 is available.", actionLabel: "Download", canCheck: true });
  });

  it("says why a manual check failed", () => {
    expect(updatesSection({ state: "check-failed", reason: "net::ERR_INTERNET_DISCONNECTED", manual: true })).toEqual({
      message: "Couldn't check for updates: net::ERR_INTERNET_DISCONNECTED",
      actionLabel: null,
      canCheck: true,
    });
  });

  it("shows no error for a failed background check, as for Refresh", () => {
    const section = updatesSection({ state: "check-failed", reason: "net::ERR_INTERNET_DISCONNECTED", manual: false });

    expect(section).toEqual({ message: "BingWall checks for updates every hour.", actionLabel: null, canCheck: true });
    expect(section).toEqual(updatesSection({ state: "idle" }));
  });

  it("says updates aren't available in an unpackaged run, with nothing to check or install", () => {
    expect(updatesSection({ state: "unavailable" })).toEqual({
      message: "Updates aren't available in development.",
      actionLabel: null,
      canCheck: false,
    });
  });
});
