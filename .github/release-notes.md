## macOS install

Pick either way. Both install the same BingWall (Apple silicon only), and both work again later to update it.

### One-line install

Open Terminal and run:

```sh
curl -fsSL https://raw.githubusercontent.com/mrvonwyl/BingWall/main/install.sh | bash
```

It downloads the latest release, quits a running BingWall, installs it into Applications and opens it, with no "Apple could not verify" warning. Run it again any time to update; your settings and history stay. You can read [`install.sh`](https://github.com/mrvonwyl/BingWall/blob/main/install.sh) first.

### Download the disk image

Download `BingWall-<version>-arm64.dmg` below, open it and drag **BingWall** to **Applications**.

macOS may say "Apple could not verify “BingWall” is free of malware" the first time you open it. That's because the Mac build is ad-hoc signed, not signed by an Apple developer. To open it anyway, either:

1. Open BingWall once. When macOS blocks it, click **Done**, then go to **System Settings → Privacy & Security**, scroll to **Security**, click **Open Anyway** and confirm.
2. Or run this in Terminal:

   ```sh
   xattr -dr com.apple.quarantine /Applications/BingWall.app
   ```

You only have to do this once: after that, BingWall updates itself without the warning.

Only do this if you trust BingWall. It collects no data and has no telemetry. It only talks to Bing (to fetch the daily image), to GitHub (to check for updates) and to your chosen search engine when you search. The code is all in the [BingWall repo](https://github.com/mrvonwyl/BingWall), so you can check it yourself.

### Updates

BingWall updates itself. When a new version is out, it downloads it in the background and offers **Restart to update** in its menu bar menu and main window; an update you ignore installs when you quit BingWall. If BingWall can't write to the folder it's in, it offers the release page instead.
