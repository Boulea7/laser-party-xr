# Audio credits / 音频署名

All sound cues used by Laser Party are **CC0-1.0** (public domain dedication)
from the local CC0 asset library `pico-asset-library/audio`. Files are copied
into `web/audio/cues/` by `scripts/sync-audio.mjs`; `web/audio/CREDITS.json`
is the machine-readable manifest. No audio is fetched at runtime from the network.

激光派对使用的全部音频均来自本地 CC0 资产库，许可为 **CC0-1.0**；
运行时不发起任何网络音频请求。

| Cue | Source file | License | Source |
|---|---|---|---|
| `ui_tap` | `Btn.wav` | CC0-1.0 | https://opengameart.org/sites/default/files/SFX_0.zip |
| `ui_back` | `Button 8.wav` | CC0-1.0 | https://opengameart.org/sites/default/files/SFX_0.zip |
| `ui_confirm` | `531512_cogfirestudios_positive-blip-effect_hq.ogg` | CC0-1.0 | https://cdn.freesound.org/previews/531/531512_7614679-hq.ogg |
| `count_go` | `717771_1bob_victory-chime_hq.ogg` | CC0-1.0 | https://cdn.freesound.org/previews/717/717771_11611892-hq.ogg |
| `pattern_activate` | `Laser Sound 3 VOL Up.mp3` | CC0-1.0 | https://opengameart.org/sites/default/files/SFX_0.zip |
| `warn` | `alarm_01.ogg` | CC0-1.0 | https://opengameart.org/sites/default/files/sfx_loops.zip |
| `sweep_whoosh` | `whoosh2.wav` | CC0-1.0 | https://opengameart.org/sites/default/files/whoosh2_0.wav |
| `slowmo` | `856168_brktkrgll_cyberpunk-glitch-hologram-transition-whoosh_hq.ogg` | CC0-1.0 | https://cdn.freesound.org/previews/856/856168_18901108-hq.ogg |
| `near_miss` | `418164_johnnyguitar01_gentle-chime-tree-wav_hq.ogg` | CC0-1.0 | https://cdn.freesound.org/previews/418/418164_4844309-hq.ogg |
| `combo_milestone` | `708025_soup-underscore_wooden-wind-chime-in-breeze-sfx_hq.ogg` | CC0-1.0 | https://cdn.freesound.org/previews/708/708025_14714083-hq.ogg |
| `hit_oooo` | `crowd-oooo.ogg` | CC0-1.0 | https://opengameart.org/sites/default/files/oooooooooo.ogg |
| `shield_alarm` | `alarm_02.ogg` | CC0-1.0 | https://opengameart.org/sites/default/files/sfx_loops.zip |
| `crowd_shout` | `crowd-shouting.ogg` | CC0-1.0 | https://opengameart.org/sites/default/files/crowd_shouting_0.ogg |
| `round_end` | `717771_1bob_victory-chime_hq.ogg` | CC0-1.0 | https://cdn.freesound.org/previews/717/717771_11611892-hq.ogg |
| `champion` | `619840_cogfirestudios_achievement-accomplish-jingle-app-ui_hq.ogg` | CC0-1.0 | https://cdn.freesound.org/previews/619/619840_7614679-hq.ogg |
| `error_deny` | `865975_cvltiv8r_soft-glitch-notification-fx_hq.ogg` | CC0-1.0 | https://cdn.freesound.org/previews/865/865975_2520418-hq.ogg |
| `ambience` | `221570_alaskarobotics_ambient-spacecraft-hum_hq.ogg` | CC0-1.0 | https://cdn.freesound.org/previews/221/221570_1282865-hq.ogg |

Runtime processing (playback rate for combo pitch rises, slow-mo low-pass,
gain staging, looping ambience) is synthesized by the WebAudio engine in
`web/js/audio.js`; no additional samples are required. A small set of UI
blips is synthesized with WebAudio oscillators as a fallback if a cue file is
unavailable.
