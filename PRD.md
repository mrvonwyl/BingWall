# PRD: BingWall

## Summary

BingWall is a small, installable Windows and macOS desktop app that replaces the official Bing Wallpaper app. It automatically downloads the daily Bing image and sets it as the desktop wallpaper, keeps a local history of the last 8 images (or, optionally, every image) with their metadata, and lets the user browse/select from that history — all without the bloat and annoyances of the official app.

## Motivation

The user likes Bing's daily wallpaper concept (image + description/copyright metadata + daily cycle) but finds the official Bing Wallpaper app poorly built and irritating to use. This is a from-scratch replacement, built and controlled by the user.

## Goals

- Automatically download and set the daily Bing wallpaper with zero manual interaction required
- Preserve and surface Bing's image metadata (title, description, copyright)
- Keep a local rolling history of the last 8 daily images, selectable as wallpaper, or, with "Keep all wallpapers" on, a growing archive of every image
- Ship as a proper installable app (not a script) for Windows and for macOS (Apple Silicon), both with auto-update
- Be unobtrusive: runs quietly in the background, no unnecessary prompts/notifications

## Non-goals

- Linux support
- Intel or universal macOS builds
- Per-monitor wallpaper fit-mode customization — global fit mode only for v1
- Code signing / distribution to other users beyond the author
- Backfilling images older than Bing's 8-day window: the archive starts from the first refresh with "Keep all wallpapers" on, and a longer gap between refreshes leaves a gap in it
- Capping the archive by count, age or disk size, or deleting single images from it

## User stories

1. As a user, I want the app to automatically download and set today's Bing wallpaper without me doing anything, so I always have a fresh wallpaper.
2. As a user, I want the app to keep running quietly in the system tray and start on login, so I don't have to remember to launch it.
3. As a user, I want to see the current wallpaper's date, title, description, and copyright info in the app window, so I know what I'm looking at.
4. As a user, I want to browse my stored wallpapers (the last 8 days by default, or every image since I turned on "Keep all wallpapers") and pick one to set as my current wallpaper, so I can revisit an image I liked.
5. As a user, I want to control whether a genuinely new daily image auto-overrides my manual pick (a toggle), so I can decide whether "today's image" always wins or my choice sticks.
6. As a user, I want a manual refresh button that shows me an error if the fetch fails, so I can troubleshoot without being nagged by background failures.
7. As a user, I want a one-click way to export/copy the currently displayed image into my Downloads folder (named with its date and location), so I can reuse it elsewhere.
8. As a user, I want the wallpaper applied to all my monitors (16:9 and 21:9 ultrawide) using Fill mode, understanding the ultrawide will crop some of the image.
9. As a user, I want to install this app like normal software and have it auto-update itself from new releases, so maintenance is low-friction.
10. As a developer, I want a manual, dropdown-driven release workflow on GitHub so I fully control when and how versions are cut and published.

## Functional requirements

