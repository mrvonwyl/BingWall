import { describe, expect, it } from "vitest";
import type { UpdateStatus } from "./index.models.js";
import { updateNotice } from "./updateNotice.js";

describe("updateNotice", () => {
  it("offers a restart once a Windows update is ready to install", () => {
    expect(
      updateNotice({ status: { state: "ready-to-install", version: "1.3.0" }, dismissedVersion: null }),
    ).toEqual({
      version: "1.3.0",
      message: "BingWall 1.3.0 is ready.",
      actionLabel: "Restart to update",
      hint: null,
    });
  });

  it("offers a download, installed by hand, once a newer macOS release is out", () => {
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

  it.each<UpdateStatus>([
    { state: "idle" },
    { state: "checking" },
    { state: "up-to-date" },
    { state: "downloading", version: "1.3.0" },
    { state: "check-failed", reason: "You're offline." },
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

  it("comes back for a newer version than the dismissed one", () => {
    expect(
      updateNotice({ status: { state: "ready-to-install", version: "1.3.0" }, dismissedVersion: "1.2.9" }),
    ).toMatchObject({ version: "1.3.0", message: "BingWall 1.3.0 is ready." });
    expect(
      updateNotice({
        status: { state: "download-available", version: "1.10.0", url: "https://example.test/v1.10.0" },
        dismissedVersion: "1.9.0",
      }),
    ).toMatchObject({ version: "1.10.0", message: "BingWall 1.10.0 is available." });
  });

  it("stays hidden for a version older than the dismissed one", () => {
    expect(
      updateNotice({
        status: { state: "download-available", version: "1.3.0", url: "https://example.test/v1.3.0" },
        dismissedVersion: "1.10.0",
      }),
    ).toBeNull();
  });
});
