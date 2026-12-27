[Русский](README.md) · **English**

# Problet

A browser written from scratch on Electron, focused on a customizable interface and convenient work with tabs. Your own bars and buttons, spaces, tab freezing, an ad blocker, a password manager and built-in tools instead of extensions.

**Documentation (in Russian):** https://cersat.github.io/Problet/guide/

## Download

Builds for Linux, Windows and macOS appear on the [Releases](https://github.com/cersat/Problet/releases) page with every code change.

| System | File | How to run |
| --- | --- | --- |
| Linux | `.AppImage` or `.tar.gz` | Make the AppImage executable (`chmod +x Problet-*.AppImage`) and run it |
| Windows | `.exe` installer or `.zip` | Run the installer |
| macOS | `.dmg` or `.zip` | The app is not signed: on first launch open it through the context menu → “Open” |

You can update right in the browser: Settings → Updates. The check runs on startup and on a schedule (the interval is configurable; while a fresh version is still being built, you can check more often), and the settings show the changelog of the latest version. The AppImage replaces itself, a folder from the `.tar.gz` unpacks the new archive into a separate folder next to it and swaps it in only if unpacking finished completely (if the folder is writable), on Windows the installer is downloaded and launched, on macOS a `.dmg` is downloaded and the installer is opened.

## Interface language

Russian and English. Settings → Language: Auto (as in the system), Русский or English. The interface of the browser itself is translated: settings, menus, dialogs, Problet pages, the SVG editor. The language switches instantly; some of Chromium’s own system labels update after a restart (there is a button for it). The strings are kept in `pages/i18n-en.js` (Russian is the source language in the code, English is looked up in this dictionary); `node tools/smoke.js` checks the switch.

## Features

- **Tabs**: drag and drop, pinning, renaming (right click → “Rename tab”; the name stays until the tab is closed), session restore, site icons (cached), Ctrl+1…9, a list of all tabs (Ctrl+Shift+A) and reopening a closed one (Ctrl+Shift+T). Optionally a second tab with the same address is not opened and the first one is switched to instead.
- **Tab freezing**: tabs that have not been opened for a while are frozen after a chosen time (from a minute to a day), optionally on startup and when switching spaces. Frozen tabs can be unloaded from memory; the tab history is then saved to disk and the tab opens exactly where it was.
- **Incognito mode** (Ctrl+Shift+N, right click on “+”, an item in the link menu): a separate in-memory session. History, passwords, zoom and search queries are not saved, cookies are erased when the last such tab is closed. Downloads from incognito can require confirmation.
- **Bars**: three bars (tabs, tools, bookmarks), a fourth one (empty and hidden until you put buttons on it) and the page window can be arranged in any order; tabs can also go to a side bar. Every button (back, forward, reload, applets, “+”, spaces, window buttons) moves to any bar or is hidden, and the order is changed with arrows. Four flexible spacers push elements to the edges of a bar; on a bar without a spacer, tabs and bookmarks stretch, and the address bar with a spacer shrinks to the text. The tab bar can be stretched with the mouse up to double size; on a tall bar, tabs lie in two rows (or titles wrap onto several lines). The “back” and “forward” arrows are chosen in the theme from 12 SVG sets; all browser icons are SVG (`pages/icons.js`).
- **Command palette** (Ctrl+K): one line searches open tabs in all spaces, web apps, every browser command from the hotkey list and your custom buttons (with their shortcuts), settings sections, bookmarks and history. Arrows select, Enter runs, Esc closes; a query typed in the other keyboard layout is found too. The shortcut can be changed in "Hotkeys".
- **Web apps**: any site can be installed as a separate window without tabs or an address bar: right-click the page → "Install as an app", or use the command in the palette. The name, start address and icon come from the site's manifest (or from the page title and icon). A shortcut appears in the applications menu (Linux: a `.desktop` file in `~/.local/share/applications`, Windows: the Start menu), and optionally on the desktop; it opens the app in the running Problet or starts Problet straight into it. Links to other sites open as tabs in the regular window. While apps are open, closing the browser window only hides it. List, rename and remove: "Settings" → "Web apps". Apps share cookies and sign-ins with the browser.
- **Gemini and Gopher**: `gemini://` and `gopher://` addresses open right in tabs and work in the address bar, bookmarks and history like ordinary sites. Gemini: gemtext pages are shown in the dark theme, input requests work (sensitive input is not saved in history), up to 5 redirects are followed, and `http(s)` links open in a regular tab. A capsule's certificate is remembered on the first visit (TOFU); if it changes, Problet shows a warning with both fingerprints and asks whether to trust the new one. When a capsule asks for a client certificate, Problet creates one itself (EC P-256) and shows it only to that capsule and its section. Gopher: menus, search (type 7), text and binary files. Known capsules and certificates: Settings → Gemini and Gopher.
- **SerNet**: `sernet://name/path` addresses ([protocol and server](https://github.com/cersat/SerNet)) open in tabs like ordinary sites: styles, scripts, images, audio, video and downloads work, and every name has its own storage with no access to others. Files are streamed through the `sernet.dar-site.uk` relay, large ones too; proxy and DNS over HTTPS settings apply, and in a Tor tab the connection goes through Tor. If a site does not open, the page shows the reason and the SerNet error code.
- **Tor tabs** (Alt+Shift+N, right-click on “+”, or “Open link in a Tor tab” in the link menu): an incognito tab with its own in-memory session where every request, including site names and Gemini/Gopher/SerNet, goes through Tor's SOCKS port. `.onion` addresses open only there: from a regular tab they move to a Tor tab by themselves. WebRTC does not reveal the IP around the proxy; page translation, search engine suggestions and icon fetching around Tor are off; no history or sync, and add-ons do not run. Tor starts with the first such tab and stops with the last one, and its data is erased. Where tor comes from: the Problet installer (the official Tor Expert Bundle, `tools/fetch-tor.js` at build time), the system (the `tor` package, Homebrew) or a custom path in Settings → Tor; if there is none, an already running Tor service on 9050/9150 is used. Connection status: `problet://tor`. This is not Tor Browser: the browser fingerprint stays a Chromium one, and bridges are not supported yet.
- **Tab sound**: a tab that plays sound shows a speaker icon; clicking it mutes and unmutes the tab, and the same is in the tab menu and in the “Mute or unmute tab” command (which can get a shortcut). A muted tab stays muted while it is open, even after the page reloads.
- **Containers**: tabs in separate persistent stores; each container has its own cookies, site sign-ins, localStorage and cache, so you can be in two accounts on one site at once. Containers are created, renamed, colored (8 colors) and deleted in Settings → Containers; deleting one closes its tabs and erases its data. A container tab opens from the “+” menu, the link menu (“Open link in container”) and the tab menu (“Open in container”); it has a colored stripe and an icon, links from it open in the same container, and after a restart it is restored in that container. A site can be bound to a container (tab menu → “Always open … in container” or the field under the container name in the settings): from a link, a redirect or the address bar it opens only there, subdomains included; incognito and Tor are not affected. Chrome extensions do not work in container tabs.
- **Web panels**: a site (a messenger, notes, music) in a narrow panel to the left or right of the page, 300 to 560 px wide; one panel is visible at a time. A page is added with right-click → “Add page to web panels” or from the “Web panels” button menu, and the list is edited in Settings → Web panels. Open panels are not reloaded while hidden; links from a panel open as tabs; a site in a panel has no access to the browser API. The “Show or hide web panel” command toggles the last panel.
- **Page QR code**: the “Page QR code” button (can go on any bar), an item in the page menu or a command shows a QR code of the open page address to open it on a phone. The code is drawn by the browser itself (`qrcode.js`); the address is not sent anywhere.
- **Problet Share**: the open tab can be shown to other people — invited by nickname (they get a notification, and the invitation also shows in the Share popup) and/or by link (opens in Problet as a guest tab, in any other browser as a page on the Problet site). The Share popup opens with the “Problet Share” button (can go on any bar), an item in the tab menu or a command. The host can let guests control the page: their clicks, scrolling and typing happen in the host’s tab, and guest cursors with nicknames are shown over the page. A guest can’t open DevTools or change the address of their tab; the host can do both without stopping Share (guests see the new page). The tab is streamed as pictures through the Problet server (an account is needed); browser pages aren’t shown. No sound; Ctrl and Alt shortcuts stay with the guest.
- **Shared folders** (`problet://sharedfolders`): a folder on the computer can be opened to other people by link (in any browser) and/or by nickname. Read-only by default: view and download; a switch lets guests upload, rename, create folders and delete to the trash. The owner’s browser checks every request: there is no way out of the folder, links that lead outside are hidden, and the folder with Problet data can’t be shared. Files go through the Problet server in chunks and are not stored there; access ends with the browser.
- **MCP**: AI apps on this computer (Claude Code, Claude Desktop and others) can read tabs, open pages and, if allowed, click, type, run scripts and search bookmarks and history. Off by default, turned on in “Settings → AI apps (MCP)”; this computer only, access by key, a separate switch for every permission. Incognito, Tor, Problet pages, files and password fields are not visible to AI apps.
- **News**: the Problet server serves one HTML file at `/news`. The browser keeps its own copy (`news.html` in the data folder, not in the cache) and shows the news as a `problet://news` tab when the server’s answer differs from the copy. Of the blocks with `lang`, the interface language is shown; the browser’s accent colours are passed to the news page (`--accent`, `--on-accent`, `--accent-soft`); scripts in the news don’t run, links open in a new tab.
- **Auto refresh**: right-click a tab → “Auto refresh” reloads the page every 10 or 30 seconds, every minute, 5, 15 or 30 minutes or every hour; such a tab shows a timer icon. Frozen tabs and tabs that are still loading are not refreshed. The timer lasts while the tab is open and is gone after the browser restarts.
- **Custom buttons**: a button with a name and an icon (a symbol or one drawn in the editor) that opens an address, runs a script on the open page or runs any browser command from the hotkey list. It can be placed on any bar and given a hotkey.
- **Cache**: retention period, separate switches for icons, pages, images, fonts, video and audio and scripts, the cache size (with a refresh and clear button) and your own folder for it (works after a restart).
- **Pages for offline**: right click on a tab → “Save for offline”, Ctrl+Alt+S or “Save all tabs” on `problet://offline`. A page is saved as one file (with its images and styles) and opens from the list without the internet. Pages from private windows are not saved.
- **Page translation**: through Google Translate, into any language from the list (the interface language by default). Turned on by the “Page translation” button (hidden by default, place it in “Bars”), Ctrl+Shift+Y or automatically for every page: Settings → Language. The page text is sent to Google; pages already in the target language are left alone, code, `translate="no"` and input fields are not touched, and text loaded later is translated on its own.
- **Dark theme for a page**: a built-in button and Ctrl+Shift+L invert the colors of the open page; pressing again returns it to normal.
- **Read aloud**: right-click → “Read aloud” (selected text) or “Read page aloud”, or Ctrl+Alt+R (the selection, or the page when nothing is selected; press again to stop). Pause and stop sit in the address bar while reading. The built-in eSpeak NG engine works offline without system voices and reads Russian and English; four voices (two male, two female) are picked in Settings → Language. Sites and internal pages speak with the same voices through the standard speechSynthesis (Web Speech API): getVoices returns the four voices in Russian and English, with the queue, pause, cancel and word events working.
- **Address bar**: suggestions from bookmarks, history and search, a calculator (the DarCalc core is downloaded automatically) and the problet://calc page, search engine suggestions (off by default: the typed text is sent to the search engine), the number of suggestions is selectable (5…12). **Search engine prefixes**: “w cats” searches Wikipedia, “yt …” YouTube, “gh …” GitHub; the list of prefixes is edited in the search settings.
- **Spaces**: every tab belongs to a space, and each space shows only its own tabs (or all at once if they are not separated). The spaces applet picks the current one and creates, renames and deletes spaces; it opens as a tab or a popup panel.
- **Character map**: an applet on the toolbar with “Emoji” and “Symbols” modes, each with its own categories; the character is inserted into the field where the cursor was (on the page or in the address bar).
- **Star and Ctrl+D**: the bookmark is added to the default folder right away (no folder, the last chosen one or a selected folder), and a popup opens where you can change the name, move it to another or a new folder, or delete it. Optionally the star just adds or removes the bookmark without a popup.
- **Bookmark backups**: every day or week (only if the bookmarks changed), how many to keep and in which folder is selectable; restoring takes one button, and the current bookmarks are saved as a backup before that.
- **Broken bookmarks**: checks all addresses — which ones no longer open (no page, no site, file deleted) and which may be temporarily unavailable; delete them one by one or all at once.
- **Browsing history**: retention period (a week, a month, 3 months, half a year, a year or forever), clearing for the last hour, day, week, month or all time, a visit counter — tiles of frequently visited sites on the new tab with the number of visits.
- **Bookmarks and history**: folders with colors (a folder on the bar opens a popup with a list; it can be recolored, deleted, or all its bookmarks opened at once), right click on a bookmark (edit, delete, a custom icon: drawn in the SVG editor and shown instead of the site icon), import and export (JSON and HTML like Chrome and Firefox), history search. Bookmarks can be imported straight from Chrome, Edge, Brave, Vivaldi, Opera and Firefox installed on the computer (Settings, Data).
- **Downloads** (Ctrl+J): its own list, pause, cancel, show in folder. After a lost connection or a browser restart a download continues from the same place if the site supports it, otherwise it starts over. A cancelled or failed download is fetched again with the “Retry” button.
- **File manager** (`problet://files`, or a folder opened as an address): a sidebar with standard folders, drives and pinned folders, back/forward and typing a path, list or tiles with previews, selection with the mouse and keyboard, new folder and file, cut/copy/paste, rename, trash and permanent delete, drag and drop into folders, a right-click menu, a terminal in the folder. Files the browser can show open in a tab, others in the system app. Problet can be made the default file manager (Linux, Windows): Settings → Data.
- **Safe mode**: without a restart turns off extensions (their background processes do not start) and addons, custom buttons and their keys, changed shortcuts, the bar layout, interface scale, automatic updates (updating with the button still works), auto-translation, the blocker and banner hiding. Saved settings are not changed. It is turned on with a button in the error window, in the debug menu or by starting `problet --safe-mode`; exit with the badge in the address bar or the button at the top of the settings.
- **Graphic editor** (`problet://svgedit`): an editor in the spirit of Scratch’s “Costumes” — shapes, brush, text, fill, gradients, layers, undo. `.svg` opens in vector mode, `.png` in raster mode right away. The “Properties” panel on the right:
  - exact X, Y, width and height of the selection (keeping proportions), rotation by a given angle, opacity;
  - alignment to edges and centers (one shape — to the canvas, several — to the common frame) and equal gaps between shapes;
  - boolean operations on paths: unite, subtract, intersect, exclude;
  - inserting an image from disk (svg, png, jpg, gif, webp) as a new shape;
  - an icon catalog: all Problet icons, arrows and common symbols with search, color and line width;
  - SVG code: show, edit by hand and apply;
  - copying PNG to the clipboard, PNG background (transparent, white, black), rounding coordinates when saving (files get smaller).

  Saves to a file (Ctrl+S), “Save as” (Ctrl+Shift+S), exports to PNG ×1…×8 (Ctrl+Shift+E), copies the code. It is also used to draw custom icons for bookmarks and buttons: if a bookmark has a site icon, drawing starts from it. Based on [scratch-paint](https://github.com/TurboWarp/scratch-paint) (TurboWarp, GPL-3.0); its license is in `pages/svgedit.LICENSE.txt`, and the build is described in `tools/paint/build.sh`.
- **Zoom**: remembered for each site.
- **Screenshot** of the whole page (Ctrl+Shift+S) and an **area screenshot** (Alt+Shift+S: select a piece with the mouse and it is on the clipboard), **page source** (Ctrl+U), **developer tools** (F12).
- **Find in page** (Ctrl+F) with a counter.
- **Print** (Ctrl+P) and **save as PDF** (Ctrl+Alt+P).
- **Problet addons**: its own extension format (`addon.json`) with its own API: scripts on pages, a background, buttons on bars, files, system commands, unrestricted network. An addon asks permission for dangerous actions. They are installed from the [ProbletAddons](https://github.com/cersat/ProbletAddons) catalog, by a link to `addon.json` or from an archive: Settings → Extensions → “Add a Problet addon”. The format and API are described in the catalog’s README.
- **the `problet` object and `isProblet`**: the `problet` object with `isProblet` is always visible to sites, while `window.isProblet` is set only when the browser is not disguised as another one. On problet.dar-site.uk the object also has `os` and `arch` (real ones, regardless of disguise). Internal `problet://` pages and the toolbar get the browser API as the `problet` object (formerly `api`).
- **`problet` command**: on start Problet creates a terminal command (Linux: `~/.local/bin/problet`, Windows: `problet.cmd` added to the user PATH). It starts the browser, passes all arguments through unchanged and waits until the browser closes; `problet --detach …` starts the browser in the background and returns the terminal at once without printing anything. Keys: `problet --focus` brings the open Problet window to the front (if the browser is closed, just starts it), `problet --terminal-folder <folder>` opens the Problet terminal in that folder (relative paths and `.` are counted from the folder where the command was typed), `problet --terminal <command>` runs the command in a new Problet terminal (everything after `--terminal` is the command). If the browser is already open, the keys work in it at once: on Linux the command hands them to the browser itself without starting a second copy of the program.
- **Login templates**: in Settings → Passwords you set a list of logins, and on the login field of an account-creation form Problet offers to fill one of them in.
- **Chrome extensions**: unpacked folders with manifest.json or a link from the Chrome Web Store. On an extension’s store page Problet shows an “Install in Problet” button. Each extension has its own button, which can be moved in “Bars” and opens the extension’s window when pressed. Not all APIs are supported: missing ones are replaced with stubs, so complex extensions may not work fully.
- **Hotkeys**: every shortcut can be reassigned in the settings.
- **Ad and tracker blocker**: lists of domains and paths, hides ad blocks on pages, cuts ads on YouTube, ads are replaced with an “Ad blocked” stub, and you can add your own block list. A separate switch hides cookie consent banners. The blocker itself is off by default.
- **Warning about insecure sites**: going to `http://` can optionally show a warning page first.
- **Privacy**: the Do Not Track header, disguise as Chrome, Problet or Firefox (User-Agent, Sec-CH-UA and `navigator`). The Chrome version is taken from the real engine.
- **Internet**: “HTTPS only” (http addresses open over https, with a warning if that fails), disguise as a browser and Do Not Track are in Settings → Internet.
- **Cookies and passwords**: a cookie manager (`problet://cookies`: view, delete one, all cookies of a site, or everything) and a password leak check (only 5 characters of the hash are sent), plus repeated and short password detection.
- **Window buttons**: style (as in the system, Problet, circles, flat), order (Windows, macOS, custom) and size.
- **Picture in picture**: an item in the context menu on a video.
- **Password manager**: an encrypted vault (AES-256-GCM, key from the master password via scrypt), saving and filling through a popup (when the vault is locked it asks for the master password), two-step sign-in (username first, then password) is filled too, **one-time 2FA codes** (TOTP): the key is kept in the same vault, Problet computes the code itself and fills it into the code field on the site, export and import to CSV with a master password check. Passkeys are kept there too: Problet creates and stores them itself, shows a confirmation window, and syncs them together with the passwords. Several passwords for one domain are collected into an expandable group on the passwords page.
- **Problet account and sync**: Settings → Sync. An account is a nickname and a password; bookmarks, spaces, settings and passwords can be synced between devices. Data is stored on the Problet server encrypted only (AES-256-GCM, the key is derived from the account password in the browser); the server never receives the password. A forgotten account password cannot be recovered. Passwords are merged only while the vault is open. The same section has the list of account devices and open-tab sync; bookmarks, spaces and tabs can be viewed (and the password changed) on the account site (`/account/`). Signing in and restoring from a file are also on the welcome screen. The "Approve sign-ins on a new device" switch makes a sign-in on a new device (or on the account site) wait for approval, with a code, on an old one.
- **Support**: Settings → Support. A bug or an idea can be sent right from the browser: the Problet server creates an issue on GitHub from a template; the version and system info are optional.
- **Spaces**: every space except the main one has "Incognito" (new tabs open as incognito) and "Local" (not synced) switches.
- **Site permissions**: Settings → Site permissions — defaults (ask, allow, block) for camera, microphone, location, notifications, clipboard, screen recording and MIDI, plus per-site exceptions.
- **Browser export**: Settings → Data → Export browser — everything (data, password vault, addons, offline pages and, with a file password, the account sign-in) in one `.problet` file; import from settings or from the welcome screen.
- **Themes**: dark and light, pastel accents or your own color from a palette, background tint (neutral, warm, cool, deep — pure black for OLED or pure white), high contrast, interface scale from 80 to 150 % (bars and browser windows; pages are scaled separately), a choice of “back” and “forward” arrows. Eight ready-made theme sets (Problet, Midnight, Warm evening, Northern, Forest, Sharp, Paper, Day) and your own sets: the current theme is saved under a name and applied with one click.
- **Default browser**: a button in “Data” (on Linux, for the AppImage it creates a shortcut and assigns it).
- **Task manager** (Shift+Esc, `problet://tasks`): how much memory and CPU the tabs, extensions, addons and the browser itself use. If several tabs live in one process, one figure is shown for all of them.
- **Service pages**: `problet://settings`, `bookmarks`, `history`, `downloads`, `passwords`, `version`, `spaces`, `files`, `svgedit`, `offline`, `tasks`. A non-existent service page shows a neat 404 error with the “Maze” mini-game (also at `problet://game`). If you click the version seven times in the card on `problet://version`, the debug menu opens (`problet://version/debug/`): forced update, clearing cookies and site data, resetting settings, removing extensions and addons, safe mode.

## Good to know

- The disguise changes the headers and what JavaScript sees in the main window of a page. It does not apply inside iframes of other sites, and the engine itself stays Chromium.
- The master password is not stored anywhere. If you forget it, the passwords cannot be recovered.
- The passwords CSV is not encrypted, and it holds the 2FA keys next to the passwords: delete the file after the transfer.
- Passkeys are software ones: they live in the encrypted vault and work on https and localhost. Hardware security keys (YubiKey) and the login-field suggestion are not supported. Passkeys are not included in the CSV export.
- Password filling works only in the main window of a page and only at the same address (scheme, host and port) where the password was saved.

## Building from source

Node.js is required.

```
npm install
npm start
```

Installation files:

```
npm run dist
```

Builds for all systems are made by GitHub Actions: every change to `main` updates the `latest` release, and a `v*` tag creates a release with that version.

End-to-end check without a window: `node tools/smoke.js` runs the browser in `--headless` mode and goes through settings, bookmarks, the explorer, files, the blocker, downloads, passwords, spaces, addons and a restart. On Linux without a display, run it through `xvfb-run`.

The graphic editor is rebuilt with the `tools/paint/build.sh` script (git and npm are needed); the result is `pages/svgedit.js`.

## Data

Settings, bookmarks, history and the session are in `data.json`, passwords in `vault.json`, addons in the `addons` folder, their data in `addon-data` (in the app data folder, whose path is shown on the `problet://version` page).

## Headless mode

`problet --headless` runs the browser hidden, without a display, with a disposable profile (it is deleted on exit; your own profile is set with `--user-data-dir=`). You can run as many copies as you like.

A one-off load with a JSON report to stdout:

```
problet --headless --fetch=https://example.com --runs=3 --wait=4000 --adblock --text --shot=page.png --eval="document.title"
```

The report has the title, the final address, the load time and a summary of requests by host: how many requests and how many of them were blocked (`hosts`). `--runs` repeats the load from a clean slate, `--size=1280x800` sets the page size. `--insert=code` (or a path to a `.js` file) inserts a script that runs on every opened page before its own scripts; it works in the HTTP control mode too.

HTTP control: `problet --headless [--control-port=N]` prints a `PROBLET_HEADLESS {url, port, token, pid}` line to stdout and writes the same to `/tmp/problet/headless.json`. The token is passed in the `x-token` header.

| Request | What it does |
| --- | --- |
| `GET /tabs` | list of tabs |
| `POST /open {url, wait}` | open an address in a new tab and wait for it to load |
| `POST /eval {tab, js}` | run JS on the page |
| `GET /text?tab=` | page text |
| `GET /screenshot?tab=` | PNG screenshot |
| `GET /requests?clear=1` | summary of requests by host |
| `GET /console?clear=1` | errors and warnings from page consoles (in `--fetch` — the `console` field) |
| `GET /log?lines=200` | tail of the `/tmp/problet/log` log |
| `POST /close {tab}` | close a tab |
| `POST /quit` | quit |
