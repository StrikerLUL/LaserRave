// Beat state and the song timeline renderer (keyframe editor).
// Split out of main.js (same code). main.js calls the setup function at the end of this
// file at the spot where this code used to run. Values that several modules change live in ./state.js.

import { CFG } from '../config.js';
import { makeLightCue, fixtureHue } from '../FloorLightShow.js';
import { isCustomPattern, findCustomPattern } from '../PatternEditor.js';
import { patternLabel } from '../PatternNames.js';
import { PART_LABELS } from '../ShowGenerator.js';
import { chordAt } from '../Harmony.js';
import { getDropStartTimes } from '../MusicAnalysis.js';
import { BeatCrossingTracker, BandProcessor, LiveOnsetDetector, LiveTempoTracker } from '../BeatSync.js';
import { appState } from './state.js';
import { sectionLaserHues, timelineData } from '../main.js';
import { getPlaybackTime, updateUIWorkflowLoop } from './playback.js';
import { _lpd } from './songAnalysis.js';
import { renderCueList } from './cueEditor.js';
import { startDrag } from './studioTools.js';

// ─────────────────────────────────────────────
//  BEAT STATE  (real-time, supplements song map)
// ─────────────────────────────────────────────
export const beatState = { isBeat: false, isDownbeat: false, isPhraseStart: false, isTransient: false,
                    speedMult: 1.0, flashDecay: 0, strobeOn: true, strobeTimer: 0,
                    currentSceneIndex: 0 };
// Beats come from the analysed grid when there is one (exact, known ahead);
// the live detectors are only used for live input or before analysis.
export let beatCrossing; // set in setupTimeline()
export let liveKickDetector; // set in setupTimeline()
export let liveHatDetector; // set in setupTimeline()
export let liveTempo; // set in setupTimeline()

// Manual show control: the phone remote and the cue list can force a
// pattern, a colour, a blackout or the strobe on top of the automatic show.
export const showOverride = { blackout: false, strobe: false, hue: null, pattern: null };
// Real-time bands: fast attack / slower release + per-band auto gain.
// (The analyser's own smoothing is lowered so kicks are not smeared.)
export let rtBands; // set in setupTimeline()

// Beat-locked motion: movement runs at ½, 1, 2 … cycles per beat and only
// changes speed on a downbeat, so the lasers stay on the beat.
export const motion = { rate: 1, offset: 0 };
export function quantizeMotionRate(raw) {
    const r = Math.pow(2, Math.round(Math.log2(Math.max(0.2, raw))));
    return Math.min(4, Math.max(0.25, r));
}
/** Colour of floor light i: cue/remote colour, else the lasers' colours, else the theme. */
export function floorLightColor(i, n, hueShift, target) {
  if (appState.lightCue.hue === null && CFG.theme !== 'dynamic') {
    const cols = CFG.themes[CFG.theme] || [0xffffff];
    const k = (i + (hueShift ? Math.ceil(cols.length / 2) : 0)) % cols.length;
    return target.set(cols[k]);
  }
  return target.setHSL(fixtureHue(i, appState.lightCue, sectionLaserHues, hueShift) / 360, 0.95, 0.5);
}
let _cueListFor = null; // songMap the cue list panel currently shows
export function getDropTimes() {
    if (appState._dropTimesCache.map !== appState.songMap) appState._dropTimesCache = { map: appState.songMap, times: getDropStartTimes(appState.songMap) };
    return appState._dropTimesCache.times;
}

// ─────────────────────────────────────────────
//  SONG TIMELINE RENDERER
// ─────────────────────────────────────────────
// ─────────────────────────────────────────────
//  SONG TIMELINE RENDERER (KEYFRAME EDITOR)
// ─────────────────────────────────────────────
// Pan/tilt keyframes live on a 0..4 track (see updateTimeline); the middle (2)
// means "no offset", so the ends swing the whole rig by ±KF_ANGLE_RANGE rad.
const KF_ANGLE_CENTRE = 2.0;
const KF_ANGLE_RANGE = 1.0;
export function kfAngleToRad(v) { return ((v - KF_ANGLE_CENTRE) / KF_ANGLE_CENTRE) * KF_ANGLE_RANGE; }

export function getInterpolatedValue(trackName, time) {
    const track = timelineData[trackName];
    if (!track || track.length === 0) {
        if (trackName === 'intensity' || trackName === 'speed') return 1.0;
        return KF_ANGLE_CENTRE; // pan/tilt: centre of the 0..4 track = no offset

    }
    if (track.length === 1 || time <= track[0].time) return track[0].value;
    if (time >= track[track.length - 1].time) return track[track.length - 1].value;
    
    let left = track[0], right = track[track.length - 1];
    for (let i = 0; i < track.length - 1; i++) {
        if (time >= track[i].time && time <= track[i+1].time) {
            left = track[i];
            right = track[i+1];
            break;
        }
    }
    const ratio = (time - left.time) / (right.time - left.time);
    return left.value + (right.value - left.value) * ratio;
}
let waveformCanvas; // set in setupTimeline()

