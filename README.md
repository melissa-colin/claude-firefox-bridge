# Sidepaw

<img src="extension/icons/icon.svg" alt="" width="96">

An AI sidebar and browser agent for Firefox. It runs your own Claude Code. In English and French.

Sidepaw is an independent project. It is not made, endorsed or supported by Anthropic, Mozilla or Bitwarden.

It is a fork of [pies/claude-firefox-bridge](https://github.com/pies/claude-firefox-bridge) by Michał T, which adds:

- **A chat sidebar** (`Alt+Shift+K`). It runs your own `claude` command. It asks before Claude acts on a new site. It also lists the conversations of Claude Code on this computer, and can go on with a copy of them.
- **Courses**: follows spoken courses made with a `/teacher` skill (one folder each in `~/gdrive/.cours-teacher` or `$SIDEPAW_COURSES`, with `cours.json`, `slides.pdf` and `contexte.md`). The voice is your own ElevenReader tab: slides change with it, it stops when the course asks you to do something, you can skip slides, and it resumes where you left off. Questions go to a Claude that can read the course and its sources, not change them. Needs `pdftoppm`.
- **Files and terminal, off by default**: pick a folder in the sidebar. Claude can then read it, and asks before each command and each change. Your own Claude Code hooks, deny and ask rules apply, not your allow rules. The home folder and hidden folders are refused. An accepted command runs with all your rights, also outside the folder: read it first.
- **Console and network**: `read_console` and `read_network`.
- **Iframes**: read, click and type inside them, also when they come from another site.
- **Real key presses** (Linux, needs `xdotool`): `real: true` on `click` and `press_key`, for sites that ignore simulated events.
- **Bitwarden logins** (Linux, needs `xdotool`): `login_fill` presses Bitwarden's own shortcut, `Ctrl+Shift+L`, after you confirm in Firefox, every time. Neither Claude nor this extension opens your vault. Unlock Bitwarden first, and enter two-factor codes yourself. A password stays hidden when the page shows it, but this is not absolute: a badly made or hostile site could show it again on a later page or in an image.
- **Blocked sites**: banks, payment, health and password managers are off limits by default. Edit the list in the popup.
- **Hidden data**: valid IBANs and card numbers in page text, and secrets in logged URLs. Screenshots are not filtered.

Lets [Claude Code](https://claude.com/claude-code) use your Firefox. Claude can open pages, read them, click, type, fill forms and take screenshots, in your real browser, with your sign-ins.

This is an independent project. It is not made by Anthropic or Mozilla.

## How it works

```
Claude Code ──MCP (stdio)──▶ bridge.js mcp ──local socket──▶ bridge.js native-host ──native messaging──▶ Firefox extension ──▶ your tabs
```

- The **Firefox extension** does the work in your tabs.
- The **bridge** (`host/bridge.js`) is a small Node.js program with no dependencies. Firefox starts it when the extension starts. Claude Code starts a second copy as an MCP server. The two copies talk over a socket in `~/.claude-firefox-bridge/` that only your user account can open.

## Safety

The extension can act as you on any site where you are signed in. These limits keep that under your control:

- **Claude only uses its own tabs.** It can use tabs it opened, which go in an orange "Claude" tab group, and tabs you share from the toolbar button. A badge on the toolbar button shows when the current tab is shared. You can allow all tabs in the popup, but this is not recommended.
- **No network port.** The bridge opens no HTTP or WebSocket port, so web pages cannot reach it. The socket is in a folder that only your user can open.
- **No code execution.** There is no "run JavaScript" tool. Claude can only use the fixed actions listed below.
- **No messages from other extensions.** The extension does not accept messages from other add-ons or from web pages.
- **Only http and https.** Claude cannot open `about:`, `file:`, `javascript:` or `data:` URLs. You can share a `file:` tab that you opened yourself.
- **Hidden values.** Page reading shows form values, but not passwords, card details or one-time codes.
- **Password values are never read.** `read_page` shows only that a password field has a value.
- **Only files you allow.** `set_file` can only upload files from the folders you list (see [Uploading files](#uploading-files)).
- **You can switch it off.** Untick "Let Claude Code connect" in the popup to stop the bridge at once.

Claude Code also tells Claude to treat page content as untrusted, and to ask you before it buys something, sends messages, deletes data or enters credentials. A web page can still try to trick an AI agent (prompt injection), so watch what Claude does on sites that matter.

## Install

You need Firefox 140 or later, Node.js 20 or later, and Claude Code. Linux and macOS are tested. Windows should work, but is not tested yet.

1. Load the extension: open `about:debugging#/runtime/this-firefox`, click **Load Temporary Add-on**, and choose `extension/manifest.json` from the folder you clone in step 2. Firefox removes a temporary add-on when it closes. To keep it, [sign your copy](#signing).
2. Install the bridge:

   ```sh
   git clone https://github.com/melissa-colin/claude-firefox-bridge.git
   cd claude-firefox-bridge
   node host/install.js
   ```

   This registers the bridge with Firefox, and adds an MCP server called `firefox` to Claude Code for your user. If the `claude` command is not on your PATH, the script prints the command to run instead.
3. Restart Firefox and Claude Code. The toolbar button should show **Connected to Claude Code**.

On Linux, Firefox from Snap or Flatpak asks once for permission to start the bridge. Choose **Allow**.

If you move the folder or change your Node.js install, run `node host/install.js` again.

To remove the bridge, run `node host/install.js --uninstall`.

## Tools

| Tool | What it does |
|---|---|
| `tabs_list` | Lists the tabs Claude can use |
| `tab_open` | Opens a tab in the "Claude" group and waits for it to load |
| `tab_close` | Closes a tab |
| `navigate` | Opens a URL in a tab, or goes back, forward or reloads |
| `read_page` | Returns headings, text and interactive elements with refs such as `[e12]`, or only the visible text |
| `click` | Clicks an element by ref, CSS selector or coordinates |
| `type` | Types into an input, textarea or editable element, and can submit the form |
| `press_key` | Presses a key such as Enter, Escape, Tab or ArrowDown |
| `select_option` | Picks an option in a `<select>` |
| `scroll` | Scrolls the page or an element, or scrolls an element into view |
| `wait_for` | Waits until text or an element appears or disappears |
| `set_file` | Attaches a local file to a file upload field, only from folders you allow |
| `login_fill` | Signs in with Bitwarden, after you confirm |
| `read_console` | Lists console messages and uncaught errors |
| `read_network` | Lists requests: method, URL, status, duration, size. Never headers, cookies or bodies |
| `screenshot` | Takes a screenshot of the visible part of a tab |

### Uploading files

`set_file` can only use files in folders that you list in `~/.claude-firefox-bridge/allowed-paths`, one file or folder per line (`~` means your home folder, lines that start with `#` are comments). With no list, Claude cannot attach any file. For example:

```
~/Downloads/for-upload
```

The bridge follows symlinks before it checks the path, so a link inside an allowed folder cannot point to a file outside it. Files can be up to 700 KB.

Ask Claude something like: *"Open the Firefox tab with my Jira board and list the tickets in To Do"*. Share the tab from the toolbar button first.

## Limits

- Clicks and key presses are simulated events by default. With `real: true`, a real Enter or Space key press activates the element. Firefox must be the active window, and the element must accept the keyboard focus.
- Console and network recording starts when a tab is opened by Claude or shared.
- Only one Firefox profile can be connected at a time.
- Firefox does not let extensions use `about:` pages, `addons.mozilla.org` and some other protected pages.

## Development

```sh
npm test                 # quick tests, without Firefox
FIREFOX_BIN=/path/to/firefox npm run test:e2e   # in a separate Firefox on a virtual screen (needs Xvfb, xdotool and a claude login)
npm run lint             # Mozilla's add-on linter
npm run start:firefox    # runs Firefox with the extension loaded temporarily
npm run build            # builds the .zip for addons.mozilla.org
```

Run `node host/install.js` once first, so Firefox can find the bridge.

### Signing

Firefox only keeps signed extensions. Create API keys at <https://addons.mozilla.org/developers/addon/api/key/>, then:

```sh
WEB_EXT_API_KEY=... WEB_EXT_API_SECRET=... npm run sign
```

This sends the extension to Mozilla as an unlisted add-on (not public), and puts a signed `.xpi` in `dist/`. Open it with Firefox. Increase `version` in `extension/manifest.json` before each new signature.

If you publish your own copy of the extension, give it a new ID in `extension/manifest.json` (`browser_specific_settings.gecko.id`) and in `EXTENSION_ID` in `host/install.js`. Firefox starts the bridge only for the ID that `install.js` registers.

## Privacy

See [PRIVACY.md](PRIVACY.md).

## License

MIT
