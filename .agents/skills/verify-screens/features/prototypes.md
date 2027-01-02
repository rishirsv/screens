# Prototypes

An object whose script uses `window.screens` declares controls, states and a timeline. The service lists them when the object saves. A person tries the design with the Interact pointer and keeps values from the Interact panel. An agent runs the saved design with real input through `try_object` and saves values with `set_controls`. Saved values sit beside the object and never change its source.

## Sub-features

- `proto-controls`: `add_object` lists the declared dial, states and timeline in `controls` with no warnings, and `read_object` lists each control's default.
- `proto-warning`: a control of an unknown type commits with a `prototype` warning that names it.
- `proto-try`: `try_object` taps a button, reads its text, switches state and sets a control, saves nothing, and returns a picture.
- `proto-try-blocked`: a tap on a covered button fails as a person's would, and a step that hits nothing stops the run.
- `proto-try-unavailable`: without the check browser, `try_object` returns `unavailable`.
- `proto-set`: `set_controls` saves values and a state, all or nothing; `null` returns a control to its default; the source is unchanged.
- `proto-keep-edits`: saved values survive `edit_object` and `update_object`, and an update that removes a control lists its value in `dropped`.
- `proto-narrowed`: an update that narrows a control's range lists a saved value now outside it in `dropped`, and both `try_object` and the canvas show the default, not the nearest limit.
- `proto-late-pinch`: a second finger that joins after the first has moved starts the pinch at zoom 0, with no jump.
- `proto-interact`: with the Interact pointer, a click reaches the design; a control changed in the panel shows in `get_view` as `trying` and saves nothing until Keep. The person's undo after Keep takes the document back, and the value is unsaved in the panel again.
- `proto-comment-view`: a comment written after changing a control carries `view`, and `current` turns false after the object changes.
- `proto-comment-trying`: while a design shows unsaved settings, a comment stays at its point and is not put on an element.
- `proto-saved-output`: saved values show in the stored poster, `get_poster`, an HTML export and a duplicate.
- `proto-try-edge`: a `try_object` drag that ends past the design's edge still reaches the design through its release.
- `proto-pointer`: in Focus, a drag with Move moves the piece as a layer edit and the design's gesture never fires; undo puts the piece back. The same drag with Interact reaches the design and leaves the document unchanged.
- `proto-versions`: a version holds the panel's values; switching versions changes what the design shows and saves nothing.
- `proto-restart`: Restart reloads the design to its start but keeps the person's unsaved values.

## How to get to it (user POV)

- A person selects an object and presses I, or picks Interact beside Move, Hand, Comment and Pencil. In Focus, the side panel switches to Interact and shows the declared controls, Restart, versions, comparison, replay, slow motion and pause. Keep saves the changed values, and Mod+z takes a Keep back.
- An agent calls `add_object`, `read_object`, `try_object`, `set_controls` and `get_view`, and reads `view` on comments with `list_comments`. `get_view` reports the person's unsaved values at `view.trying`.

## Driving it with screens-cli

```screens id=proto-controls
add_object title=Timer height=300 as=@A files='[{"path":"index.html","content":"<body style=\"margin:0\"><p id=note data-pid=status>Ready</p><p id=mins data-pid=mins></p><button id=start data-pid=start style=\"position:absolute;left:20px;top:100px;width:120px;height:48px\">Start</button><script>const d=screens.dial(\"Timer\",{Minutes:{type:\"stepper\",default:3,min:1,max:8},Loud:true});d.subscribe(v=>mins.textContent=v.Minutes+\" min\");screens.scenarios({\"Empty\":{n:0},\"Brewing\":{n:2}},x=>note.textContent=x.n?\"Brewing \"+x.n:\"Ready\");screens.timeline(\"Intro\",{fade:{target:\"#mins\",at:0,duration:0.5,from:{opacity:0},to:{opacity:1}}});start.onclick=()=>note.textContent=\"Started \"+d.values.Minutes</script></body>"}]'
expect last.status=committed last.warnings.size=0 last.controls~="Timer: Minutes stepper" last.controls~="Loud boolean" last.controls~="states: Empty, Brewing" last.controls~="timeline Intro"
read_object itemId=@A
expect last.controls~="Minutes" last.controls~="3"
```

