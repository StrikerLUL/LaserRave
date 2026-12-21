// Checks whether a show would work with real lasers and sits on the music.
//
//   node scripts/show-check.mjs song.mp3 show.laserrave-show.json [vorher.laserrave-show.json]
//        [--from s] [--to s] [--lasers 60] [--json] [--alt]
//
// Plays the show headless (same patterns and laser cues as the app) and
// prints: colours at once, flicker, jumps, shake, beams into the audience,
// flashes on kick / snare / beat, changes on 8-bar phrases, symmetry
// (src/ShowRealism.js). With a second show file both are compared
// (vorher → nachher). --alt measures the "vorher" show with the app as it
// was before Dec 21 2026 (shake at peak drops).
import { readFileSync } from 'node:fs';
import { readAudio } from './lib/audio.mjs';
import { analyzeAudioData, applyAutoDoubleTempo } from '../src/MusicAnalysis.js';
import { parseShowFile, fmtTime } from '../src/ShowFile.js';
import { ALL_PATTERN_NAMES } from '../src/LaserPatterns.js';
import { checkShowRealism, realismReport } from '../src/ShowRealism.js';

const args = process.argv.slice(2);
const flag = n => { const i = args.indexOf(n); if (i < 0) return null; const v = args[i + 1]; args.splice(i, 2); return v; };
const bool = n => { const i = args.indexOf(n); if (i < 0) return false; args.splice(i, 1); return true; };
const from = +(flag('--from') || 0), toArg = flag('--to');
const lasers = Math.max(8, Math.min(256, +(flag('--lasers') || 60)));
const asJson = bool('--json'), alt = bool('--alt');
const [songPath, showPath, beforePath] = args;
if (!songPath || !showPath) { console.log('node scripts/show-check.mjs song.mp3 show.laserrave-show.json [vorher.laserrave-show.json] [--from s] [--to s] [--lasers 60] [--json] [--alt]'); process.exit(1); }

const { mono, sr } = readAudio(songPath);
const duration = mono.length / sr;
const map = analyzeAudioData(mono, sr, {});
map.duration = duration;
applyAutoDoubleTempo(map);
const appBeats = map.beats, appBpm = map.bpm;

function measure(path, legacy) {
    const { show } = parseShowFile(JSON.parse(readFileSync(path, 'utf8')), { patternNames: ALL_PATTERN_NAMES, duration });
    map.beats = show.grid ? show.grid.beats : appBeats;
    map.bpm = show.grid ? (show.grid.bpm || appBpm) : appBpm;
    return checkShowRealism(map, show.cues, { lasers, sections: show.sections, legacy, from, to: toArg !== null ? +toArg : null });
}

const after = measure(showPath, false);
const before = beforePath ? measure(beforePath, alt) : null;
if (asJson) { console.log(JSON.stringify({ after, before }, null, 2)); process.exit(0); }
console.log(`Show-Check ${fmtTime(from)} – ${fmtTime(toArg !== null ? +toArg : duration)}, ${lasers} Laser${before ? '  (vorher → nachher)' : ''}`);
for (const l of realismReport(after, before)) console.log(l);
