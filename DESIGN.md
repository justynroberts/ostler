# Ostler — design record

**Palette:** the project's own oklch tokens in `src/styles.css`, cool grey-green neutrals with one
accent, deep-tide (`oklch(47% 0.095 195)` light, `oklch(81% 0.085 190)` dark). Danger and warn are
the only other colours. Light and dark are both designed; the switch sits in the rail footer.

**Type:** Hanken Grotesk for the interface, Commit Mono for commands, URLs, tool names and trace
values. Both self-hosted.

**Layout:** a fixed rail of servers on the left (switches, sets, per-server actions on hover) and
the transcript on the right with the message box at the foot. Dialogs for adding, connecting,
inspecting tools and run settings. No dashboard, no cards grid.

**Recognisable idea:** the rail of switches is the product. What is switched on is exactly what
the next `claude -p` run gets, and the waterfall under each answer shows what that run did with it.

**Mark:** a horseshoe on a deep-tide tile, six nail holes for server slots, one lit for a server
switched on (`scripts/make-icon.swift`, `public/favicon.svg`, `site/logo.svg`; keep them in step).

**Surfaces:** quiet glass. The rail is fluted glass (fine vertical ribs, 24px blur) and the reading
side is clear glass over two faint teal washes in opposite corners; dialogs blur what is behind
them.

**How it differs from the last project:** Klaxon (2026-12-06) is loud liquid glass: amber and wine
colour fields, a background grid and hard-edged discs for the glass to bend. Ostler's glass is
near-colourless and ribbed rather than liquid, one teal accent, no shapes behind it, and the trace
waterfall as its only graphic.

**House rules:** "Made by FintonLabs" is the info button in the rail footer (`AboutButton.tsx`).
Motion is state change only and `prefers-reduced-motion` is honoured in `styles.css`. Nothing
loops on a persistent control.

**Site:** `site/` is the GitHub Pages landing page, same tokens and type, light only.