```screens id=proto-warning
add_object title=Odd height=200 as=@A files='[{"path":"index.html","content":"<p>Odd</p><script>screens.dial(\"Panel\",{Glow:{type:\"sparkle\"}})</script>"}]'
expect last.status=committed last.warnings.0.code=prototype last.warnings.0.message~=Glow
```

```screens id=proto-try
add_object title=Timer height=300 as=@A files='[{"path":"index.html","content":"<body style=\"margin:0\"><p id=note data-pid=status>Ready</p><p id=mins data-pid=mins></p><button id=start data-pid=start style=\"position:absolute;left:20px;top:100px;width:120px;height:48px\">Start</button><script>const d=screens.dial(\"Timer\",{Minutes:{type:\"stepper\",default:3,min:1,max:8},Loud:true});d.subscribe(v=>mins.textContent=v.Minutes+\" min\");screens.scenarios({\"Empty\":{n:0},\"Brewing\":{n:2}},x=>note.textContent=x.n?\"Brewing \"+x.n:\"Ready\");start.onclick=()=>note.textContent=\"Started \"+d.values.Minutes</script></body>"}]'
mark
try_object itemId=@A steps='[{"read":"status"},{"tap":"start"},{"read":"status"},{"state":"Brewing"},{"read":"status"},{"set":{"Timer.Minutes":6}},{"read":"mins"},{"look":true}]'
expect last.status=ran last.texts.0="Ready" last.texts.1="Started 3" last.texts.2="Brewing 2" last.texts.3="6 min" last.images.size=1 last.errors.size=0
expect doc.rev=+0
try_object itemId=@A values='{"Timer.Minutes":2}' steps='[{"tap":"start"},{"read":"status"}]'
expect last.texts.0="Started 2" doc.rev=+0
```

```screens id=proto-try-blocked
add_object title=Timer height=300 as=@A files='[{"path":"index.html","content":"<body style=\"margin:0\"><p id=note data-pid=status>Ready</p><div style=\"position:absolute;left:20px;top:170px\"><button id=under data-pid=under onclick=\"note.textContent=1\">Under</button><div style=\"position:absolute;inset:0;background:#fff\"></div></div><script>screens.dial(\"Timer\",{Loud:true})</script></body>"}]'
try_object itemId=@A steps='[{"tap":"under"},{"read":"status"}]'
expect last.status=ran last.steps.0.ok=false last.steps.0.message!=null
try_object itemId=@A steps='[{"tap":{"tag":"a"}},{"read":"status"}]'
expect last.steps.0.ok=false last.steps.size=1
```

```screens id=proto-try-unavailable
add_object title=Timer height=200 as=@A files='[{"path":"index.html","content":"<p id=note>Ready</p><script>screens.dial(\"Timer\",{Loud:true})</script>"}]'
fault no-browser
try_object itemId=@A steps='[{"read":"status"}]'
expect last.status=unavailable
```

```screens id=proto-set
add_object title=Timer height=200 as=@A files='[{"path":"index.html","content":"<p id=mins data-pid=mins></p><p id=note>Ready</p><script>const d=screens.dial(\"Timer\",{Minutes:{type:\"stepper\",default:3,min:1,max:8},Loud:true});d.subscribe(v=>mins.textContent=v.Minutes+\" min\");screens.scenarios({\"Empty\":{n:0},\"Brewing\":{n:2}},x=>note.textContent=x.n?\"Brewing\":\"Ready\")</script>"}]'
mark
set_controls itemId=@A values='{"Timer.Minutes":5,"Timer.Loud":false}' state=Brewing
expect last.status=committed doc.rev=+1 storage.rev=doc.rev
read_object itemId=@A
expect last.controls~="Minutes" last.controls~="5" last.controls~="Brewing"
wait frames.@A.load=ready
inside @A text #mins
expect last="5 min"
mark
!set_controls itemId=@A values='{"Timer.Minutes":4,"Timer.Missing":1}'
expect doc.rev=+0 op.last.status=failed op.last.error.message~=Timer.Missing
!set_controls itemId=@A values='{"Timer.Minutes":"many"}'
expect doc.rev=+0 op.last.status=failed
set_controls itemId=@A values='{"Timer.Minutes":null}'
wait frames.@A.load=ready
inside @A text #mins
expect last="3 min"
read_object itemId=@A format=source
expect last.source~="default:3"
```

