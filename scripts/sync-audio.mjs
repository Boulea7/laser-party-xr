// sync-audio.mjs — copy the GDD §11.2 cue selection from the local CC0 asset
// library into web/audio/cues and generate CREDITS.json + docs/AUDIO_CREDITS.md.
//
// Source library (read-only): ~/Developer/Personal/pico-asset-library/audio
// Override the library location with the PICO_ASSET_LIBRARY environment variable.
// The manifest "path" values are prefixed with "audio/" while the manifest lives
// inside that directory, so the prefix is stripped when resolving files.
//
// Run: node scripts/sync-audio.mjs
import { readFileSync, writeFileSync, copyFileSync, mkdirSync } from 'node:fs';
import { dirname, join, extname } from 'node:path';
import { homedir } from 'node:os';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const repo = join(here, '..');
// Location-independent default: <home>/Developer/Personal/pico-asset-library/audio.
// Set PICO_ASSET_LIBRARY to point at the CC0 audio library on another machine.
const LIB = process.env.PICO_ASSET_LIBRARY
  || join(homedir(), 'Developer', 'Personal', 'pico-asset-library', 'audio');

// cueId -> source path relative to the audio library root (no leading audio/).
// Several cues share one source file; runtime rate/gain shaping is in web/js/audio.js.
const CUE_MAP = [
  ['ui_tap', 'opengameart/cyberpunk-ui/hi-tech-buttons/SFX/Btn.wav'],
  ['ui_back', 'opengameart/cyberpunk-ui/hi-tech-buttons/SFX/Button 8.wav'],
  ['ui_confirm', 'freesound/cyberpunk-ui/531512_cogfirestudios_positive-blip-effect_hq.ogg'],
  ['count_go', 'freesound/gentle-notification/717771_1bob_victory-chime_hq.ogg'],
  ['pattern_activate', 'opengameart/cyberpunk-ui/hi-tech-buttons/SFX/Laser Sound 3 VOL Up.mp3'],
  ['warn', 'opengameart/ambient-atmosphere/sfx-loops/alarm_01.ogg'],
  ['sweep_whoosh', 'opengameart/roller-coaster/wind/whoosh2.wav'],
  ['slowmo', 'freesound/cyberpunk-ui/856168_brktkrgll_cyberpunk-glitch-hologram-transition-whoosh_hq.ogg'],
  ['near_miss', 'freesound/gentle-notification/418164_johnnyguitar01_gentle-chime-tree-wav_hq.ogg'],
  ['combo_milestone', 'freesound/gentle-notification/708025_soup-underscore_wooden-wind-chime-in-breeze-sfx_hq.ogg'],
  ['hit_oooo', 'opengameart/roller-coaster/crowd/crowd-oooo.ogg'],
  ['shield_alarm', 'opengameart/ambient-atmosphere/sfx-loops/alarm_02.ogg'],
  ['crowd_shout', 'opengameart/roller-coaster/crowd/crowd-shouting.ogg'],
  ['round_end', 'freesound/gentle-notification/717771_1bob_victory-chime_hq.ogg'],
  ['champion', 'freesound/gentle-notification/619840_cogfirestudios_achievement-accomplish-jingle-app-ui_hq.ogg'],
  ['error_deny', 'freesound/cyberpunk-ui/865975_cvltiv8r_soft-glitch-notification-fx_hq.ogg'],
  ['ambience', 'freesound/ambient-atmosphere/221570_alaskarobotics_ambient-spacecraft-hum_hq.ogg'],
];

const manifest = JSON.parse(readFileSync(join(LIB, 'manifest.json'), 'utf8'));
const byPath = new Map(manifest.map((e) => [e.path.replace(/^audio\//, ''), e]));

const cuesDir = join(repo, 'web', 'audio', 'cues');
mkdirSync(cuesDir, { recursive: true });

const credits = [];
const mdRows = [];
for (const [cueId, srcRel] of CUE_MAP) {
  const meta = byPath.get(srcRel);
  if (!meta) throw new Error(`manifest entry missing for ${srcRel}`);
  if (meta.license !== 'CC0-1.0') {
    throw new Error(`refusing non-CC0 cue ${srcRel}: ${meta.license}`);
  }
  const ext = extname(srcRel);
  const outFile = `${cueId}${ext}`;
  copyFileSync(join(LIB, srcRel), join(cuesDir, outFile));
  const entry = {
    cueId,
    file: `cues/${outFile}`,
    sourceName: meta.name,
    license: meta.license,
    sourceUrl: meta.source_url,
  };
  credits.push(entry);
  mdRows.push(`| \`${cueId}\` | \`${meta.name}\` | CC0-1.0 | ${meta.source_url} |`);
  console.log(`copied ${cueId} <- ${srcRel}`);
}

writeFileSync(
  join(repo, 'web', 'audio', 'CREDITS.json'),
  JSON.stringify({
    generatedBy: 'scripts/sync-audio.mjs',
    library: 'pico-asset-library/audio',
    note: 'All cues are CC0-1.0 (public domain dedication). Runtime shaping (rate/gain/lowpass) is applied by web/js/audio.js.',
    cues: credits,
  }, null, 2) + '\n',
);

const md = `# Audio credits / 音频署名

All sound cues used by Laser Party are **CC0-1.0** (public domain dedication)
from the local CC0 asset library \`pico-asset-library/audio\`. Files are copied
into \`web/audio/cues/\` by \`scripts/sync-audio.mjs\`; \`web/audio/CREDITS.json\`
is the machine-readable manifest. No audio is fetched at runtime from the network.

激光派对使用的全部音频均来自本地 CC0 资产库，许可为 **CC0-1.0**；
运行时不发起任何网络音频请求。

| Cue | Source file | License | Source |
|---|---|---|---|
${mdRows.join('\n')}

Runtime processing (playback rate for combo pitch rises, slow-mo low-pass,
gain staging, looping ambience) is synthesized by the WebAudio engine in
\`web/js/audio.js\`; no additional samples are required. A small set of UI
blips is synthesized with WebAudio oscillators as a fallback if a cue file is
unavailable.
`;
writeFileSync(join(repo, 'docs', 'AUDIO_CREDITS.md'), md);
console.log(`wrote web/audio/CREDITS.json and docs/AUDIO_CREDITS.md (${credits.length} cues)`);
