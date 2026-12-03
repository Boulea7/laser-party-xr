# Asset credits / 素材署名

Laser Party (`laser-party-xr`) ships no binary icon font and no third-party
icon package: every UI icon is an inline SVG drawn directly in the page
markup (`web/index.html`, `web/js/ui.js`, `phone/js/screens.js`) or as the
app icon (`phone/icons/icon.svg`).

## Inline SVG icons

- All game/UI icons (navigation, sound, mute, pause, shield pips, director
  clapperboard, energy bolt, pattern schematics P01–P16, event-feed category
  markers, warning/check/chevron glyphs) are original line drawings created for
  Laser Party, using a consistent 24×24 viewBox, `currentColor` strokes and
  round caps/joins.
- Their stroke geometry follows the open line-icon conventions of:
  - **Feather Icons** — MIT License, Copyright (c) 2013-present Cole Bemis
    (<https://github.com/feathericons/feather>); several common glyph paths
    (speaker, copy, gear, share, trophy, arrow, home, download, close) are
    Feather-derived and used under the MIT License.
  - **Lucide** — ISC License, Copyright (c) 2022 Lucide Contributors
    (<https://github.com/lucide-icons/lucide>); the rocket and flame feed
    icons are adapted from Lucide paths under the ISC License.
- The laser beam glow is rendered with the vendored **three.js** r174
  (MIT, see `web/vendor/LICENSE-three.txt`) using stacked instanced cylinders;
  no post-processing or bloom dependency is bundled.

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
`relay/THIRD_PARTY_LICENSES.md` and `relay/licenses/`.
