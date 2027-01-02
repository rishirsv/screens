---
name: explore-directions
description: Explore, compare, or propose several distinct visual directions for a design on Screens, as separate designs side by side. Not for exploring one design's data, states, toggles or motion.
---

# Explore directions

Load `get_guide` for how the tools work. If the options differ only in values, states or toggles of one design, such as timing, springs, sizes or missing data, use the prototype skill instead: one working object, compared in its Interact panel. Ground the exploration in the same subject, audience, task, content and intended viewport. Find the existing style in the order the guide gives under "Find the style", say in one line which source you used, and preserve it unless a new style is requested.

If the person is exploring alternatives to existing work, keep the original Screen intact. Use `list_screens` with its `parentScreenId` to find a relevant exploration or `create_screen` with `parentScreenId` and optionally `itemIds` to start with copies. Open that exploration and use the new IDs from `copied`. If already in an exploration, or the person requested comparisons on the current Screen, work there.

1. Define the decision the person needs to make. Pick a primary axis such as structure, density, emphasis, typography or voice. Sketch 2–4 genuinely different answers, defaulting to three, and name each for its concept rather than a letter or number. A color swap alone is not a direction. Adapt the depth of each to the decision: a focused first view for an early concept, more detail or interaction when needed to compare it.
2. Before the first `add_object`, post the design brief in chat unless the style came from an existing source: mood candidates, the chosen mood and why it is not the first instinct, 5–6 hex colors with roles, type faces, weights and size scale, and a one-line direction. If the person named a mood, use it. For distinct palettes, state the mood and palette for each direction. Continue without waiting for approval.
3. Create each direction as a separate titled object. Use `set_status` with `new` as you begin each, and keep the names stable across turns. On an infinite canvas use `arrange_items` to make comparison easy; on a Presentation or Document use the page order instead. Keep rationale in chat, never inside the designs. Preserve existing work. Directions that share a style link the same `style/style.css`; a direction with its own palette or type gets its own copy.
4. Review each hero before extending it. After each section, inspect the poster and give one-line verdicts for spacing, typography, contrast, alignment, fit and repetition; make targeted fixes, at most two rounds per section. Use `look: true` with `edit_object` or `get_poster` as needed, and `read_object` for exact source values. Keep each option legible, self-contained and offline, with bundled assets or system fonts and editable `data-pid` pieces. Never draw an iOS status bar or fake OS chrome.
5. Compare the named options in chat: how each answers the brief, when it works, its tradeoff and your recommendation. Name the viewport used. If the request is exploration only, leave the options for the person to choose; if they asked you to choose and build, continue with the best-supported direction. Only when asked to bring a choice back, use `copy_to_parent` with the original `screenId`, the exploration as `fromScreenId`, and the chosen `itemIds`. This adds copies and keeps the originals.

If a poster is unavailable, report that visual review is blocked; do not claim the result was inspected.

## References

- Read [comparison](references/comparison.md) when selecting axes, setting the depth of exploration, or combining feedback.
