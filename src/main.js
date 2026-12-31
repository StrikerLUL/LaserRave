// LaserRave entry point.
// main.js only holds the start-up order, a few shared helpers and the feature
// host (last block). The app itself lives in src/app/ (one module per area,
// shared mutable values in src/app/state.js) and new features go into
// src/features/ (see src/FeatureRegistry.js).
import { CFG } from './config.js';
import { SCENE_CONTROLS } from './PresetShare.js';
import * as THREE from 'three';
import { saveLayoutToStorage, loadLayoutFromStorage } from './StageBuilder.js';
import { upsertPattern, savePatterns } from './PatternEditor.js';
import { chordHueOffset, keyMoodShift } from './Harmony.js';
import { putCachedAnalysis } from './AnalysisCache.js';
import { findBeatIndex, getOutputLatency } from './BeatSync.js';
import { sanitizeCues } from './Cues.js';

// ── App modules (src/app/) ───────────────────────────────────────────────────
import { appState } from './app/state.js';
import {
    camera, controls, midiManager, rainEnabled, refreshCameraZone, renderer, scene, setRainState, setupScene
} from './app/scene.js';
import { ambientLight, sunLight, setupStageEnvironment } from './app/stageEnvironment.js';
import { allowAutoPyro, cancelPyro, firePyro, pyroSoundOf, setPyroByUser, setupPyro, stopPyro } from './app/pyro.js';
import { activeBeams, crowdObjects, laserObjects, syncManualOverrides, setupLasers } from './app/lasers.js';
import { crowdInstances, floorRig, initCrowd, setupCrowdAndLaserWriter } from './app/crowdAndLaserWriter.js';
import { setupAtmosphere } from './app/atmosphere.js';
import { fireCo2, fireConfetti, stopStageEffects } from './app/stageEffects.js';
import {
    clearPlaylist, features, getBeatPhase, getPlaybackTime, getSyncTime, playNextSong,
    playPlaylistItem, preparePlaylistItem, trimPlaylistMemory, updatePlaylistUI, setupPlayback, showNow
} from './app/playback.js';
import { setupSongAnalysis } from './app/songAnalysis.js';
import { liveInputActive, togglePlay } from './app/transport.js';
import { activeCues } from './app/liveShow.js';
import { setupUiBindings } from './app/uiBindings.js';
import { applyGridEdit, cueDraft, fillCueValues, saveCues, seekTo, setupCueEditor } from './app/cueEditor.js';
import { setupBeamControls } from './app/beamControls.js';
import {
    beatCrossing, floorLightColor, getDropTimes, liveTempo, showOverride, setupTimeline
} from './app/timeline.js';
import { setupLaserAnimation } from './app/laserAnimation.js';
import { setupFrameUpdates } from './app/frameUpdates.js';
import { crowdPlaces } from './app/liveCrowd.js';
import { setupStudioTools } from './app/studioTools.js';
import { setupRemoteSync } from './app/remoteSync.js';
import { connectMIDI, stageBuilder, setupControllers } from './app/controllers.js';
import {
    collectDmxFixtures, dmxOut, peFillControls, syncDmxUI, setupEditors
} from './app/editors.js';

// Shared with the modules in src/app/
export {
    _camShake, _col1, _col2, _lookTarget, _white, boxHelpers, dummy, globalFlareTexture,
    globalGoboTexture, sectionLaserHues, setSectionHueTargets, targetSectionHues, timelineData,
    updateGoboCanvas
};
// main.js exported these before the split; they stay available here.
export { initAudioContext } from './app/playback.js';
export { updateSelectionUI, selectAllLasers, deselectAllLasers, selectOddLasers, selectEvenLasers } from './app/beamControls.js';