```screens id=proto-keep-edits
add_object title=Timer height=200 as=@A files='[{"path":"index.html","content":"<p id=mins data-pid=mins></p><script>const d=screens.dial(\"Timer\",{Minutes:{type:\"stepper\",default:3,min:1,max:8},Loud:true});d.subscribe(v=>mins.textContent=v.Minutes+\" min\")</script>"}]'
set_controls itemId=@A values='{"Timer.Minutes":7,"Timer.Loud":false}' expectedRevision=1
edit_object itemId=@A edits='[{"at":"mins","style":{"color":"#1d4ed8"}}]'
expect last.status=committed last !has dropped
inside @A text #mins
expect last="7 min"
update_object itemId=@A expectedRevision=3 files='[{"path":"index.html","content":"<p id=mins data-pid=mins></p><script>const d=screens.dial(\"Timer\",{Minutes:{type:\"stepper\",default:3,min:1,max:8}});d.subscribe(v=>mins.textContent=v.Minutes+\" min\")</script>"}]'
expect last.status=committed last.dropped.size=1 last.dropped~=Timer.Loud
wait frames.@A.load=ready
inside @A text #mins
expect last="7 min"
```

```screens id=proto-narrowed
add_object title=Pad height=200 as=@A files='[{"path":"index.html","content":"<p id=out data-pid=out></p><script>screens.dial(\"Pad\",{Size:[2,0,10]}).subscribe(v=>out.textContent=\"size \"+v.Size)</script>"}]'
set_controls itemId=@A values='{"Pad.Size":8}' expectedRevision=1
update_object itemId=@A expectedRevision=2 files='[{"path":"index.html","content":"<p id=out data-pid=out></p><script>screens.dial(\"Pad\",{Size:[2,0,5]}).subscribe(v=>out.textContent=\"size \"+v.Size)</script>"}]'
expect last.status=committed last.dropped.size=1 last.dropped~=Pad.Size
try_object itemId=@A steps='[{"read":"out"}]'
expect last.texts.0="size 2"
wait frames.@A.load=ready
inside @A text #out
expect last="size 2"
```

```screens id=proto-late-pinch
add_object title=Pinch width=400 height=300 as=@A files='[{"path":"index.html","content":"<body style=\"margin:0\"><div id=pad style=\"width:400px;height:200px;background:#eef\"></div><p id=out data-pid=out>none</p><button id=run data-pid=run>Run</button><script>let z=null;screens.gesture(\"#pad\",{pinch:true,onMove(g){z=g.zoom}});const f=(t,id,x)=>pad.dispatchEvent(new PointerEvent(t,{bubbles:true,pointerId:id,clientX:x,clientY:100,buttons:1}));run.onclick=()=>{f(\"pointerdown\",1,100);f(\"pointermove\",1,140);f(\"pointerdown\",2,200);f(\"pointermove\",1,140);const a=z;f(\"pointermove\",2,260);out.textContent=\"zoom \"+a.toFixed(2)+\" then \"+z.toFixed(2);f(\"pointerup\",1,140);f(\"pointerup\",2,260)}</script></body>"}]'
try_object itemId=@A steps='[{"tap":"run"},{"read":"out"}]'
expect last.texts.0="zoom 0.00 then 1.00"
```

