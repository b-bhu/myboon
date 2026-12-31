---
name: feed-design
description: Refine MyBoon’s mobile Feed in the B design lab using real data, phone-sized interaction checks and a scoped UI handoff. Use for Stories, Calendar and Activity design work.
---

# MyBoon Feed design

Start with the decision someone is making on a phone. What would they want to know first, and what could they do next? Use that question to decide what earns space. Talk through one concrete example conversationally. When asked to look first, show the evidence and leave the mock alone.

## Find the real screen

- Check the current branch and the latest relevant mobile work. Trace the route into `apps/hybrid-expo/features/feed`, then follow its client, field names and API response. A stored field, a mobile response and a calculation are different things.
- Review `docs/design/index.html` for existing conventions, `docs/design/b/index.html` for interactive components, and `docs/design/unslop` for earlier explorations. Check the latest user approval for the specific frame. Acceptance of BStory2 does not settle BMosaic, Calendar or Activity.
- Use the smallest authorized sample that reveals real constraints. Check one busy day, a quiet day and a missing field. Preserve exact wording when showing prepared updates. Keep IDs, asset identity, time zones, units and quote freshness intact. Label illustrative data, and never commit private wallet or account records.

## Make one interaction work

Keep approved parts stable. Test one idea in the requested frame before changing adjacent screens. Preserve MyBoon’s palette and mobile navigation. Use typography and space to group content. Avoid dot separators, redundant headings, repeated strips and competing scroll areas.

- **Stories** — Check what the ranked list actually knows before adding tile content. Open the specific selected item and preserve the return position. For the reader, distinguish a Story item from an editorial update. Keep read-only paragraphs separate from eligible actions.
- **Calendar** — Take a real occurrence from upcoming to released. Check how the date, time zone, forecast, actual and previous values are communicated when some are missing. Preserve the occurrence identity on any existing Story link.
- **Activity** — Use the event’s actual subject, direction, amount, venue and window when supplied. Check whether two similar observations are distinguishable and what destination is really available.

Show the opening, a crowded middle and the return gesture. Try narrow and regular phone widths, both scroll directions and reduced motion. Check overlays, touch targets, keyboard escape, offline behavior and reset where applicable. For sticky elements measure remaining reading room. Compare rendered text against the source. Use a local file or an isolated render without starting a server.

## Review and hand off

When independent reviews are requested, ask a fresh reviewer for a fair score, a concrete usability problem and a devil’s advocate view. Treat the score as judgment, never user research. Briefly report the observed tradeoff and the change it motivated.

Separate accepted behavior, mock-only examples and unresolved ideas. For an authorized UI issue, use the repository’s write-issue skill and pin the merged frame to a verified commit. Give one coherent screen to the implementer. Leave adjacent experiments outside that issue and retain the user’s existing workflow for publication.
