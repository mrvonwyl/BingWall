## macOS install

macOS may say "Apple could not verify “BingWall” is free of malware" the first time you open it. That's because the Mac build is ad-hoc signed, not signed by an Apple developer. To open it anyway, either:

1. Open BingWall once. When macOS blocks it, click **Done**, then go to **System Settings → Privacy & Security**, scroll to **Security**, click **Open Anyway** and confirm.
2. Or run this in Terminal:

   ```sh
   xattr -dr com.apple.quarantine /Applications/BingWall.app
   ```

You have to do this again after each update. The Mac build doesn't auto-update: when a new version is out, BingWall says so in a notice at the top of its main window and offers it in its menu bar menu, and you download and install the new `.dmg` yourself from [Releases](https://github.com/mrvonwyl/BingWall/releases).

Only do this if you trust BingWall. It collects no data and has no telemetry. It only talks to Bing (to fetch the daily image), to GitHub (to check for updates) and to your chosen search engine when you search. The code is all in the [BingWall repo](https://github.com/mrvonwyl/BingWall), so you can check it yourself.
