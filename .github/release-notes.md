## macOS install

macOS may say "Apple could not verify “BingWall” is free of malware" the first time you open it. That's because the Mac build is ad-hoc signed, not signed by an Apple developer. To open it anyway, either:

1. Open BingWall once. When macOS blocks it, go to **System Settings → Privacy & Security** and click **Open Anyway**.
2. Or run this in Terminal:

   ```sh
   xattr -dr com.apple.quarantine /Applications/BingWall.app
   ```

You have to do this again after each update. The Mac build doesn't auto-update, so download new versions from [Releases](https://github.com/mrvonwyl/BingWall/releases).

Only do this if you trust BingWall. It collects no data and has no telemetry. It only talks to Bing (to fetch the daily image), to GitHub (to check for updates) and to your chosen search engine when you search. The code is all here, so you can check it yourself.
