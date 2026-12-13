# Ostler — design record

**Direction since 0.4.0 (2026-12-13): near-black instrument.** The owner said the glass UI looked
"like an old iPhone" (floating rounded panels, pastel washes, pill toggles) and asked for a new
look. It is now a single dark theme, full-bleed and solid, closer to Linear or Raycast than to iOS.
The light theme and its switch were removed; the house style is near-black only.

**Palette:** oklch tokens at the top of `src/styles.css`. Neutrals are near-black with a faint cool
cast: rail `13.6%`, page `15.8%`, raised surface `19.2%`, hairlines at 8.5% and 14% white. Text
`94%`, muted `66%`, faint `48%`. One colour means "on": deep-tide teal, lit for dark
(`oklch(79% 0.115 183)`), with a 13% wash for on-state backgrounds. Danger and warn are the only
other colours.

**Type:** Hanken Grotesk for the interface, Commit Mono for everything machine-shaped: server and
tool names, counts, the claude version, run stats, model names, labels inside tool calls.

**Layout:** a 264px rail flush to the left edge, then the page. Both have a 48px header on the same
line. The transcript and the composer share one centred 80ch column.

**Controls:** switches are squared keys (4px corners, a square thumb that moves right and lights
teal), not pills. Buttons are solid with hairline borders, 6px corners; the primary is teal with
dark text. No scale-on-press, no blur, no gradients. Dialogs are solid with a 2px/8px shadow.

**Recognisable idea:** the rail of switches is the product. What is switched on is exactly what
the next `claude -p` run gets. Tool calls read as a single timeline line in mono, and the
waterfall under each answer shows the run on a time axis in the same teal.

**Mark:** a horseshoe on a deep-tide tile, six nail holes for server slots, one lit for a server
switched on (`scripts/make-icon.swift`, `public/favicon.svg`, `site/logo.svg`; keep them in step).

**How it differs from the last project:** Klaxon (2026-12-06) is loud liquid glass with amber and
wine colour fields. Ostler is flat, near-colourless and dense, with one teal accent and no
translucency at all.

**House rules:** "Made by FintonLabs" is the info button in the rail footer (`AboutButton.tsx`).
Motion is state change only, 120-140ms ease-out; `prefers-reduced-motion` is honoured in
`styles.css`. Nothing loops on a persistent control.

**Splash (0.6.0):** the mark builds itself once at start-up: the tile, the shoe drawn as one
stroke, the nail holes in turn around the shoe, then the one slot lights teal and the name fades in
(about 1.1s, one shot, never looping). Reduced motion shows the finished mark. In the app it covers
the backend's start-up; in a browser it plays once per tab.

**Site:** `site/` is the GitHub Pages landing page, same dark tokens and type.