```screens id=proto-interact
add_object title=Timer height=300 as=@A files='[{"path":"index.html","content":"<body style=\"margin:0\"><p id=note data-pid=status>Ready</p><button id=start data-pid=start style=\"position:absolute;left:20px;top:100px;width:120px;height:48px\">Start</button><script>const d=screens.dial(\"Timer\",{Minutes:{type:\"stepper\",default:3,min:1,max:8},Loud:true});start.onclick=()=>note.textContent=\"Started \"+d.values.Minutes</script></body>"}]'
focus @A
wait frames.@A.load=ready
key i
expect view.tool=interact
wait dom.interact.controls has Loud
click @A+80,124
inside @A text #note
expect last="Started 3"
mark
click ui:Loud
get_view
expect last.view.trying.itemId=@A last.view.trying.values has Timer.Loud doc.rev=+0
click ui:Keep
wait doc.rev=+1 pending.size=0
get_view
expect last.view.trying=null
read_object itemId=@A
expect last.controls~="Loud" last.controls~="false"
undo
wait doc.rev=+2 pending.size=0 dom.interact.keep=true
get_view
expect last.view.trying.values has Timer.Loud
```

```screens id=proto-comment-view
add_object title=Timer height=300 as=@A files='[{"path":"index.html","content":"<p id=note data-pid=status>Ready</p><script>screens.dial(\"Timer\",{Loud:true})</script>"}]'
focus @A
wait frames.@A.load=ready
key i
wait dom.interact.controls has Loud
click ui:Loud
tool comment
click @A+100,60
type Too quiet now
key Enter as=@T
list_comments itemId=@A
expect last.threads.0.comments.0.view.values has Timer.Loud last.threads.0.comments.0.view.current=true
edit_object itemId=@A edits='[{"at":"status","text":"Waiting"}]'
list_comments itemId=@A
expect last.threads.0.comments.0.view.current=false
```

```screens id=proto-comment-trying
add_object title=Steps width=400 height=300 as=@A files='[{"path":"index.html","content":"<body style=margin:0><div id=box style=display:flex;flex-direction:column><button data-pid=one style=height:60px>One</button><button data-pid=two style=height:60px>Two</button></div><script>screens.dial(\"Steps\",{Swap:false}).subscribe(v=>box.style.flexDirection=v.Swap?\"column-reverse\":\"column\")</script>"}]'
focus @A
wait frames.@A.load=ready
tool comment
move to @A+200,30
wait dom.target.id=one
key i
wait dom.interact.controls has Swap
click ui:Swap
tool comment
move to @A+200,30
settle
expect dom.target=null
click @A+200,30
type About Two
click ui:"Include this view and its settings"
click ui:Send as=@T
expect doc.@T.element=null
key Escape
tool move
drag @T by 0,60
expect doc.@T.element=null doc.@T.at.1>50
```

```screens id=proto-saved-output
add_object title=Timer height=200 as=@A files='[{"path":"index.html","content":"<p id=mins data-pid=mins></p><script>const d=screens.dial(\"Timer\",{Minutes:{type:\"stepper\",default:3,min:1,max:8}});d.subscribe(v=>mins.textContent=v.Minutes+\" min\")</script>"}]'
mark before doc
set_controls itemId=@A values='{"Timer.Minutes":5}'
wait doc.@A.poster!=mark:before frames.@A.load=ready
get_poster itemId=@A
expect last.images.size=1 last.images.0.sha256=doc.@A.poster
click @A.title
click ui:Export
download "ui:Export selection as HTML"
expect last.name=Timer.html last.text~=Timer.Minutes
click @A.title
key Mod+d as=@C
wait pending.size=0 frames.@C.load=ready
inside @C text #mins
expect last="5 min"
```

```screens id=proto-try-edge
add_object title=Pad width=390 height=300 as=@A files='[{"path":"index.html","content":"<body style=\"margin:0\"><div data-pid=pad id=pad style=\"width:390px;height:200px;background:#eef\">Pad</div><p id=out data-pid=out>0</p><script>screens.gesture(\"#pad\",{axis:\"x\",onEnd(g){out.textContent=\"ended \"+Math.round(g.x/100)}})</script></body>"}]'
try_object itemId=@A steps='[{"drag":{"at":"pad","by":[320,0],"ms":300}},{"read":"out"},{"look":true}]'
expect last.status=ran last.texts.0="ended 3"
```

