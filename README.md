# Screens

A local canvas where you and your coding agent create, arrange, and comment on HTML designs. Works with Codex and Claude Code.

![App designs arranged on a Screens canvas](.github/assets/canvas.jpg)

Compare design directions, interact with prototypes, and leave comments for your agent. Add reference images, edit layers, or build a presentation or document.

![A presentation in Screens](.github/assets/slides.jpg)

## Install

Requires Node.js 24 or later and Chrome or Chromium for previews. Start with Codex or Claude Code already installed and configured.

```sh
git clone https://github.com/rishirsv/screens.git
cd screens
npm ci
npm run release
```

Install in your host.

### Codex

```sh
codex plugin marketplace add "$HOME/.local/share/screens/marketplace"
codex plugin add screens@screens-local
```

Ask the agent to open a Screen. The canvas opens in an interactive Screens widget inside Codex.

### Claude Code

```sh
claude plugin marketplace add "$HOME/.local/share/screens/marketplace"
claude plugin install screens@screens-local
node release/claude-desktop.mjs
```

In Claude Code, the agent opens the canvas in the Browser pane with `open_screen_in_browser`. The tool returns the local URL of the library, or of a specific Screen when given its ID. Pass `openBrowser: true` to launch the system browser instead.

`node release/claude-desktop.mjs` registers the interactive `open_screen` tool for Claude Desktop chats. Restart Claude Desktop after registration. In a chat, `open_screen` shows the canvas as a widget. The local release installer (`--install`) also updates this registration.

Try this prompt:

> Design three directions for a sign-in screen in Screens.

Leave comments on your designs, then choose **Message agent** in the Comments panel. Screens puts your open comments in a message for you to send, or copies them for you to paste.

## Explore alternatives

Select a Screen in the Library and choose **Explorations** to start or open a related Screen. To start with existing designs, select them on the canvas and choose **Explorations** → **Explore selection**. Changes stay in the exploration.

When you choose a design, select it and use **Exploration** → **Copy selection to** the original Screen. Copies appear beside the originals or as new pages. You can undo the copy in one step.

## Prototypes

Choose **Interact** (I) to use a design that has code. In the Interact panel, tune the controls your agent gave it, compare versions side by side, and choose **Keep** to save the values.

## Export

Choose **Export** beside the Screen name to download designs as PNG or HTML. With designs selected, you can export only those. Presentations and Documents also export as PDF, one page per slide. HTML downloads work offline, and links to other sites in them do nothing. Several files download as a `.zip`.

To move a Screen to another library, ask your agent to export it, then import the file there.

## Local data

Screens stores its library in `~/.screens`. Set `SCREENS_HOME` to use another folder. Your agent provider may receive prompts, tool calls, and results.

## Run from source

```sh
npm ci
SCREENS_HOME=.screens-dev npm start
```

Open the URL the service prints. The checkout's `.mcp.json` connects your agent to the development library.

```sh
npm run typecheck
npm run release:build
npm run release:verify
```

Repository skills live in [`.agents/skills`](.agents/skills). This project does not accept contributions or pull requests.

## License

[MIT](LICENSE). Third-party notices ship with the release package.
