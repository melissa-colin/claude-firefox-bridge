# Sidepaw

<img src="extension/icons/icon.svg" alt="" width="96">

**Claude next to your pages in Firefox.** Ask about the page you are on, let Claude click and fill in forms for you, or follow a course read out loud, with slides that change by themselves.

Sidepaw runs your own [Claude Code](https://claude.com/claude-code). In English and French. Linux is tested, macOS and Windows are not yet.

## Install

You need Firefox 140 or later, [Node.js](https://nodejs.org) 20 or later, and Claude Code, signed in.

**1. The extension.** Download `sidepaw.xpi` from the [latest release](https://github.com/melissa-colin/claude-firefox-bridge/releases/latest) with Firefox, and click **Add**.

**2. The program on your computer.** In a terminal:

```sh
git clone https://github.com/melissa-colin/claude-firefox-bridge.git ~/sidepaw
cd ~/sidepaw
node host/install.js
```

It connects Firefox to Claude Code, adds the `/teacher` skill, and lists what is missing for the optional features.

**3. Restart Firefox.** If it asks for permission to start the program, choose **Allow**. A welcome page says when everything is connected. You find it again under **Help** in the Sidepaw button.

## Use it

### Chat about a page
Press `Alt+Shift+K`, or click the Sidepaw button. Try *"Summarize this page"*, *"Find the cheapest option"* or *"Check the console for errors"*. Before Claude acts on a new site, Sidepaw asks you.

- Choose any model of your Claude Code, even in the middle of a conversation.
- Find your past conversations, and those of Claude Code on this computer. Sidepaw goes on with a copy: the original is not changed.
- Attach images, PDF, Word, Excel, PowerPoint or text files: use the paper clip, drop them, or paste a picture.
- Ask for a file (*"make me a table of this"*, *"a one-page PDF plan"*): it appears in the chat, with buttons to download it or save it as a PDF.
- Write your next message during a reply: it is sent when the reply ends.
- To work on files, choose a folder above the text box. Claude can then read it, and asks before each command and each change.

### Follow a course
1. In Claude Code, type `/teacher` and a subject: `/teacher photosynthesis, for a biology exam on 12 June`. Answer its questions. It writes the slides and the narration.
2. In Firefox, click the Sidepaw button, then **Courses**. Your course is there.
3. The voice comes from your own [ElevenReader](https://elevenreader.io) account: sign in there once. The first time, click **Add it to ElevenReader**, then press play.

The slides follow the voice, and the text is shown with the passage being read. At a question the voice stops: write your answer, and Claude corrects it. If it is right, the voice goes on by itself. You can skip a slide, ask anything about it, and come back later to where you stopped.

ElevenReader's free plan has a monthly limit of listening hours. Sidepaw uses its website as you would, so it may need an update when the site changes.

### Use Firefox from Claude Code
In a terminal, Claude Code gets a `firefox` server. Ask it: *"Open my Jira board in Firefox and list the tickets in To Do"*. It uses the tabs it opens, and those you share from the Sidepaw button.

## If something does not work

| What you see | What to do |
|---|---|
| "Not connected" | Run `node host/install.js` again in the Sidepaw folder, then restart Firefox. Do this too after moving the folder or updating Node.js. |
| "Claude Code was not found" | Install Claude Code, run `claude` once to sign in, then run the installer again. |
| The voice does not start | Open the ElevenReader tab once and press play there: Firefox blocks sound in a tab you have not used. |
| A course is not in the list | Run `node host/install.js --check` to see which folder is used. |

`node host/install.js --check` lists what is installed and changes nothing.
`node host/install.js --courses <folder>` changes the course folder (default `~/Sidepaw/courses`).
`node host/install.js --no-teacher` leaves the skill out. If you already have a `/teacher` skill, or changed this one, it is never replaced.
`node host/install.js --uninstall` removes Sidepaw. Your courses stay.

## Safety

Sidepaw can act as you on the sites where you are signed in. These limits keep you in control:

- **Only its own tabs.** It sees the tabs it opened, and the ones you share. "Give access to all my tabs" removes this limit: leave it off.
- **Blocked sites.** Banks, payment, health and password managers are off limits by default. Edit the list from the Sidepaw button.
- **Files and terminal are off** until you choose a folder. Each command is then shown before it runs. Once accepted, a command has all your rights, also outside the folder: read it first. Your own Claude Code hooks, ask and deny rules apply, not your allow rules.
- **Hidden values.** Passwords, card fields and one-time codes are not read. Valid IBANs and card numbers are hidden in text, not in screenshots.
- **Bitwarden sign-in** (Linux): Sidepaw presses Bitwarden's own shortcut after you confirm, each time. It never opens your vault. A badly made or hostile site could still show a password on a later page.
- **No network port.** The program talks to Firefox and Claude Code through a socket that only your user can open.

A web page can try to trick an AI agent. Refuse what you did not ask for. What Claude reads is sent to Anthropic, under your own account. See [PRIVACY.md](PRIVACY.md).

## For developers

```
Claude Code ──MCP──▶ bridge.js mcp ──local socket──▶ bridge.js native-host ──native messaging──▶ extension ──▶ your tabs
                                                             └──▶ claude (chat and courses)
```

`extension/` is the Firefox extension, `host/` the local program (Node.js, no dependencies), `skills/teacher/` the skill.

```sh
npm test                                        # quick tests, without Firefox
FIREFOX_BIN=/path/to/firefox npm run test:e2e   # in a separate Firefox (needs Xvfb, xdotool and a claude login)
npm run lint                                    # Mozilla's linter
WEB_EXT_API_KEY=... WEB_EXT_API_SECRET=... npm run sign   # signs an unlisted copy at addons.mozilla.org
```

To try your changes, load `extension/manifest.json` from `about:debugging#/runtime/this-firefox`. To publish your own copy, change the ID in `extension/manifest.json` and in `host/install.js`.

**Tools for Claude Code**: `tabs_list`, `tab_open`, `tab_close`, `navigate`, `read_page`, `click`, `type`, `press_key`, `select_option`, `scroll`, `wait_for`, `set_file`, `login_fill`, `read_console`, `read_network`, `screenshot`. They work in iframes too. `set_file` only uploads files from the folders listed in `~/.claude-firefox-bridge/allowed-paths`, one per line.

**A course** is a folder with `cours.json` (narration cut by slide and by pause), `slides.pdf`, `contexte.md` and `sources/`. `skills/teacher/template/publish.py` writes it.

## Credits

A fork of [claude-firefox-bridge](https://github.com/pies/claude-firefox-bridge) by Michał T. MIT license.

Sidepaw is an independent project. It is not made, endorsed or supported by Anthropic, Mozilla, ElevenLabs or Bitwarden.
