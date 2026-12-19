# BingWall

BingWall is a small Windows and macOS desktop app that replaces the official Bing Wallpaper app. It downloads the daily Bing image, sets it as your desktop wallpaper, and keeps the last 8 images so you can browse them and pick one. Browsing the gallery previews an image in the window without touching your desktop; click a thumbnail (or press Enter) to set it as your wallpaper. Turn on **Keep all wallpapers** in the settings to keep every image instead and build up an archive in the data folder. A refresh deletes any other `.jpg` in the data folder, so don't store your own images there.

## Download

Get the latest version from [GitHub Releases](https://github.com/mrvonwyl/BingWall/releases/latest). Pick the file for your OS:

| OS | File |
| --- | --- |
| Windows | `BingWall-Setup-<version>.exe` |
| macOS (Apple silicon) | `BingWall-<version>-arm64.dmg` |

## Install

The builds aren't signed with a paid developer certificate, so macOS and Windows warn you the first time you open a BingWall you downloaded in your browser. The one-line installs avoid that warning; for a browser download, the steps below show how to open it anyway.

Only do this if you trust BingWall. It collects no data and has no telemetry. It only talks to Bing (to fetch the daily image), to GitHub (to check for updates) and to your chosen search engine when you search. The code is all here, so you can check it yourself.

### macOS

Pick either way. Both install the same BingWall, and both work again later to update it. BingWall needs a Mac with Apple silicon.

#### One-line install

Open Terminal and run:

```sh
curl -fsSL https://raw.githubusercontent.com/mrvonwyl/BingWall/main/install.sh | bash
```

It downloads the latest release, quits a running BingWall, installs it into **Applications** (or the **Applications** folder in your home folder when you can't write to the main one) and opens it. macOS shows no "Apple could not verify" warning, because files `curl` downloads aren't marked as coming from the internet. Run it again any time to update to the latest release; your settings and history stay. You can read [`install.sh`](install.sh) before you run it.

#### Download the disk image

1. Download `BingWall-<version>-arm64.dmg` from the [latest release](https://github.com/mrvonwyl/BingWall/releases/latest).
2. Open the `.dmg` and drag **BingWall** to **Applications**.
3. Open BingWall.

If macOS says **"BingWall" Not Opened** ("Apple could not verify “BingWall” is free of malware"), click **Done** and use one of these fixes:

1. **Open Anyway (recommended):** open BingWall once so macOS blocks it, then go to **System Settings → Privacy & Security**, scroll to **Security**, and click **Open Anyway** next to the BingWall message. Confirm, and BingWall opens.
2. **Terminal:** remove the quarantine flag, then open BingWall as usual:

   ```sh
   xattr -dr com.apple.quarantine /Applications/BingWall.app
   ```

Why: the Mac build has no Apple Developer ID signature and isn't notarized; it's only ad-hoc signed. macOS blocks apps like that when they're downloaded from the internet. You only have to do this for a `.dmg` you download in your browser: BingWall's own updates and the one-line install open without the warning.

#### Updates on macOS

The Mac build updates itself, like the Windows build. BingWall checks for a new version every hour and downloads it in the background. Once it's downloaded, the menu bar menu offers **Restart to update to BingWall x.y.z**, and a notice at the top of the main window offers **Restart to update**: click either and BingWall quits, swaps in the new app in the same folder and reopens on the new version with your settings and history. It opens without the "Apple could not verify" warning, and **Launch at startup** keeps working. If you ignore it, the update installs the next time you quit BingWall. With **Automatic updates** off, see [Updates](#updates).

BingWall can only replace itself when it can write to the folder it's in. When it can't, or when you run it straight from the mounted `.dmg`, the notice and the menu offer **Download** instead, which opens the release page: run the one-line install again, or download and install the new `.dmg` as above.

### Windows

Pick either way. Both install the same BingWall into your user profile, and both work again later to update it.

#### One-line install

Open PowerShell and run:

```powershell
irm https://raw.githubusercontent.com/mrvonwyl/BingWall/main/install.ps1 | iex
```

It downloads the latest release's installer, stops a running BingWall, installs silently and starts BingWall. It asks nothing, needs no admin rights and shows no SmartScreen warning, because files PowerShell downloads aren't marked as coming from the internet. Run it again any time to update to the latest release; your settings and history stay. You can read [`install.ps1`](install.ps1) before you run it.

#### Download the installer

1. Download `BingWall-Setup-<version>.exe` from the [latest release](https://github.com/mrvonwyl/BingWall/releases/latest).
2. Run it. If SmartScreen shows **"Windows protected your PC"**, click **More info**, then **Run anyway**.
3. Follow the installer.

#### Updates on Windows

The Windows build updates itself. BingWall checks for a new version every hour and downloads it in the background, without a notification. Once it's downloaded, the tray menu offers **Restart to update to BingWall x.y.z**, and a notice at the top of the main window offers **Restart to update**: click either and BingWall installs the update silently, keeping your install folder, and reopens on the new version with your settings and history. If you ignore it, the update installs the next time you quit BingWall. With **Automatic updates** off, see [Updates](#updates).

## Updates

The settings pane's **Updates** section shows which version you're running and its update status. **Check for updates** checks right away instead of waiting for the hourly check.

The **Automatic updates** switch in the same section is on by default, on both macOS and Windows:

- **On:** new versions download in the background and install when you restart to update or quit BingWall, as described above.
- **Off:** BingWall still checks every hour and when you click Check for updates, and offers a new version in the main-window notice, the tray or menu bar menu and the Updates section as **Update to BingWall x.y.z**. Nothing downloads until you click **Update**, which downloads the new version and then restarts into it. Quitting BingWall never installs anything.

Switching it on while an update is offered starts the download right away. Switching it off after an update has downloaded keeps offering **Restart to update**, but quitting no longer installs it. A Mac that falls back to the release page (see [Updates on macOS](#updates-on-macos)) offers **Download** either way.

## Releasing

Releases are cut with the **Release** workflow, started by hand from `main` with a patch, minor or major bump. It builds the Windows installer and the macOS disk image, and only when both pass does it push the version commit and tag and publish the release.

Sometimes GitHub never hands the macOS job a runner and cancels it after about 15 minutes ("The job was not acquired by Runner…"). When that is the only reason a Release or CI run failed, the **Retry macOS runner** workflow re-runs the run's failed jobs on its own, at most twice, so such a run can show up to three attempts. A run with a real failure, one you cancelled, or a Release started off `main` is never retried. The workflow's log says why it did or didn't retry.