export function updateTimeline() {
  if (++appState.tlSkip % 10 !== 0) return;
  const canvas = document.getElementById('timeline-canvas');
  const svg = document.getElementById('timeline-svg');
  if (!canvas || !appState.songMap || !appState.audioBuffer) return;
  const W = canvas.clientWidth;
  const H = canvas.clientHeight;
  if (W < 10) return;

  if (canvas.width !== W || canvas.height !== H) {
      canvas.width = W; canvas.height = H;
      appState.waveformValid = false;
  }

  const ctx = canvas.getContext('2d');
  const dur = appState.audioBuffer.duration;
  const nowT = getPlaybackTime();
  ctx.clearRect(0, 0, W, H);

  // Background Waveform (cached)
  if (!appState.waveformValid) {
      waveformCanvas.width = W;
      waveformCanvas.height = H;
      const wCtx = waveformCanvas.getContext('2d');
      wCtx.clearRect(0, 0, W, H);
      for (let px = 0; px < W; px++) {
        const f = Math.min(Math.floor((px / W) * dur / appState.songMap.hopSec), appState.songMap.N - 1);
        const en = appState.songMap.energyMap[f];
        wCtx.fillStyle = `rgba(80,80,130,${en * 0.25})`;
        wCtx.fillRect(px, H - en * H * 0.48, 1, en * H * 0.48);
      }
      appState.waveformValid = true;
  }
  ctx.drawImage(waveformCanvas, 0, 0);

  // Section blocks
  const activeSec = appState.songMap.sections.find(s => s.startTime <= nowT && s.endTime > nowT);
  appState.songMap.sections.forEach((sec, i) => {
    const x0 = Math.round(sec.startTime / dur * W);
    const x1 = Math.round(sec.endTime   / dur * W);
    const hue = sec.baseHue;
    const active = sec === activeSec;
    ctx.fillStyle = `hsla(${hue},70%,${active?42:22}%,${active?0.35:0.1})`;
    ctx.fillRect(x0, 0, x1 - x0 - 1, H);
    ctx.strokeStyle = `hsla(${hue},100%,70%,${active?0.4:0.15})`;
    ctx.lineWidth = 1;
    ctx.strokeRect(x0 + 0.5, 0.5, x1 - x0 - 2, H - 1);
  });

  if (appState.songMap !== _cueListFor) { _cueListFor = appState.songMap; renderCueList(); }

  // Beat grid markers: bar lines, phrase starts, drops (beat editor)
  if (appState.songMap.beats && appState.songMap.beats.length && dur > 0) {
    const pxPerSec = W / dur;
    const period = appState.songMap.bpm ? 60 / appState.songMap.bpm : 0.5;
    const showBeats = period * pxPerSec >= 4;
    const showBars = period * 4 * pxPerSec >= 4;
    for (const b of appState.songMap.beats) {
      if (!(b.isPhraseStart || (b.isDownbeat && showBars) || showBeats)) continue;
      const x = Math.round(b.time * pxPerSec) + 0.5;
      const h = b.isPhraseStart ? H : b.isDownbeat ? H * 0.45 : H * 0.18;
      ctx.strokeStyle = b.isPhraseStart ? 'rgba(255,255,255,0.45)' : b.isDownbeat ? 'rgba(0,255,204,0.45)' : 'rgba(255,255,255,0.15)';
      ctx.beginPath(); ctx.moveTo(x, H); ctx.lineTo(x, H - h); ctx.stroke();
    }
    for (const c of (CFG.cueMarkers ? [] : (appState.songMap.cues || []))) { // with the marker layer on, src/features/cueTimeline.js draws them
      const x = Math.round(c.time * pxPerSec) + 0.5;
      ctx.strokeStyle = 'rgba(255,220,0,0.9)';
      ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, H * 0.6); ctx.stroke();
    }
    for (const sec of appState.songMap.sections) {
      if (!sec.isDropStart) continue;
      const x = Math.round(sec.startTime * pxPerSec);
      ctx.fillStyle = 'rgba(255,40,80,0.9)';
      ctx.beginPath(); ctx.moveTo(x - 5, 0); ctx.lineTo(x + 5, 0); ctx.lineTo(x, 8); ctx.closePath(); ctx.fill();
    }
  }

  // Playhead update
  const px = Math.round(nowT / dur * W);
  const ph = document.getElementById('timeline-playhead');
  if (ph) {
    ph.style.left = px + 'px';
  }

  // Meta labels
  const fmt = s => `${Math.floor(s/60)}:${String(Math.floor(s%60)).padStart(2,'0')}`;
  document.getElementById('tl-time').textContent = `${fmt(nowT)} / ${fmt(dur)}`;
  const keyLabel = appState.songMap.key ? ` · ${appState.songMap.key.name}` : '';
  document.getElementById('tl-bpm').textContent  = `${appState.songMap.bpm || 128} BPM${keyLabel}`;
  const nowChord = chordAt(appState.songMap.chords, nowT);
  // Show the LIVE active pattern (from livePatternDecider) next to the section baseline
  const livePatLabel = _lpd.currentPattern !== (activeSec ? activeSec.pattern : '') 
    ? ` → ${isCustomPattern(_lpd.currentPattern)
          ? '★ ' + ((findCustomPattern(appState.customPatterns, _lpd.currentPattern) || {}).name || 'eigenes Muster')
          : patternLabel(_lpd.currentPattern)}` : '';
  const tempoHintBtn = document.getElementById('btn-tempo-hint');
  if (tempoHintBtn) {
    const h = appState.songMap && !appState.songMap.gridEdited && appState.songMap.tempoHint;
    const auto = appState.songMap && !appState.songMap.gridEdited && appState.songMap.tempoAuto;
    tempoHintBtn.style.display = (h && h.suggest) || auto ? '' : 'none';
    if (auto) {
      tempoHintBtn.textContent = `${Math.round(appState.songMap.bpm)} BPM (auto ×2) ↩ ${Math.round(appState.songMap.bpm / 2)}?`;
      tempoHintBtn.title = 'Als Drum & Bass erkannt und das Tempo automatisch verdoppelt. Klicken, um das halbe Tempo zu nehmen.';
    } else if (h && h.suggest) {
      tempoHintBtn.textContent = `${Math.round(appState.songMap.bpm)} BPM → ${Math.round(appState.songMap.bpm * 2)}?`;
    }
  }
  document.getElementById('tl-section').textContent = activeSec 
    ? `Teil ${activeSec.id+1} · ${PART_LABELS[activeSec.type] || activeSec.type || ''} · ${patternLabel(activeSec.pattern)}${livePatLabel}${nowChord ? ' · ♪ ' + nowChord.name : ''}` : '—';
  
  // Render SVG Keyframe Curves
  const tracks = ['intensity', 'speed', 'pan', 'tilt'];
  const colors = { intensity: '#fff', speed: '#ff00ff', pan: '#00ffcc', tilt: '#ffcc00' };
  
  // Update path outlines and circles
  const ptsGroup = document.getElementById('kf-points');
  ptsGroup.innerHTML = '';
  
  tracks.forEach(tr => {
      const pathEl = document.getElementById(`curve-${tr}`);
      const trData = timelineData[tr];
      if (!pathEl) return;
      
      if (trData.length === 0) { pathEl.setAttribute('d', ''); return; }
      
      let d = '';
      trData.forEach((kf, idx) => {
          const kx = (kf.time / dur) * W;
          // value expected 0 to 2 mapped to H to 0
          const maxV = (tr === 'pan' || tr === 'tilt') ? 4 : 2;
          const mapVal = Math.max(0, Math.min(1, kf.value / maxV));
          const ky = H - (mapVal * H);
          
          if (idx === 0) d += `M ${kx} ${ky} `;
          else d += `L ${kx} ${ky} `;
          
          if (tr === appState.activeTrack) {
              const rect = document.createElementNS("http://www.w3.org/2000/svg", "rect");
              rect.setAttribute('x', kx - 4);
              rect.setAttribute('y', ky - 4);
              rect.setAttribute('width', 8);
              rect.setAttribute('height', 8);
              rect.setAttribute('class', `kf-point ${appState.selectedKeyframe === kf ? 'selected' : ''}`);
              rect.onmousedown = (e) => { e.stopPropagation(); startDrag(kf, e); };
              ptsGroup.appendChild(rect);
          }
      });
      pathEl.setAttribute('d', d);
      pathEl.style.stroke = colors[tr];
      pathEl.classList.toggle('active', tr === appState.activeTrack);
  });
}

export function setupTimeline() {
    beatCrossing = new BeatCrossingTracker();
    liveKickDetector = new LiveOnsetDetector({ sensitivity: 1.5, minIntervalSec: 0.22 });
    liveHatDetector = new LiveOnsetDetector({ sensitivity: 1.8, minIntervalSec: 0.08 });
    liveTempo = new LiveTempoTracker();
    rtBands = {
        subBass: new BandProcessor(0.005, 0.25),
        bass:    new BandProcessor(0.005, 0.18),
        kick:    new BandProcessor(0.003, 0.10),
        snare:   new BandProcessor(0.003, 0.10),
        mid:     new BandProcessor(0.010, 0.20),
        high:    new BandProcessor(0.003, 0.08),
    };
    appState.lightCue = makeLightCue(); // shared state for all non-laser lights (src/FloorLightShow.js)
    updateUIWorkflowLoop();
    waveformCanvas = document.createElement('canvas');
}