```screens id=proto-pointer
add_object title=Pad width=400 height=300 as=@A files='[{"path":"index.html","content":"<body style=\"margin:0\"><div id=pad data-pid=pad style=\"position:absolute;left:0;top:0;width:400px;height:200px;background:#eef\"></div><p id=out data-pid=out style=\"position:absolute;top:220px\">0</p><script>screens.gesture(\"#pad\",{axis:\"x\",onMove(g){out.textContent=Math.round(g.x)}})</script></body>"}]'
focus @A
wait frames.@A.load=ready
click @A+60,100
wait dom.layers.selected=pad
mark
press @A+60,100
move by 200,0
inside @A text #out
expect last=0
release
wait doc.rev=+1 pending.size=0
undo
wait doc.rev=+2 pending.size=0 frames.@A.load=ready
mark
key i
expect view.tool=interact
press @A+60,100
move by 200,0
expect view.gesture=null
release
inside @A text #out
expect last=88 doc.rev=+0
```

```screens id=proto-versions
add_object title=Timer height=200 as=@A files='[{"path":"index.html","content":"<p id=loud data-pid=loud></p><script>screens.dial(\"Timer\",{Loud:true}).subscribe(v=>loud.textContent=v.Loud?\"on\":\"off\")</script>"}]'
focus @A
wait frames.@A.load=ready
key i
wait dom.interact.controls has Loud
mark
click "ui:Save version"
click ui:Loud
inside @A text #loud
expect last=off
click "ui:Version 1"
inside @A text #loud
expect last=on doc.rev=+0
```

```screens id=proto-restart
add_object title=Timer height=300 as=@A files='[{"path":"index.html","content":"<body style=\"margin:0\"><p id=note data-pid=status>Ready</p><p id=loud data-pid=loud></p><button id=start data-pid=start style=\"position:absolute;left:20px;top:100px;width:120px;height:48px\">Start</button><script>const d=screens.dial(\"Timer\",{Loud:true});d.subscribe(v=>loud.textContent=v.Loud?\"on\":\"off\");start.onclick=()=>note.textContent=\"Started\"</script></body>"}]'
focus @A
wait frames.@A.load=ready
key i
wait dom.interact.controls has Loud
click @A+80,124
inside @A text #note
expect last=Started
mark
click ui:Loud
click ui:Restart
wait frames.@A.load=ready
inside @A text #note
expect last=Ready
inside @A text #loud
expect last=off doc.rev=+0
get_view
expect last.view.trying.values has Timer.Loud
```

## Gotchas

- `try_object` runs the saved design, not what the person is trying. Pass `values` to run theirs.
- `try_object` input is real browser input at a point, so a target scrolled out of the frame or under another element fails. Only the start has to be visible: a drag may end outside the frame. That failure is the point of `proto-try-blocked`; check layout before calling it a tool bug.
- Saved values change what the design shows but never its source. Assert them with `read_object` controls or `inside … text`, never by searching the source.
- `get_view` puts `trying` under `view`, so assert `last.view.trying`. It lists only changed values, stays when the person switches to Comment, and is null after Keep or when nothing is changed.
- The person's undo reverses their own edits, such as Keep or a Move drag, never an agent's `set_controls`.
- The fixtures use `id=note`, not `id=status`: a script that reads a bare `status` gets `window.status`.
- A `prototype` warning still commits the object. Check `warnings` on every save, not only the status.
- `try_object` cannot judge motion feel. Blocks here prove behavior and storage only.
- Keep and `set_controls` raise the object's revision, so count them when you write `expectedRevision`.
- A timeline rests at its end on the board and in posters, and plays on the first interaction. Assert its start with `seek`, not with a poster.