// Procedural Lens Flare Texture Generator
function createFlareTexture() {
    const canvas = document.createElement('canvas');
    canvas.width = 512; canvas.height = 512;
    const ctx = canvas.getContext('2d');
    const grad = ctx.createRadialGradient(256, 256, 0, 256, 256, 256);
    grad.addColorStop(0, 'rgba(255, 255, 255, 1)');
    grad.addColorStop(0.05, 'rgba(200, 220, 255, 0.8)');
    grad.addColorStop(0.3, 'rgba(100, 150, 255, 0.2)');
    grad.addColorStop(1, 'rgba(0, 0, 0, 0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 512, 512);

    // Anamorphic horizontal streak
    ctx.fillStyle = 'rgba(80, 130, 255, 0.6)';
    ctx.fillRect(0, 254, 512, 4);
    ctx.fillRect(0, 253, 512, 6); // slightly softer edges for streak
    
    return new THREE.CanvasTexture(canvas);
}
const globalFlareTexture = createFlareTexture();

// Procedural Gobo Texture (Stripes/Dots)
function createGoboTexture() {
    const c = document.createElement('canvas');
    c.width = 256; c.height = 256;
    const tex = new THREE.CanvasTexture(c);
    tex.wrapS = THREE.ClampToEdgeWrapping;
    tex.wrapT = THREE.ClampToEdgeWrapping;
    tex.repeat.set(1, 1);
    return tex;
}
const globalGoboTexture = createGoboTexture();

function updateGoboCanvas(themeName) {
    const canvas = globalGoboTexture.image;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    const w = canvas.width;
    const h = canvas.height;
    
    // Clear canvas with deep black
    ctx.fillStyle = 'black';
    ctx.fillRect(0, 0, w, h);
    
    ctx.strokeStyle = 'white';
    ctx.fillStyle = 'white';
    ctx.lineWidth = 10;
    
    if (themeName === 'stripes') {
        for (let i = 0; i < w; i += 32) {
            ctx.fillStyle = (i / 32) % 2 === 0 ? 'white' : 'black';
            ctx.fillRect(i, 0, 16, h);
        }
    } else if (themeName === 'stars') {
        function drawStar(cx, cy, spikes, outerRadius, innerRadius) {
            let rot = Math.PI / 2 * 3;
            let x = cx;
            let y = cy;
            let step = Math.PI / spikes;

            ctx.beginPath();
            ctx.moveTo(cx, cy - outerRadius);
            for (let i = 0; i < spikes; i++) {
                x = cx + Math.cos(rot) * outerRadius;
                y = cy + Math.sin(rot) * outerRadius;
                ctx.lineTo(x, y);
                rot += step;

                x = cx + Math.cos(rot) * innerRadius;
                y = cy + Math.sin(rot) * innerRadius;
                ctx.lineTo(x, y);
                rot += step;
            }
            ctx.lineTo(cx, cy - outerRadius);
            ctx.closePath();
            ctx.fillStyle = 'white';
            ctx.fill();
        }
        drawStar(w/2, h/2, 5, 85, 35);
    } else if (themeName === 'rings') {
        for (let r = 24; r < w/2; r += 28) {
            ctx.beginPath();
            ctx.arc(w/2, h/2, r, 0, Math.PI * 2);
            ctx.lineWidth = 12;
            ctx.stroke();
        }
    } else if (themeName === 'spiral') {
        ctx.beginPath();
        ctx.moveTo(w/2, h/2);
        for (let theta = 0; theta < 30; theta += 0.1) {
            let r = theta * 3.5;
            let x = w/2 + Math.cos(theta) * r;
            let y = h/2 + Math.sin(theta) * r;
            ctx.lineTo(x, y);
        }
        ctx.lineWidth = 14;
        ctx.stroke();
    } else {
        // Solid (white)
        ctx.fillStyle = 'white';
        ctx.fillRect(0, 0, w, h);
    }
    
    globalGoboTexture.needsUpdate = true;
}
// Set initial gobo canvas texture
updateGoboCanvas('stripes');

const dummy = new THREE.Object3D(); // Reused helper – never allocate inside loops!
// Pre-allocated objects to avoid per-frame GC pressure
const _col1 = new THREE.Color();
const _col2 = new THREE.Color();
const _white = new THREE.Color(0xffffff);
const _v1 = new THREE.Vector3();
const _v2 = new THREE.Vector3();
const _v3 = new THREE.Vector3();
const _camShake = new THREE.Vector3();
const _targetPos = new THREE.Vector3();
const _lookTarget = new THREE.Vector3();

export let isTargetingMode = false;
export function setTargetingMode(val) { isTargetingMode = val; }
const boxHelpers = new Map(); // Store BoxHelpers for highlighted lasers
window.mpSystem = null;

// ── Timeline & Projection State ──
const timelineData = {
    intensity: [], // array of { time: 0, value: 1.0, type: 'linear' }
    speed: [],
    pan: [],
    tilt: []
};

// ── Section-color + BPM + variation state ────────────────────
let sectionLaserHues  = []; // per-laser current hue (0–360 HSL)
let targetSectionHues = []; // transition target for current section

function setSectionHueTargets(section) {
  const n = laserObjects.length;
  // Key mood (minor = cooler, major = warmer) + a small shift per chord
  const harmonyShift = appState.songMap ? keyMoodShift(appState.songMap.key) + chordHueOffset(appState.currentChord, appState.songMap.key) : 0;
  const base = (((section.baseHue + appState.phraseHueShift + harmonyShift) % 360) + 360) % 360;
  const forcedHue = (showOverride.hue !== null) ? showOverride.hue : appState.cueState.hue;
  for (let i = 0; i < n; i++) {
    if (forcedHue !== null && forcedHue !== undefined) {
      // One colour from the remote / a cue, with a slight spread per laser role
      targetSectionHues[i] = ((forcedHue + (i % 3 - 1) * 12) % 360 + 360) % 360;
    } else if (CFG.theme === 'dynamic') {
      // Roles: 0=Bass, 1=Mid, 2=High
      const role = i % 3;
      targetSectionHues[i] = (base + (role === 0 ? 0 : role === 1 ? 120 : 240)) % 360;
    } else {
      targetSectionHues[i] = (base + i * (360 / n)) % 360;
    }
    if (sectionLaserHues[i] === undefined) sectionLaserHues[i] = targetSectionHues[i];
  }
}

// ── The rest of the app lives in src/app/ (split out of this file). ──
// Their setup code runs here, in the same order as when it was all in main.js.
setupScene();
setupStageEnvironment();
setupPyro();
setupLasers();
setupCrowdAndLaserWriter();
setupAtmosphere();
setupPlayback();
setupSongAnalysis();
setupUiBindings();
setupCueEditor();
setupBeamControls();
setupTimeline();
setupLaserAnimation();
setupFrameUpdates();
setupStudioTools();
setupRemoteSync();
setupControllers();
setupEditors();

// ─────────────────────────────────────────────
//  APP HOST & FEATURE MODULES  (keep this block at the very end of main.js)
// ─────────────────────────────────────────────
// New features go into their own file in src/features/ and get `appHost`;
// see src/FeatureRegistry.js. If a feature needs something from main.js that
// is not here yet, add it to appHost instead of appending code below.
function getLaserOverrides() {
  return laserObjects.filter(l => l.isManualOverride).map(l => ({
    id: l.id, manualPan: l.manualPan, manualTilt: l.manualTilt, manualIntensity: l.manualIntensity,
    manualSpread: l.manualSpread, manualColor: '#' + l.manualColor.getHexString(), manualPattern: l.manualPattern,
  }));
}
function applyLaserOverrides(list) {
  laserObjects.forEach(l => { l.isManualOverride = false; });
  for (const d of list) {
    const l = laserObjects.find(lo => lo.id === d.id);
    if (!l) continue;
    l.isManualOverride = true;
    l.manualPan = +d.manualPan || 0;
    l.manualTilt = +d.manualTilt || 0;
    l.manualIntensity = d.manualIntensity !== undefined ? +d.manualIntensity : 1.0;
    l.manualSpread = +d.manualSpread || 1.0;
    if (typeof d.manualColor === 'string' && /^#[0-9a-f]{6}$/i.test(d.manualColor)) l.manualColor.set(d.manualColor);
    l.manualPattern = typeof d.manualPattern === 'string' ? d.manualPattern : 'auto';
  }
  syncManualOverrides();
  if (typeof updateInspectorUI === 'function') updateInspectorUI();
}
/** Sets scene values through their controls, so the usual handlers rebuild the stage. */
function applySceneCfg(cfg, layout) {
  if (layout) saveLayoutToStorage(layout);
  for (const c of SCENE_CONTROLS) {
    if (!(c.key in cfg)) continue;
    const inp = document.getElementById(c.id);
    const v = c.toInput ? c.toInput(cfg[c.key]) : cfg[c.key];
    if (!inp) { CFG[c.key] = cfg[c.key]; continue; }
    if (inp.tagName === 'SELECT' && ![...inp.options].some(o => o.value === String(v))) continue;
    inp.value = String(v);
    inp.dispatchEvent(new Event(c.ev, { bubbles: true }));
  }
}
function localBpm() {
  if (liveInputActive || !appState.songMap || !appState.songMap.beats || appState.songMap.beats.length < 2) return liveTempo.bpm || 0;
  const i = Math.max(0, Math.min(appState.songMap.beats.length - 2, findBeatIndex(appState.songMap.beats, getSyncTime())));
  const span = appState.songMap.beats[i + 1].time - appState.songMap.beats[i].time;
  return span > 0 ? 60 / span : (appState.songMap.bpm || 0);
}

let effectCtx = null;
const appHost = {
  /** colour of the non-laser lights (cue, laser or theme colour), written to `target` */
  lightColor: (target, i = 0) => floorLightColor(i, 1, 0, target),
  CFG, midiManager, scene, renderer,
  pyro: {
    /** shot: seconds or { pattern, dur, span }. auto = by the song: returns false when the user switched the pyro off */
    fire: (shot, { auto = false } = {}) => {
      if (!auto) setPyroByUser(true);
      else if (!allowAutoPyro()) return false;
      firePyro(shot);
      return true;
    },
    cancel: cancelPyro,
    userOff: () => appState.pyroUserOff,
    soundOf: pyroSoundOf,
    /** how strongly all flames burn right now, 0..1 */
    glow: () => { const f = appState.pyroSystems.filter(p => p.type === 'flame'); return f.length ? f.reduce((a, p) => a + p.level, 0) / f.length : 0; },
    enabled: () => appState.pyroEnabled,
    count: () => appState.pyroSystems.length,
  },
  dmx: {
    fixtures: collectDmxFixtures,
    refreshProfiles: syncDmxUI,
    output: dmxOut,
  },
  effects: {
    co2: (big = false) => fireCo2(big),
    confetti: amount => fireConfetti(amount),
    clearJets: () => stopStageEffects({ jetsOnly: true }),
    /** by hand, with sound: { pyro: seconds, co2, confetti } */
    fire: opts => features.get('cue-effects')?.fire(opts),
    /** true while NOT-AUS is on: nothing may fire */
    blocked: () => !!features.first('forceBlackout'),
  },
  /** light from the stage on the crowd (rgb, may be > 1); flames and fireworks add their glow */
  crowdLight: color => {
    if (!crowdInstances) return;
    features.call('crowdGlow', color);
    crowdInstances.setStageLight(color, CFG.stagePreset === 'arena' ? 0 : -20);
  },
  /** NOT-AUS: everything that burns, flies or sparkles goes out at once */
  stopEffects: () => {
    stopPyro();
    stopStageEffects();
    features.call('effectsStop');
    showOverride.strobe = false;
    appState.cueState.strobe = false;
  },
  outputLatency: () => (appState.audioCtx ? getOutputLatency(appState.audioCtx) : 0),
  audio: {
    ctx: () => appState.audioCtx,
    /** for flames and fireworks: also there before a song is loaded; null without Web Audio */
    effectCtx: () => {
      if (appState.audioCtx) return appState.audioCtx;
      if (!effectCtx && typeof AudioContext !== 'undefined') effectCtx = new AudioContext();
      if (effectCtx && effectCtx.state === 'suspended') effectCtx.resume().catch(() => {});
      return effectCtx;
    },
  },
  canvas: () => renderer.domElement,
  offline: () => appState.isOfflineRendering, // a video is being exported
  lights: { ambient: ambientLight, sun: sunLight },
  crowd: () => crowdObjects,
  /** { area, pit }: where the crowd stands and its moshpit, or null (src/app/liveCrowd.js) */
  crowdPlaces,
  rebuildCrowd: () => initCrowd(),
  weather: {
    /** rain on/off (also starts and stops its sound) */
    rain: on => { if (on !== rainEnabled) setRainState(on); },
    raining: () => rainEnabled,
    /** haze the weather adds to the slider "Nebel", 0..1 */
    haze: v => { appState.weatherHaze = v; },
  },
  /** every lamp that shines right now: [{pos, dir, color, isLaser, level?}] (lasers, moving heads, uplights) */
  lamps: () => (floorRig ? activeBeams.concat(floorRig.lamps()) : activeBeams),
  lasers: {
    setVisible: v => { for (const im of [appState.laserCoreIM, appState.laserTubeIM, appState.laserSpotsIM]) if (im) im.visible = !!v; },
  },
  remoteCount: () => (window.mpSystem && window.mpSystem.remotes ? window.mpSystem.remotes.length : 0),
  ensureMidi: connectMIDI,
  sanitizeCues,
  setBlackout: v => { showOverride.blackout = !!v; },
  onCameraPathToggle: on => { if (!on) controls.enabled = true; },
  playlist: {
    get: () => appState.playlist,
    index: () => appState.playlistIndex,
    setIndex: i => { appState.playlistIndex = i; },
    refresh: updatePlaylistUI,
    next: playNextSong,
    prepare: preparePlaylistItem,
    trimMemory: trimPlaylistMemory,
    play: i => playPlaylistItem(i),
    set: async (items, play) => {
      if (play) await clearPlaylist();
      const cur = appState.playlist[appState.playlistIndex];
      appState.playlist = items;
      // keep the current song selected after a re-order
      appState.playlistIndex = play ? -1 : appState.playlist.indexOf(cur);
      updatePlaylistUI();
      if (play && appState.playlist.length) await playPlaylistItem(0);
    },
  },
  show: {
    /** puts a show file on a song once it is analysed (src/features/showFile.js) */
    queueFile: (songName, file) => features.get('show-file')?.queue(songName, file),
    /** „Show automatisch erstellen“ for the current song (src/features/autoShow.js) */
    autoCreate: () => features.get('auto-show')?.create(),
  },
  song: {
    map: () => appState.songMap,
    buffer: () => appState.audioBuffer,
    name: () => (appState.playlist[appState.playlistIndex] && appState.playlist[appState.playlistIndex].name) || (appState.songMap && appState.songMap.fileName) || '',
    playing: () => appState.playing,
    /** the sound comes from the live input (microphone, tab), not from the loaded song */
    live: () => liveInputActive,
    time: () => getPlaybackTime(),
    syncTime: () => getSyncTime(),
    position: () => (appState.playing ? getSyncTime() : appState.playbackStartOffset),
    beatPhase: () => getBeatPhase(),
    bpm: localBpm,
    /** what the lights do right now: idle, silent, calm, groove, build, drop */
    part: () => (appState.lightCue ? appState.lightCue.part : 'idle'),
    dropTimes: () => getDropTimes(),
    /** a drop fired by hand (MIDI, remote), found in the live input or set as a cue is running */
    manualDrop: () => appState.playing && showNow() < appState.manualDropUntil,
    seek: t => seekTo(t),
    playAt: async t => { if (!appState.audioBuffer) return; appState.playbackStartOffset = Math.max(0, Math.min(t, appState.audioBuffer.duration - 0.1)); if (!appState.playing) await togglePlay(); },
    pause: async () => { if (appState.playing) await togglePlay(); },
    saveMap: () => saveCues(),
    /** Stores the current song map (incl. lyrics) in the analysis cache. */
    cacheMap: () => { if (appState.songMap && appState.songMap.cacheKey) return putCachedAnalysis(appState.songMap.cacheKey, appState.songMap).catch(() => {}); },
    /** Change the beat grid (fn edits song.map().beats); saves it and redraws the timeline. */
    editGrid: fn => applyGridEdit(fn),
    /** After the beat grid / drops of the current song were replaced (e.g. by a show file). */
    gridChanged: () => { beatCrossing.reset(); appState._dropTimesCache = { map: null, times: [] }; appState.waveformValid = false; },
  },
  cues: {
    /** the cue as set in the editor right now: { action, value, beats, id?, time? } */
    draft: cueDraft,
    /** cues that play: the song's own, or its live show */
    active: () => activeCues(appState.songMap) || [],
  },
  camera: {
    /** where the picture is taken from (do not change it) */
    position: () => camera.position,
    /** keys of the camera flight that plays with the song, or null */
    flight: () => features.get('show-tools')?.cameraFlight() || null,
    /** Audience zone of the current stage (src/CameraDirector.js getCameraBounds). */
    bounds: () => { if (!appState.camBounds) refreshCameraZone(); return appState.camBounds; },
    get: () => {
      const dir = new THREE.Vector3();
      camera.getWorldDirection(dir);
      const target = controls.enabled ? controls.target.clone() : camera.position.clone().addScaledVector(dir, 10);
      return { pos: camera.position.toArray(), target: target.toArray(), fov: camera.fov };
    },
    /** back to the camera the user turns with the mouse */
    free: () => { controls.enabled = true; camera.fov = 60; camera.updateProjectionMatrix(); },
    apply: (pos, target, fov) => {
      camera.position.fromArray(pos);
      controls.target.fromArray(target);
      camera.fov = fov; camera.updateProjectionMatrix();
      camera.lookAt(controls.target);
      controls.update();
    },
  },
  stage: {
    getLayout: () => (CFG.stagePreset === 'custom' ? loadLayoutFromStorage() : null),
    getLaserOverrides,
    applyLaserOverrides,
    getPatterns: () => appState.customPatterns,
    mergePatterns: list => {
      for (const p of list) appState.customPatterns = upsertPattern(appState.customPatterns, p);
      savePatterns(typeof window !== 'undefined' ? window.localStorage : null, appState.customPatterns);
      if (typeof peFillControls === 'function') peFillControls();
      if (typeof fillCueValues === 'function') fillCueValues();
    },
    applyCfg: applySceneCfg,
    builderDraft: () => (stageBuilder.active ? stageBuilder.fixtures : null),
    setBuilderDraft: list => { if (Array.isArray(list)) stageBuilder.setFixtures(list); },
  },
};
features.load(import.meta.glob('./features/*.js', { eager: true }), appHost);
updatePlaylistUI();
