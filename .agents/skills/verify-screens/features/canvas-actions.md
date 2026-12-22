# Canvas actions

A person duplicates, copies, pastes, renames, explores and deletes designs from the keyboard or the right-click menu. A copy is a separate item with the same content and poster. Strokes and comments stay with the original. Each action is one revision and one undo step.

## Sub-features

- `duplicate`: Cmd+D copies the selection 80 units to its right, past anything already there, and selects the copy. Undo removes it. The copy survives a restart and edits to it leave the original alone.
- `duplicate-group`: several items are copied together in one revision and one undo step.
- `duplicate-pages`: on a Presentation or Document the copy becomes the page after the original.
- `duplicate-in-page`: Cmd+D and Cmd+C also work after a click inside the selected design's live page.
- `duplicate-pending`: with commits delayed, the copy shows as pending until its revision arrives.
- `copy-paste`: Cmd+C then Cmd+V pastes beside the originals, or in the middle of the view when they are out of sight.
- `paste-other-screen`: on another Screen the copies land in the middle of the view, moved right past anything already there, and keep their spacing. They are selected and take one revision and one undo step.
- `paste-other-pages`: pasted on a Presentation or Document, designs become pages after the selected page, or at the end. A slide pasted on a canvas keeps its size.
- `paste-other-gone`: pasting designs deleted since the copy says so and adds nothing.
- `paste-other-lost`: when the connection drops before the service answers, the paste is confirmed after reconnecting and made only once.
- `menu`: right-clicking a design selects it and offers Duplicate, Rename, Copy as image, Explore and Delete. It works over a live page too.
- `menu-group`: right-clicking one of several selected designs keeps the selection.
- `menu-background`: right-clicking the background offers Paste, Select all, Fit all and Keyboard shortcuts.
- `menu-explore`: Explore opens a new exploration holding a copy of the design.
- `shortcuts`: `?` or the keyboard button lists the shortcuts. Keys pressed in the list do not reach the canvas.

## How to get to it (user POV)

- Select a design and press Cmd+D, or Cmd+C then Cmd+V. Right-click a design or the background. Press `?`.

## Driving it with screens-cli

```screens id=duplicate
add_object title=A files=fixture:plain x=0 y=0 width=300 height=300 as=@A
add_object title=B files=fixture:plain x=400 y=0 width=300 height=300 as=@B
click @A
mark
key Mod+d as=@C
wait pending.size=0
expect doc.rev=+1 doc.items.size=3 doc.@C.title=A doc.@C.x=780 doc.@C.y=0 doc.@C.width=300 view.selection=[@C] storage.rev=doc.rev
undo
wait pending.size=0
expect doc.items.size=2
redo
wait pending.size=0
retitle_item itemId=@C title=Copy
expect doc.@A.title=A doc.@C.title=Copy
service restart
wait doc.items.size=3
expect doc.@C.title=Copy
```

```screens id=duplicate-group
add_object title=A files=fixture:plain x=0 y=0 width=300 height=300 as=@A
drop fixture:png-small at w:600,150 as=@P
key Mod+a
mark
key Mod+d
wait pending.size=0
expect doc.rev=+1 doc.items.size=4 view.selection.size=2
undo
wait pending.size=0
expect doc.items.size=2
```

```screens id=duplicate-pages
create_screen title=Deck layout=slides as=@D
add_object title=One files=fixture:plain as=@A
add_object title=Two files=fixture:plain as=@B
click @A.title
key Mod+d as=@C
wait pending.size=0
expect doc.items.size=3 doc.@C.title=One doc.@C.y=1144 doc.@B.y=2288 view.selection=[@C]
```

```screens id=duplicate-in-page
add_object title=A files=fixture:plain x=0 y=0 width=300 height=300 as=@A
click @A
wait frames.@A.input=page
click @A
wait view.interacting=@A
key Mod+d as=@B
wait pending.size=0
expect doc.items.size=2 doc.@B.x=380 view.selection=[@B]
click @A
wait frames.@A.input=page
click @A
wait view.interacting=@A
key Mod+c
key Mod+v
wait pending.size=0 doc.items.size=3
```

```screens id=duplicate-pending
add_object title=A files=fixture:plain x=0 y=0 width=300 height=300 as=@A
click @A
fault delay-commit 1500
mark
key Mod+d --no-settle
wait pending.size=1 timeout=1s
expect doc.rev=+0 dom.unsavedItems=1
wait pending.size=0 doc.rev=+1 timeout=5s
```