### Image acquisition
- Fetch Bing's daily image metadata via the `HPImageArchive` endpoint for the selected market (`de-DE` by default), requesting the last 8 entries (`n=8`). There is no fallback market
- Resolve the best-fit image resolution based on the primary display (auto-detected via Electron's `screen` API), defaulting toward UHD/4K, with a manual override available in settings
- Download the resolved image and store it locally

### Local storage
- Store images and metadata under `%USERPROFILE%\Pictures\BingWallpapers\` (macOS: `~/Pictures/BingWallpapers/`)
- Images named `YYYY-MM-DD_<location>.jpg` (e.g. `2026-12-02_Die Altstadt von Valletta, Malta.jpg`), the same name the Download action uses. Characters Windows or macOS reject in file names become spaces, trailing dots and spaces are dropped, and a long location is shortened (at a word where possible) so the path stays well under Windows' 260-character limit; an image without a location is named `YYYY-MM-DD.jpg`
- A single `metadata.json` index holds title/description/copyright/copyright-link for all retained entries, plus each image's file name (`fileName`). An entry without `fileName` was stored under the earlier `YYYY-MM-DD.jpg` naming and still resolves to that file
- By default, retain the newest 8 images/entries (matching the Bing API window) plus the selected wallpaper, and prune older ones automatically; with "Keep all wallpapers" on, retain every image as an archive (see History & manual selection). Pruning deletes any `.jpg` in the data folder that no retained entry references
- Settings persist as a two-tier config: a small bootstrap pointer file in `%APPDATA%\BingWall\` (macOS: `~/Library/Application Support/BingWall/`) holding the current data-folder path, and a full `settings.json` co-located inside the data folder itself (for easy single-folder backup)

### Wallpaper application
- Set the desktop wallpaper from a separate applier process (koffi), applied to all monitors: `SystemParametersInfoW` on Windows, `NSWorkspace.setDesktopImageURL` per screen on macOS
- macOS only changes each screen's active Space, so the app re-applies the current wallpaper whenever another Space or a new display comes into view
- Use Fill fit mode globally (no per-monitor override in v1); note that ultrawide monitors will show a cropped image under Fill since Bing images are native 16:9

### History & manual selection
- Display every retained image as a picker strip in the main window
- A "Keep all wallpapers" setting (default off) governs retention: when off, refreshes trim history to the newest 8 entries (plus the selected wallpaper); when on, refreshes never trim and download only dates not stored yet, a failed download never removes a stored entry or image, and a market switch re-downloads only the dates Bing returns for the new market, leaving older archived entries untouched
- Browsing and applying are separate. The ◀/▶ buttons, the arrow keys and Home/End only move through the strip (clamped at both ends): the main window previews the browsed image (backdrop, title, description, location and credit links, Download), but the desktop wallpaper doesn't change
- Clicking a thumbnail applies it as the desktop wallpaper and browses to it; Enter/Space applies the browsed image. Clicking or activating the image that's already applied does nothing
- The strip marks the applied image ("current wallpaper", exposed as `aria-current`) separately from the browsed one. The marker moves only once main reports the apply succeeded; a failed apply shows its error and leaves both the marker and the browsed position in place
- The strip opens browsed to the applied image. After a refresh it stays on the browsed date, unless the refresh changed the wallpaper or that date left history: then it moves to the applied image
- A "Daily auto-refresh" setting (default on) applies each new daily image once: the first time BingWall sees a newer image for the selected market (at the first start of the day, or the next refresh after the day changes), it sets it as the wallpaper. A wallpaper the user picks stays until the next new daily image; later refreshes the same day leave it alone. When off, BingWall never applies a new daily image by itself. Only the settings toggle changes this setting; selecting a wallpaper never does

### App lifecycle
- Runs tray-resident; minimizing/closing the window keeps the app running in the tray
- macOS: lives in the menu bar; the Dock icon shows only while the window is open
- Registers for launch-on-login via Electron's built-in `setLoginItemSettings`, toggled by a "Launch at startup" switch in the settings pane
- On auto-launch (login), the main window starts hidden; on manual launch (double-click), it opens visibly
- Background check runs every 60 minutes and on wake/unlock; failures are retried silently on the next interval with no notifications
- A manual "Refresh" action in the main window triggers an immediate check and displays an error banner (with reason) if it fails
- An update that can be acted on shows as a dismissible notice at the top of the main window, alongside the tray / menu-bar item: "BingWall x.y.z is ready. Restart to update" on both OSes. When a Mac can't replace its own app, "BingWall x.y.z is available. Download" opens the release page instead and adds that the new `.dmg` is installed by hand. Dismissing hides it for that version until BingWall restarts; a newer version brings it back
- The settings pane's Updates section shows the running version and the update status in words, keeps offering Restart to update / Download after the notice is dismissed, and has a "Check for updates" button that checks now. Only a manual check's failure is shown, with its reason; failed hourly checks stay silent and retry. Unpackaged (development) runs never check and say updates aren't available in development
- The Updates section has an "Automatic updates" switch, on by default and kept across restarts and updates. On both OSes, on means updates download in the background and install on restart or quit; off means BingWall still checks hourly and on request and offers a newer version as "Update" (notice and Updates section) / "Update to BingWall x.y.z" (tray), downloading nothing until the user clicks it, which downloads the update and restarts into it; quitting never installs. Switching on while an update is offered starts its download; switching off after a download keeps offering Restart to update but stops install on quit. A Mac falling back to the release page offers Download either way

### Export
- A "Download" action in the main window copies the currently displayed image into the user's Downloads folder, named `YYYY-MM-DD_Location.jpg` (e.g. `2026-12-02_Die Altstadt von Valletta, Malta.jpg`)

### Tray interaction
- Left-click on the tray icon opens/focuses the main window (macOS: any click opens the menu, as menu-bar apps do; the icon is a monochrome template image)
- Right-click opens a context menu: Open BingWall, Refresh now, Open wallpaper folder, Quit. Above Quit, an update the user can act on adds one item, the same on both OSes: a downloaded update adds "Restart to update to BingWall x.y.z", which quits BingWall (rather than hiding it to the tray), installs the update silently and relaunches it, and with Automatic updates off a newer version adds "Update to BingWall x.y.z", which downloads it and then does the same; on a Mac that can't replace its own app, a newer release adds "Download BingWall x.y.z…", which opens its release page

### Packaging & distribution
- Built with Electron, packaged via `electron-builder` into a Windows NSIS installer and an ad-hoc-signed arm64 macOS app, as a DMG and a `.zip`
- No code signing for v1 (SmartScreen click-through accepted)
- Published to a public GitHub repository named `BingWall`
- Auto-update via `electron-updater`, polling the public GitHub Releases feed hourly (Windows). A newer version downloads in the background with no OS notification; the tray menu and a main-window notice then offer Restart to update, which installs it silently (keeping the install folder) and relaunches BingWall. An update the user ignores installs when BingWall next quits. With Automatic updates off, electron-updater's `autoDownload` and `autoInstallOnAppQuit` are off: a newer version is only offered, and Update downloads it and then restarts into it. macOS has no electron-updater without a Developer ID, so BingWall updates itself the same way: it checks the latest GitHub release hourly, downloads its `.zip` with Node's HTTP client (no quarantine flag) and unpacks it into a staging folder, and Restart to update (or quitting, with Automatic updates on) starts a detached helper that swaps the new app in for the old one once BingWall exits, reopening it on Restart to update. When BingWall can't write to its app's folder, runs from the mounted DMG or a translocated path, or the release has no `.zip`, it offers the release page instead
- Releases are cut via a manually-triggered GitHub Actions `workflow_dispatch` workflow with a major/minor/patch dropdown input, which builds the Windows installer and the macOS DMG in parallel and, only if both succeed, bumps the version, tags, and publishes the release with both attached

## Open questions / risks

- Resolved (checked against the live API on 2026-12-02): `de-CH` is not a Bing market. Bing doesn't reject it: it serves the generic rest-of-world feed (`_ROW` image IDs, every title `Info`, English copyright text), just as it does for a made-up market such as `xx-XX`. Since that feed is never empty, a `de-CH` → `de-DE` fallback would never trigger. `de-CH` was dropped and `de-DE` is the default; a stored `de-CH` setting is read as `de-DE`
- The endpoint returns `desc: null` in every market checked, so the description shown comes from the `copyright` text, not a separate field
- Unsigned installer will trigger Windows SmartScreen warnings on install/update — accepted tradeoff for a personal tool
- The ad-hoc-signed macOS app is blocked by Gatekeeper on first launch after a browser download until cleared once (System Settings → Privacy & Security → Open Anyway, or `xattr -dr com.apple.quarantine /Applications/BingWall.app`) — accepted for the same reason. The one-line install and self-updates download without a quarantine flag, so they aren't blocked
- macOS reports a newly set desktop image only about 100 ms later, so the applier trusts "already showing" only when its previous request was for the same image
