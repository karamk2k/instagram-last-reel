# IG Last Reel

Browser extension (Manifest V3) for Instagram that remembers the last Reel you watched per user, then helps you jump back to that Reel's position on the profile Reels grid.

## Features

- Tracks last watched Reel per username.
- Adds a profile button: `Go to last watched Reel location`.
- Opens `/<username>/reels/` and auto-scrolls to the saved Reel tile.
- Briefly highlights the matched Reel tile.
- Works in Firefox and Chrome (via `browser-polyfill.js`).

## Project Files

- `manifest.json`: extension manifest (MV3).
- `browser-polyfill.js`: maps `browser` to `chrome` when needed.
- `content.js`: main Instagram content script logic.

## Load In Firefox

1. Open `about:debugging`.
2. Click `This Firefox`.
3. Click `Load Temporary Add-on`.
4. Select `manifest.json`.

## Load In Chrome

1. Open `chrome://extensions`.
2. Enable `Developer mode`.
3. Click `Load unpacked`.
4. Select this project folder.

## Usage

1. Open Instagram and watch a Reel.
2. Go to that profile.
3. Click `Go to last watched Reel location`.
4. Extension navigates to the profile Reels grid and finds the saved Reel location.

## Notes

- Instagram is a SPA and updates DOM frequently; the script includes polling and observers for reliability.
- If behavior seems stale after edits, reload the extension and refresh Instagram.