```screens id=copy-paste
add_object title=A files=fixture:plain x=0 y=0 width=300 height=300 as=@A
click @A
key Mod+c
key Mod+v as=@B
wait pending.size=0
expect doc.items.size=2 doc.@B.x=380 view.selection=[@B]
key Escape
key Shift+ArrowDown Shift+ArrowDown Shift+ArrowDown Shift+ArrowDown Shift+ArrowDown Shift+ArrowDown
key Mod+v as=@C
wait pending.size=0
expect doc.items.size=3 doc.@C.y>600
```

```screens id=paste-other-screen
add_object title=A files=fixture:plain x=0 y=0 width=300 height=300 as=@A
add_object title=B files=fixture:plain x=400 y=100 width=300 height=300 as=@B
key Mod+a
key Mod+c
create_screen title=Other as=@O
mark
key Mod+v
wait doc.items.size=2
expect doc.rev=+1 view.selection.size=2 storage.rev=doc.rev
key Mod+v
wait doc.items.size=4
shot as=pasted
undo
wait doc.items.size=2
redo
wait doc.items.size=4
click bg --right
click ui:Paste
wait doc.items.size=6
service restart
wait doc.items.size=6
```

```screens id=paste-other-pages
add_object title=A files=fixture:plain x=0 y=0 width=300 height=300 as=@A
click @A
key Mod+c
create_screen title=Deck layout=slides as=@D
add_object title=One files=fixture:plain as=@P
add_object title=Two files=fixture:plain as=@Q
click @P.title
key Mod+v as=@C
wait doc.items.size=3
expect doc.@C.title=A doc.@C.width=1920 doc.@C.y=1144 doc.@Q.y=2288 view.selection=[@C]
shot as=pages
key Mod+c
create_screen title=Board as=@O
key Mod+v as=@E
wait doc.items.size=1
expect doc.@E.width=1920 doc.@E.height=1080
```

```screens id=paste-other-gone
add_object title=A files=fixture:plain x=0 y=0 width=300 height=300 as=@A
click @A
key Mod+c
key Backspace
wait pending.size=0 doc.items.size=0
create_screen title=Other as=@O
key Mod+v
wait dom.toast~=deleted
expect doc.items.size=0
```

```screens id=paste-other-lost
add_object title=A files=fixture:plain x=0 y=0 width=300 height=300 as=@A
click @A
key Mod+c
create_screen title=Other as=@O
fault drop-result
key Mod+v
wait doc.items.size=1
expect view.selection=[]
fault disconnect
wait view.selection.size=1 timeout=10s
expect doc.items.size=1 doc.rev=1 dom.toast=null
```

```screens id=menu
add_object title=A files=fixture:plain x=0 y=0 width=300 height=300 as=@A
click @A --right
expect view.selection=[@A]
shot as=menu
click ui:Rename
type Renamed
key Enter
wait pending.size=0
expect doc.@A.title=Renamed
wait frames.@A.input=page
click @A --right
click ui:Duplicate
wait pending.size=0 doc.items.size=2
click @A.title --right
click "ui:Copy as image"
wait dom.copy=copied timeout=10s
click @A.title --right
click ui:Delete
wait pending.size=0 doc.items.size=1
```

```screens id=menu-group
add_object title=A files=fixture:plain x=0 y=0 width=300 height=300 as=@A
add_object title=B files=fixture:plain x=400 y=0 width=300 height=300 as=@B
key Mod+a
click @A --right
expect view.selection.size=2
mark
click ui:Delete
wait pending.size=0
expect doc.items.size=0 doc.rev=+1
```

```screens id=menu-background
add_object title=A files=fixture:plain x=0 y=0 width=300 height=300 as=@A
click bg --right
click "ui:Select all"
expect view.selection=[@A]
key Mod+c
click bg --right
click ui:Paste
wait pending.size=0 doc.items.size=2
click bg --right
click "ui:Keyboard shortcuts"
click "ui:Close shortcuts"
```

```screens id=menu-explore
add_object title=A files=fixture:plain x=0 y=0 width=300 height=300 as=@A
click @A --right
click ui:Explore
wait dom.title="Exploration 1"
```

```screens id=shortcuts
add_object title=A files=fixture:plain x=0 y=0 width=300 height=300 as=@A
click @A
key Mod+c
key ?
shot as=shortcuts
key Mod+v
key Backspace
expect doc.items.size=1
click "ui:Close shortcuts"
click ui:"Keyboard shortcuts"
key Escape
key Backspace
wait pending.size=0 doc.items.size=0
```

## Gotchas

- `click T --right` is a real right-click. Menu entries are `ui:` targets.
- Copied designs are IDs on the clipboard, so a paste copies what the design is now, and a deleted design cannot be pasted.
- A page that handles its own right-click keeps it, and so does selected or editable text.
