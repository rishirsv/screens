---
name: prototype
description: Make a design on Screens work so a person can try or explore it, such as taps, drags, gestures, motion, transitions, toggles, data states (empty, missing or error data) or values to tune. Also use to bring in a working HTML prototype, to compare how timings or springs feel, and to save the values a person settled on ("keep this", "use these settings").
---

# Prototype

Load `get_guide` with topic `prototypes` for the toolkit and tools. Follow the design skill for how the design looks and for where its style comes from. This skill covers what to build, what to expose and how to check it.

## Choose the workflow

Decide from the request and what is on the Screen. Work out what the person wants to try before you choose.

| Request | Do |
| --- | --- |
| Wants to try or feel something on a design already on the Screen ("let me switch weeks", "make the drawer drag") | Add the behavior to that object with `edit_object` or `update_object`. Keep one object. |
| Wants to explore one design through its data or its own toggles ("explore this chart with missing readings and a toggle to compare with last month") | One working object with states for the data and the toggle in the design. |
| Wants to compare values: durations, springs, sizes, colors of one design | One object with controls. The Interact panel's versions and side-by-side comparison do the comparing. Do not add an object per value. |
| Wants to compare layouts or structures | Several visible objects. Use explore-directions. |
| Brings a working HTML prototype ("make this playable here") | Import it as it is with `add_object`, bundling its files. Do not redesign or restyle it. If part of it needs the network, say which part will not work. |
| Wants it built in the product ("implement this in the app") | Work in the product repository. Do not build a prototype. |
| Wants to keep what they have ("keep this", "use these settings") | See [Keep what the person chose](#keep-what-the-person-chose). |

If nothing relevant is on the Screen, build a new object with the design skill, then add the behavior.

## Build

1. Name the interaction in one sentence: what the person does, what responds, and how it ends. For example: a long press on a message lifts it and shows reactions; a pinch on a floor plan zooms from building to room; dragging a waypoint on a route redraws the route and its travel time.
2. Build the real behavior first: the gesture, the transition, the state change. A control, button or link that does nothing is a bug. Use the toolkit's motion, gesture, zoom and timeline rather than your own transforms and pointer handling. They already handle interruption, reduced motion, mouse, touch and pinch.
3. Add states when the design depends on data. Cover what the person would want to see: empty, typical, full, error.
4. Expose only the few decisions the person is weighing. See [feel](references/feel.md).
5. Make tap targets 44 px or larger.
6. Save, then read `controls` and `warnings` in the result. Every control you meant to declare should be listed, with no `prototype` or `script-error` warnings. Fix what they name before checking further.

## Check

Run `try_object` on the main path and on each state that matters. Tap and drag what the person would, then `read` text or `look` to confirm the result. A covered or dead control fails here as it would for the person, so fix it rather than retrying with a different target. Use `set` and `state` steps to check the extremes of each control and each state. They drive the panel, not the design, so never count them as proof that a control in the design works: tap the design's own button.

Report what you ran and what it proved. `try_object` shows that things work, not that motion feels right, so say that the feel is for the person to judge. Tell them to press I for the Interact pointer and tune the controls in the Interact panel. Screens has no chat or agent panel, so never point them to one. If it returns `unavailable`, say that the behavior is unchecked. If the Screens tools are missing, say that the Screens connection is missing and keep the file ready to add. Never say it is on the Screen.

## Keep what the person chose

When the person says to keep or use what they have:

1. Call `get_view`. Its `trying` holds the values and state they changed and have not saved.
2. Call `set_controls` with those values and that state. Send only what they changed.
3. If `trying` is absent, they may have pressed Keep already or are not looking. Check `read_object` for saved values, and ask if it is still unclear.

Do not edit the source to keep values: saved values already apply everywhere the design is shown. Change the source defaults only when the person asks for that. A pasted prompt from "Copy for agent" asks for the same `set_controls` call.

## References

- Read [feel](references/feel.md) when choosing what to expose, springs, thresholds, gesture handling or reduced motion.
