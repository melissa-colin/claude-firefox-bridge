# Privacy policy

Browser Bridge for Claude Code has no server and collects nothing for its developer.

## What the extension reads

When Claude Code asks for it, the extension reads the tabs that Claude may use: tabs Claude opened, and tabs you shared with it. If you choose "Let Claude use all my tabs", that includes all tabs. It reads:

- the page title and URL
- the page text and its links, buttons and form fields (never the values of password fields)
- screenshots of the visible part of the tab
- console messages, and the method, URL, status and timing of network requests (never headers, cookies or bodies)

For a Bitwarden login, the password goes from Bitwarden to the page. The content script reads it inside the page only, to hide it in what it returns. It is never sent to the bridge or to Claude, and never stored.

It never reads the sites in your blocked list. It hides valid IBANs and card numbers in text, but not in screenshots.

## Where the data goes

The extension sends this data only to the bridge program on your own computer. The bridge passes it to Claude Code, which you run yourself. Claude Code sends it to Anthropic as part of your conversation, under your agreement with Anthropic or your other model provider. The extension and the bridge do not send data anywhere else.

## What is stored

The extension stores its settings in Firefox: the switches of the popup, the blocked sites, the chat model and your conversations (up to 200). Claude Code also keeps its own copy of each conversation on your computer, with the pages and screenshots it read, so that you can go on later. It includes the files you attach. The files that Claude gives you are kept in the bridge program's folder. Deleting a conversation in the sidebar deletes all of this. The sidebar also reads the conversations of Claude Code on your computer, to list them. They are never changed or deleted. If you pick a folder, Claude can read its files, and what it reads is sent to Anthropic like the pages. The course page reads the courses of your course folder, remembers where you stopped, and only sends the text of a course to ElevenReader when you click to add it. Console and network logs stay in memory.

## Contact

Open an issue at https://github.com/melissa-colin/claude-firefox-bridge/issues.
