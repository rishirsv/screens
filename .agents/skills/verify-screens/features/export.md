# Export and downloads

The Export button beside the Screen name saves the selected designs, or the whole Screen, as PNG or HTML. Presentations and Documents also save as PDF. One item downloads as its own file; several download as a `.zip`. The service builds each file from the committed Screen, holds it in memory for two minutes and never writes a revision. The agent's `export_screen` is separate: it writes Screens' own format for `import_screen` (see [Files](./files.md)).

## Sub-features

- `download-png`: a selected design saves as a 2x PNG named after it; the whole canvas saves as a `.zip` with one uniquely named PNG per item.
- `download-image`: a JPEG saves as a PNG at its own size, whatever size it has on the canvas.
- `download-html`: a design saves as one HTML file that carries its assets, its charset, the canvas's no-network rule and its sandbox, without the canvas's own script. Links and forms that leave the page do nothing, as on the canvas.
- `download-pdf`: a Presentation saves as a PDF with one page per slide, in order; a selection saves only those slides; a canvas offers no PDF.
- `download-names`: pages are numbered in reading order, and characters that file systems refuse are replaced.
- `download-failure`: when a design cannot be drawn, nothing downloads and the toast names the design.

## How to get to it (user POV)

- Open a Screen and press Export in the bar at the top left. With designs selected, the menu lists the selection first, then the whole Screen.
- In an MCP App view, the host saves the file if it supports that. Otherwise Export says to open the Screen in a browser.

## Driving it with screens-cli

```screens id=download-png
add_object title=Card files=fixture:plain width=400 height=250 x=0 y=0 as=@A
add_object title=card files=fixture:plain width=400 height=250 x=500 y=0 as=@B
add_image title=Photo base64=b64:fixture:png mediaType=image/png width=640 height=480 x=0 y=400 as=@P
mark
click @A.title
click ui:Export
download "ui:Export selection as PNG"
expect last.name=Card.png last.type=image/png last.width=800 last.height=500
click ui:Export
download "ui:Export Screen as PNG"
expect last.type=zip last.entries.size=3 last.entries.0.name=Card.png last.entries.1.name="card 2.png" last.entries.2.name=Photo.png
expect doc.rev=+0
```

```screens id=download-image
add_image title=Photo base64=/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDABsSFBcUERsXFhceHBsgKEIrKCUlKFE6PTBCYFVlZF9VXVtqeJmBanGQc1tdhbWGkJ6jq62rZ4C8ybqmx5moq6T/wAALCAAQABgBAREA/8QAFAABAAAAAAAAAAAAAAAAAAAAAP/EABQQAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQEAAD8AAA//2Q== mediaType=image/jpeg width=240 height=160 x=0 y=0 as=@A
click @A.title
click ui:Export
download "ui:Export selection as PNG"
expect last.name=Photo.png last.type=image/png last.width=24 last.height=16
```

```screens id=download-html
add_object title=Styled files='[{"path":"index.html","content":"<!DOCTYPE html><html><head><link rel=stylesheet href=./s.css></head><body>Caf\u00e9</body></html>"},{"path":"s.css","content":"body{color:rgb(1,2,3)}"}]' as=@A
click @A.title
click ui:Export
download "ui:Export selection as HTML"
expect last.name=Styled.html last.text~=charset last.text~=default-src last.text~=<style>body{color:rgb(1,2,3)}</style> last.text~=Café "last.text~=sandbox=\"allow-scripts\" srcdoc" last.bytes<1500
add_object title=Headless files='[{"path":"index.html","content":"<body><header>Top</header></body>"}]' x=600 y=0 as=@B
click @B.title
click ui:Export
download "ui:Export selection as HTML"
expect last.text~=default-src "last.text~=>Top</header>"
```

```screens id=download-pdf
create_screen title=Deck layout=slides as=@P
add_object title=One files=fixture:slide as=@A
add_object title=Two files=fixture:slide as=@B
add_object title=Three files=fixture:slide as=@C
click ui:Export
download "ui:Export Presentation as PDF"
expect last.name=Deck.pdf last.type=pdf last.pages=3
click @A
click ui:Export
download "ui:Export selection as PDF"
expect last.pages=1
```

```screens id=download-names
create_screen title="Q3: plan/draft" layout=slides as=@P
add_object title="Why? A/B" files=fixture:slide as=@A
add_object title=Next files=fixture:slide index=0 as=@B
click ui:Export
download "ui:Export Presentation as HTML"
expect last.name="Q3 plan draft.zip" last.entries.0.name="01 Next.html" last.entries.1.name="02 Why A B.html"
```

```screens id=download-failure
add_object title=Card files=fixture:plain as=@A
click @A.title
fault no-browser 1
click ui:Export
click "ui:Export selection as PNG"
wait dom.toast~=Card timeout=10s
```

## Gotchas

- Pencil marks and comments are not part of an export. An exported design is the design alone.
- The canvas's own script is over 10 KB, so the byte limit in `download-html` proves it is absent.
- `download` reads the saved file, so its checks cover the bytes the person gets. PDF page counts come from the page objects; to check how a page looks, render the file and compare it with the slide.
- Chrome drops colors when it prints a sandboxed frame. `keepBackground` in `packages/validator/src/index.ts` restores them. After a Playwright upgrade, look at a PDF of a slide with a dark background.
- Untested in the Claude desktop Browser pane and the Codex in-app browser: whether each saves a download.
