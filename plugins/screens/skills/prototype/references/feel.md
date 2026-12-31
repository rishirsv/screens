# Feel

## What to expose

Expose the decisions the person is weighing, usually 3 to 7 controls. Past that, group them in folders and collapse the secondary ones. Use the design's current values as defaults, so the first thing the person sees is what they asked for.

- Name controls in the design's terms: "Drawer open", "Card lift", "Row stagger", not "spring1" or "duration".
- Use one `spring` or `easing` control per movement, not separate duration and bounce numbers. The person can then compare whole transitions.
- Use an `action` for an event the person wants to replay on demand, such as a new message arriving or a timer finishing.
- Use states, not controls, for data: an empty inbox, a full cart, a failed upload.
- Do not expose a choice the design already offers, such as its own tabs or theme switch.
- Expose a threshold or flick speed only when the person is tuning the gesture itself.
- Do not repeat a timeline clip's timing as a control. The person tunes clips in the timeline.

## Springs and easing

Prefer springs for anything a person moves or interrupts: they carry velocity from the finger. Use easing for changes nobody touches, such as a fade between states or a progress bar.

| Movement | Starting spring |
| --- | --- |
| Small state change: a toggle, a checkmark, a chip | `visualDuration` 0.2 to 0.3, `bounce` 0 |
| Panel, sheet or drawer opening | 0.3 to 0.45, `bounce` 0 to 0.15 |
| Something thrown or snapped into place | 0.35 to 0.5, `bounce` 0.1 to 0.25 |
| Playful or celebratory moment | 0.4 to 0.6, `bounce` 0.25 to 0.4 |

Keep bounce near zero for work tools and anything that repeats often. Overshoot that is charming once is tiring the tenth time. Large movements need a little more time than small ones, but rarely more than 0.6 s.

## Gestures

- Respond on `onPress`: a slight scale or shade tells the person the press landed. Start the movement itself in `onStart`.
- Lock the axis when only one direction means anything, so a vertical scroll is not read as a swipe.
- Follow the finger exactly while dragging with `set`, then hand the release velocity to `to`. Never animate toward the finger.
- Past a limit, let the drag continue with resistance, for example a third of the distance, rather than stopping dead.
- For a binary choice such as open or closed, use `threshold` around 0.3 to 0.5 and a `flick`, so a short fast swipe still commits.
- For a picker, wheel or long list, use `coast` around 0.2 to 0.4 s so a hard throw travels far and a gentle one moves a few stops.
- Call `tick` when something lands or crosses a detent, not continuously.

## Interruption

A person will grab something that is still moving. Call `stop` in `onPress` so it holds under the finger, and continue from where it is. Never wait for an animation to finish before accepting input, and never restart it from its starting value.

## Reduced motion

`motion.to` jumps for people who ask for reduced motion. CSS animations and your own animation loops do not. Wrap them in a `prefers-reduced-motion` query and keep the end state, so the information still arrives.
