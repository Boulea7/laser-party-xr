# Asset credits / 素材署名

Laser Party (`laser-party-xr`) ships no binary icon font and no third-party
icon package: every UI icon is an inline SVG drawn directly in the page
markup (`web/index.html`, `web/js/ui.js`, `phone/js/screens.js`) or as the
app icon (`phone/icons/icon.svg`). The house style is a consistent 24×24
viewBox, `currentColor` strokes and round caps/joins.

## Inline SVG icons

Most glyphs are original line drawings created for Laser Party: the
navigation and chrome icons, pause/shield marks, the director clapperboard,
the gradient energy bolt, the P01–P16 pattern schematics, the wave/burst/
sparkle/flag/dot feed markers, the champion crown and the app icon.

A number of glyphs copy or lightly adapt open-source line-icon geometry. The
complete license texts are bundled under `assets/licenses/`; the lists below
name every derived glyph and its in-repo location.

### Feather Icons — MIT

Feather Icons, Copyright (c) 2013-2023 Cole Bemis
(<https://github.com/feathericons/feather>). Full MIT text:
[`assets/licenses/feather-MIT-LICENSE.txt`](licenses/feather-MIT-LICENSE.txt).

Near-verbatim geometry (only stroke width, point order or attribute
normalization differs):

| Feather glyph | In-repo usage |
| --- | --- |
| `volume-2`, `volume-x` | web `ICON.soundOn` / `ICON.soundOff`; phone `SVG.soundOn` / `SVG.soundOff` (the speaker glyphs) |
| `settings` | phone `SVG.gear` |
| `copy` | phone `SVG.copy` |
| `arrow-right` | phone `SVG.arrowRight`; web `ICON.arrowRight` |
| `x` | phone `SVG.close`; web `ICON.closeX` |
| `chevron-up`, `chevron-down` | web `ICON.chevronUp` / `ICON.chevronDown` |
| `chevron-right` | `FEED_ICON.chevronRight` and the `.advanced` summary chevron in `phone/js/screens.js` |
| `check` | `FEED_ICON.check` |
| `hash` | `FEED_ICON.hash` |

Adapted from Feather paths (coordinates rounded or redrawn, strokes added or
converted):

| Feather glyph | In-repo usage | Adaptation |
| --- | --- | --- |
| `share` | `SVG.share`, `ICON.share` | handle coordinates adjusted |
| `home` | `SVG.home` | roof/body simplified |
| `download` | `SVG.download` | reduced to three line paths |
| `smartphone` | `SVG.phone` | rect/line coordinates adjusted |
| `alert-triangle` | `FEED_ICON.warn`; web howto safety icon in `web/index.html` | coordinates rounded; exclamation rendered as a line plus a filled dot |
| `message-square` | `FEED_ICON.chat` | Feather bubble plus two text lines |
| `zap` | `FEED_ICON.bolt`, `SVG.boltSmall` | polygon converted to a path and coordinates adjusted |
| `trophy` | `SVG.trophy`, `ICON.trophy` | classic Feather-family trophy silhouette redrawn with the house normalization |

### Lucide — ISC

Lucide, Copyright (c) 2026 Lucide Icons and Contributors
(<https://github.com/lucide-icons/lucide>). Full ISC text, including
Lucide's Feather-derived icon notice:
[`assets/licenses/lucide-ISC-LICENSE.txt`](licenses/lucide-ISC-LICENSE.txt).

| Lucide glyph | In-repo usage | Status |
| --- | --- | --- |
| `rocket` | `FEED_ICON.rocket` | path data unchanged |
| `flame` | `FEED_ICON.flame` | path data unchanged |
| `circle-check` | `FEED_ICON.checkCircle` | adapted (circle radius and check coordinates adjusted) |
| `hourglass` | `FEED_ICON.hourglass` | adapted (simple four-path sandglass redrawn with inset terminals and adjusted curves) |

All other inline SVGs (including `SVG.clapper` / `ICON.clapper`,
`FEED_ICON.wave`, `FEED_ICON.burst`, `FEED_ICON.sparkle`, `FEED_ICON.flag`,
`FEED_ICON.dot`, the gradient `SVG.bolt`, the champion crown and the
P01–P16 schematics) are original drawings in the same convention.

## Emoji reactions (intentional content, not icons)

The six audience reactions (`clap` 👏, `gasp` 😮, `fire` 🔥, `tada` 🎉,
`heart` ❤️, `cheer` 📣) are protocol-level reaction payloads
(`relay/protocol.go` allowlist; GDD §protocol `reaction`). They are rendered
as large animated emoji on the headset and as the reaction picker/feed
content on phones; they are deliberately not replaced by SVG because the
reaction itself is the message. All chrome, status and category icons around
them are inline SVG.

## Audio

Sound cues are CC0-1.0 from the local `pico-asset-library/audio` library and
synced by `scripts/sync-audio.mjs`; per-cue sources and licenses are recorded
in `web/audio/CREDITS.json` and `docs/AUDIO_CREDITS.md`.

## Code license

The project code is released under the MIT License (see `LICENSE`); the Go
relay and its third-party Go dependencies carry their own licenses listed in
`relay/THIRD_PARTY_LICENSES.md` and `relay/licenses/`. The adapted Feather
and Lucide icon geometry above is covered by the license texts in
`assets/licenses/`.
