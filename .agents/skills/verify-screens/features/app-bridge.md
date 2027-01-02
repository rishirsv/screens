# MCP App bridge

A stand-in host relays MCP Apps messages to the real adapter while the canvas runs in an embedded view with no service or frame-origin access.

## Sub-features

- `bridge-live`: the view is the adapter's `ui://` resource, opened by `open_screen` as Codex's global entrypoint on the Screen it names, and `get_view` without a Screen ID finds it, even while a browser tab on another Screen, or on the same Screen, is newer. `open_screen` with no Screen moves an open view back to the library. Going back to the library means `get_view` no longer finds that Screen open. A draft streamed in quick parts shows progress before it commits. Library links navigate inside the view, and a page with no stored poster gets its cover through the relay. Agent updates arrive live, anchored comments and text edits commit through the relay without opening the index, a person’s drag stays pending through the service commit, the agent reads the selection after a reconnect, teardown releases the view, a dropped image uploads in chunks, snapshot assets load, a doctype page renders in standards mode, a focused page with blocked native scrolling hands wheel input back to the canvas, and isolation blocks network access.

- Both: Copy as image gets a design’s 2x PNG through the relay and puts it on the clipboard. When the host refuses the clipboard, the view hands it the same PNG as a file (`bridge-live`), or reports the failure when the host saves no files (`bridge-claude`).

- `bridge-chat`: in a chat with OpenAI's extensions, Message agent attaches the saved open comments and adds the request to the draft once, without sending. Later edits, new comments and resolves replace the attachment. A comment the person removes in the chat stays out, also after a remount, and removing them all stops the updates. An unsaved comment goes nowhere. Leaving the Screen stops everything still waiting to go to the chat. The bottom controls stay above a floating message box.

- `bridge-chat-claude`: in a chat with standard messages only, Message agent sends one message with the comments in its text, at most 8,000 characters, and never says it was sent. After a refusal it does not try again and offers Copy.

- Both: when the host offers its large view, the view asks for it on load. If the host refuses because no click or key press came with the request, the view asks once more on the first press, with the press stamp. It stops asking once the host grants the view.

- Both: Interact works in the embedded view (`interact`). A control changes the live page, Keep saves through the relay without reloading it, and two versions compare side by side.

- Both: Export hands the file to a host that saves files (`bridge-live`), and otherwise says to open the Screen in a browser (`bridge-claude`).

- `bridge-claude`: the Claude adapter opens the same interactive library and Screen, relays edits and events, and returns a working browser fallback.

- `bridge-no-relay`: a host that shows the view but delivers none of its tool calls, as the Claude desktop Code tab does for servers that Claude Code starts. The view shows the local URL from the tool result, even when the host sends only its text, and "Open in browser" asks the host to open that URL, which opens the same Screen in the browser canvas.

## How to get to it (user POV)

- Open the canvas in an MCP Apps host, open a Screen and work with an agent.

## Driving it with screens-cli

```screens id=bridge-live
probe bridge
expect last.exports=true last.interact=true last.largeView=true last.copyImage=true last.copyFallback=true last.annotations=true last.focusedWheel=true last.standardsMode=true last.browserTabIgnored=true last.libraryInput=true last.draftProgress=true last.leftScreen=true last.libraryLinks=true last.onDemandCover=true last.resource=true last.opened=true last.viewScreen=true last.live=true last.pending=true last.selection=true last.reconnect=true last.teardown=true last.sandbox=allow-scripts last.fetch=blocked last.assets=true last.localRequests=0 last.uploadChunks>1
```

```screens id=bridge-claude
probe bridge-claude
expect last.exports=true last.interact=true last.largeView=true last.copyImage=true last.copyFallback=true last.resource=true last.libraryInput=true last.annotations=true last.browserTabIgnored=true last.live=true last.teardown=true last.localRequests=0
```

```screens id=bridge-chat
probe bridge-chat
expect last.attached=true last.draftOnce=true last.current=true last.removed=true last.remounted=true last.cleared=true last.unsaved=true last.occluded=true last.left=true
```

```screens id=bridge-chat-claude
probe bridge-chat-claude
expect last.message=true last.refused=true last.long=true
```

```screens id=bridge-no-relay
probe bridge-no-relay
expect last.fallback=true last.openLink=true last.browserOpened=true last.localRequests=0
```

## Gotchas

- The CLI uses a stand-in host. Codex and the Claude Desktop connector use the MCP App. Claude Code passes `--browser` to open its Browser pane. `npm run release:verify` checks both plugin configurations.
