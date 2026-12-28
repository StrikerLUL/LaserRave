// UI loop, audio context, playlist and playback timing.
// Split out of main.js (same code). main.js calls the setup function at the end of this
// file at the spot where this code used to run. Values that several modules change live in ./state.js.

import { CFG } from '../config.js';
import { createFeatureRegistry } from '../FeatureRegistry.js';
import * as THREE from 'three';
import { makeGridBeats, makeFallbackSongMap } from '../MusicAnalysis.js';
import { getBeatInfo, getOutputLatency, computeCrossfadeStart } from '../BeatSync.js';
import { releaseSongs } from '../PlaylistMemory.js';
import { appState } from './state.js';
import { _col1 } from '../main.js';
import { camera, rainAudioSynth, rainEnabled } from './scene.js';
import { laserObjects, movingHeadObjects, updateShaderStaticColors } from './lasers.js';
import { beatInd, minimapCanvas, minimapContainer, mmCtx } from './atmosphere.js';
import { analyzeSong, loadAudio } from './songAnalysis.js';
import { liveInputActive, togglePlay } from './transport.js';
import { switchMode } from './beamControls.js';
import { beatCrossing, beatState, updateTimeline } from './timeline.js';

// ── Lightweight UI loop (separate from the 3D render loop) ───────────────────
// This used to run at the full display refresh rate and repaint the radar every
// single frame, even while it was hidden. A radar does not need 144 updates per
// second, and the repaint costs a full canvas clear + arc() per fixture.
const MINIMAP_FPS = 20;
const _mmDir = new THREE.Vector3();   // hoisted: this ran once per frame
let _mmLastDraw = 0;
let _beatIndLastKey = '';
let _uiLoopHandle = 0;

function drawMinimap() {
    if (!mmCtx || !minimapCanvas) return;

    // The canvas is 200x200; the old code drew in a 220-wide space centred on 110,
    // which pushed the whole radar off-centre and clipped its right/bottom edge.
    const size = minimapCanvas.width;
    const c = size / 2;
    const pad = size * 0.05;
    const inner = size - pad * 2;

    mmCtx.clearRect(0, 0, size, size);
    mmCtx.fillStyle = 'rgba(255, 255, 255, 0.05)';
    mmCtx.fillRect(pad, pad, inner, inner);
    mmCtx.strokeStyle = 'rgba(255, 255, 255, 0.2)';
    mmCtx.strokeRect(pad, pad, inner, inner);

    const halfSpan = inner / 2;
    const mapX = (x) => c + (x / 100) * halfSpan;
    const mapZ = (z) => c + (z / 60) * halfSpan;

    mmCtx.fillStyle = 'rgba(100, 100, 100, 0.3)';
    mmCtx.fillRect(mapX(-30), mapZ(-30), mapX(30) - mapX(-30), mapZ(0) - mapZ(-30));

    if (typeof laserObjects !== 'undefined') {
        mmCtx.fillStyle = '#00ffcc';
        for (let i = 0; i < laserObjects.length; i++) {
            const l = laserObjects[i];
            if (!l.pos) continue;
            mmCtx.beginPath();
            mmCtx.arc(mapX(l.pos.x), mapZ(l.pos.z), 2, 0, Math.PI * 2);
            mmCtx.fill();
        }
    }

    if (typeof movingHeadObjects !== 'undefined') {
        mmCtx.fillStyle = '#ffaa00';
        for (let i = 0; i < movingHeadObjects.length; i++) {
            const m = movingHeadObjects[i];
            if (!m.pos) continue;
            mmCtx.beginPath();
            mmCtx.arc(mapX(m.pos.x), mapZ(m.pos.z), 1.5, 0, Math.PI * 2);
            mmCtx.fill();
        }
    }

    if (typeof camera !== 'undefined') {
        mmCtx.fillStyle = '#ff00ff';
        mmCtx.beginPath();
        mmCtx.arc(mapX(camera.position.x), mapZ(camera.position.z), 4, 0, Math.PI * 2);
        mmCtx.fill();

        _mmDir.set(0, 0, -1).applyQuaternion(camera.quaternion);
        mmCtx.strokeStyle = 'rgba(255,0,255,0.8)';
        mmCtx.lineWidth = 1.5;
        mmCtx.beginPath();
        mmCtx.moveTo(mapX(camera.position.x), mapZ(camera.position.z));
        mmCtx.lineTo(mapX(camera.position.x + _mmDir.x * 20), mapZ(camera.position.z + _mmDir.z * 20));
        mmCtx.stroke();
    }
}

export function updateUIWorkflowLoop() {
    _uiLoopHandle = requestAnimationFrame(updateUIWorkflowLoop);

    if (beatInd && typeof beatState !== 'undefined') {
        const flash = beatState.flashDecay || 0;
        // Writing inline styles forces a style recalc, so only touch the DOM when
        // the rendered value actually changes.
        const col = beatState.isBeat ? -1 : Math.floor(flash * 255);
        const key = String(col);
        if (key !== _beatIndLastKey) {
            _beatIndLastKey = key;
            if (col < 0) {
                beatInd.style.background = '#00ffcc';
                beatInd.style.boxShadow = '0 0 15px #00ffcc';
            } else {
                beatInd.style.background = `rgb(0, ${col}, ${Math.floor(col * 0.8)})`;
                beatInd.style.boxShadow = `0 0 ${flash * 10}px #00ffcc`;
            }
        }
    }

    // Skip the radar entirely while it is hidden or the tab is in the background.
    if (!mmCtx || document.hidden) return;
    if (minimapContainer && minimapContainer.style.display === 'none') return;

    const now = performance.now();
    if (now - _mmLastDraw < 1000 / MINIMAP_FPS) return;
    _mmLastDraw = now;
    drawMinimap();
}

export function refreshLaserColors() {
    const cols = CFG.themes[CFG.theme];
    laserObjects.forEach((l, i) => {
        _col1.set(cols[i % cols.length]);
        l.color.copy(_col1);
    });
    updateShaderStaticColors();
}
// Feature modules from src/features/ (loaded at the end of this file, see FeatureRegistry.js)
export let features; // set in setupPlayback()
let tapTimes = [];            // manual BPM tap timestamps

export function initAudioContext() {
  if (appState.audioCtx) return true;
  try {
    const AudioCtxConstructor = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtxConstructor) throw new Error("AudioContext not supported");
    appState.audioCtx = new AudioCtxConstructor();
    appState.analyser = appState.audioCtx.createAnalyser();
    appState.analyser.fftSize = 2048;
    // The default 0.8 smears every kick over ~200 ms; the bands get their own
    // attack/release envelopes in the animation loop instead.
    appState.analyser.smoothingTimeConstant = 0.35;
    appState.dataArray = new Uint8Array(appState.analyser.frequencyBinCount);
    if (rainEnabled) {
        rainAudioSynth.init(appState.audioCtx);
        rainAudioSynth.start(appState.rainIntensity);
    }
    return true;
  } catch (e) {
    console.warn("Failed to initialize AudioContext, falling back to mock objects:", e);

    appState.audioCtx = {
        sampleRate: 44100,
        currentTime: performance.now() / 1000,
        destination: {},
        createAnalyser: () => ({
            fftSize: 2048,
            frequencyBinCount: 1024,
            connect: () => {},
            disconnect: () => {},
            getByteFrequencyData: (arr) => { if(arr) arr.fill(0); }
        }),
        createBuffer: (channels, length, sampleRate) => {
            try {
                const TempAudioContext = window.AudioContext || window.webkitAudioContext;
                if (TempAudioContext) {
                    const tempCtx = new TempAudioContext();
                    const buf = tempCtx.createBuffer(channels, length, sampleRate);
                    tempCtx.close().catch(() => {});
                    return buf;
                }
            } catch (e) {
                // fall through
            }
            return {
                duration: length / sampleRate,
                length: length,
                sampleRate: sampleRate,
                numberOfChannels: channels,
                getChannelData: () => new Float32Array(length)
            };
        },
        createBufferSource: () => ({
            buffer: null,
            connect: () => {},
            disconnect: () => {},
            start: () => {},
            stop: () => {},
            loop: false,
            onended: null
        }),
        createBiquadFilter: () => ({
            type: 'lowpass',
            frequency: { value: 1000 },
            Q: { value: 1 },
            connect: () => {}
        }),
        createGain: () => ({
            gain: {
                value: 1,
                setValueAtTime: () => {},
                cancelScheduledValues: () => {},
                linearRampToValueAtTime: () => {}
            },
            connect: () => {}
        }),
        resume: async () => {},
        state: 'running',
        createMediaStreamDestination: () => ({ stream: new MediaStream() }),
        decodeAudioData: async () => {
            try {
                const OfflineCtx = window.OfflineAudioContext || window.webkitOfflineAudioContext;
                if (OfflineCtx) {
                    const tempCtx = new OfflineCtx(1, 44100 * 10, 44100);
                    return tempCtx.createBuffer(1, 44100 * 10, 44100);
                }
            } catch (e) {
                // fall through
            }

            try {
                const TempAudioContext = window.AudioContext || window.webkitAudioContext;
                if (TempAudioContext) {
                    const tempCtx = new TempAudioContext();
                    const buf = tempCtx.createBuffer(1, tempCtx.sampleRate * 10, tempCtx.sampleRate);
                    tempCtx.close().catch(() => {});
                    return buf;
                }
            } catch (e) {
                // fall through
            }

            return {
                duration: 10,
                sampleRate: 44100,
                length: 441000,
                numberOfChannels: 1,
                getChannelData: () => new Float32Array(441000)
            };
        }
    };
    appState.analyser = appState.audioCtx.createAnalyser();
    appState.dataArray = new Uint8Array(appState.analyser.frequencyBinCount);
    if (rainEnabled) {
        rainAudioSynth.init(appState.audioCtx);
        rainAudioSynth.start(appState.rainIntensity);
    }
    return false;
  }
}

/**
 * Clock (ms) for everything timed inside the show (drop looks, flash guard).
 * During the video export it follows the video's frames, not the wall clock,
 * so "2 bars" stays 2 bars however long a frame takes to render.
 */
export function showNow() {
  return appState.isOfflineRendering ? appState.exportClockMs : performance.now();
}

export function getPlaybackTime() {
  if (!appState.playing || !appState.audioBuffer) return 0;
  if (appState.isOfflineRendering) return appState.playbackStartOffset % appState.audioBuffer.duration; // export: exactly this frame
  const now = appState.audioCtx ? appState.audioCtx.currentTime : (performance.now() / 1000);
  const elapsed = (now - appState.playbackStartCtxTime) + appState.playbackStartOffset;
  return elapsed % appState.audioBuffer.duration; // handle loop
}

/**
 * The song position the listener hears right now. audioCtx.currentTime runs
 * ahead of the speakers by the output latency (Bluetooth: 0.15–0.3 s), so
 * every visual lookup (beats, sections, song frames, keyframes) uses this
 * instead of getPlaybackTime(). The manual Sync-Offset slider adds to it.
 */
export function getSyncTime() {
  if (!appState.playing || !appState.audioBuffer) return 0;
  if (appState.isOfflineRendering) return getPlaybackTime(); // export: picture and sound are muxed exactly
  const now = appState.audioCtx ? appState.audioCtx.currentTime : (performance.now() / 1000);
  const delay = getOutputLatency(appState.audioCtx) + (CFG.syncOffsetMs || 0) / 1000;
  const elapsed = (now - appState.playbackStartCtxTime) + appState.playbackStartOffset - delay;
  if (elapsed < 0) return 0;
  return elapsed % appState.audioBuffer.duration;
}

export function handleBpmTap() {
  const now = performance.now();
  // Filter out taps older than 3 seconds
  tapTimes = tapTimes.filter(t => now - t < 3000);
  tapTimes.push(now);
  
  if (tapTimes.length >= 2) {
    let sum = 0;
    for (let i = 1; i < tapTimes.length; i++) {
      sum += tapTimes[i] - tapTimes[i-1];
    }
    const avgIntervalMs = sum / (tapTimes.length - 1);
    const tappedBPM = Math.round(60000 / avgIntervalMs);
    
    // Set manual BPM
    if (appState.songMap) {
      regenerateBeatsFromBPM(tappedBPM);
    } else {
      console.log(`BPM tapped: ${tappedBPM} (No active songMap to apply to)`);
    }
    
    const btn = document.getElementById('btn-tap-bpm');
    if (btn) {
      btn.textContent = `Tap: ${tappedBPM}`;
      btn.style.boxShadow = '0 0 15px #ff00ff';
      setTimeout(() => {
        btn.textContent = 'Tap';
        btn.style.boxShadow = 'none';
      }, 1500);
    }
  }
}

function regenerateBeatsFromBPM(bpm) {
  if (!appState.songMap || !appState.audioBuffer) return;
  appState.songMap.bpm = bpm;
  
  const duration = appState.audioBuffer.duration || 10;
  // Keep the bar position: anchor the new grid on the current "1" nearest
  // to the playhead (or the first analysed beat).
  let anchor = 0;
  const old = appState.songMap.beats || [];
  if (old.length) {
    const now = appState.playing ? getSyncTime() : appState.playbackStartOffset;
    let best = old.find(b => b.isDownbeat) || old[0];
    for (const b of old) {
      if (b.isDownbeat && Math.abs(b.time - now) < Math.abs(best.time - now)) best = b;
    }
    anchor = best.time;
  }
  const beats = makeGridBeats(bpm, anchor, duration, appState.songMap.hopSec, 0);
  beatCrossing.reset();

  appState.songMap.beats = beats;
  appState.waveformValid = false; // invalidate cache to redraw timeline waveform
  
  // Update UI elements
  const tlBpm = document.getElementById('tl-bpm');
  if (tlBpm) tlBpm.textContent = `${bpm} BPM (von Hand)`;
  
  console.log(`BPM manually set to ${bpm}. Generated ${beats.length} grid beats.`);
}

export function updatePlaylistUI() {
  const container = document.getElementById('playlist-container');
  const listEl = document.getElementById('playlist-list');
  const countEl = document.getElementById('playlist-count');
  
  if (!container || !listEl) return;
  
  if (appState.playlist.length === 0) {
    container.style.display = 'none';
    return;
  }
  
  container.style.display = 'block';
  if (countEl) countEl.textContent = appState.playlist.length;
  listEl.innerHTML = '';
  
  appState.playlist.forEach((item, idx) => {
    const itemEl = document.createElement('div');
    itemEl.style.display = 'flex';
    itemEl.style.justifyContent = 'space-between';
    itemEl.style.alignItems = 'center';
    itemEl.style.padding = '6px 10px';
    itemEl.style.borderRadius = '8px';
    itemEl.style.background = idx === appState.playlistIndex ? 'rgba(0, 255, 204, 0.15)' : 'rgba(255, 255, 255, 0.03)';
    itemEl.style.borderLeft = idx === appState.playlistIndex ? '3px solid var(--accent)' : '3px solid transparent';
    itemEl.style.cursor = 'pointer';
    itemEl.style.transition = 'all 0.2s ease';
    
    itemEl.onmouseenter = () => {
      if (idx !== appState.playlistIndex) itemEl.style.background = 'rgba(255, 255, 255, 0.08)';
    };
    itemEl.onmouseleave = () => {
      if (idx !== appState.playlistIndex) itemEl.style.background = 'rgba(255, 255, 255, 0.03)';
    };
    
    // Track title
    const titleEl = document.createElement('span');
    titleEl.textContent = `${idx + 1}. ${item.name}`;
    titleEl.style.overflow = 'hidden';
    titleEl.style.textOverflow = 'ellipsis';
    titleEl.style.whiteSpace = 'nowrap';
    titleEl.style.maxWidth = '80%';
    titleEl.style.color = idx === appState.playlistIndex ? 'var(--accent)' : 'var(--text-main)';
    titleEl.style.fontWeight = idx === appState.playlistIndex ? '600' : 'normal';
    
    titleEl.onclick = async () => {
      await playPlaylistItem(idx);
    };
    
    // Remove button
    const removeEl = document.createElement('button');
    removeEl.textContent = '✕';
    removeEl.style.background = 'none';
    removeEl.style.border = 'none';
    removeEl.style.cursor = 'pointer';
    removeEl.style.fontSize = '0.8rem';
    removeEl.style.opacity = '0.6';
    removeEl.style.transition = 'opacity 0.2s';
    removeEl.onmouseenter = () => removeEl.style.opacity = '1.0';
    removeEl.onmouseleave = () => removeEl.style.opacity = '0.6';
    removeEl.onclick = async (e) => {
      e.stopPropagation();
      await removePlaylistItem(idx);
    };
    
    itemEl.appendChild(titleEl);
    itemEl.appendChild(removeEl);
    features.call('decoratePlaylistItem', itemEl, item, idx);
    listEl.appendChild(itemEl);
  });
}

export async function playPlaylistItem(idx) {
  if (idx < 0 || idx >= appState.playlist.length) return;
  
  if (appState.playing && appState.source) {
    try { appState.source.stop(); } catch(e){}
    appState.playing = false;
  }
  
  appState.playlistIndex = idx;
  updatePlaylistUI();
  
  const item = appState.playlist[appState.playlistIndex];
  trimPlaylistMemory();
  // analysed before, only the sound was freed: decode it again, keep analysis and show
  if (!item.audioBuffer && item.file && item.songMap && !item.songMap.isPlaceholder && appState.audioCtx) {
    const tn = document.getElementById('track-name');
    if (tn) tn.textContent = `${item.name} wird geladen …`;
    try { await decodePlaylistItem(item); } catch (e) { console.warn('[Playlist] decode failed, loading from scratch', e); }
    if (appState.playlist[appState.playlistIndex] !== item) return; // another song was picked meanwhile
  }

  if (item.audioBuffer) {
    appState.playbackStartOffset = 0;
    appState.audioBuffer = item.audioBuffer;
    appState.songMap = item.songMap;
    appState.waveformValid = false;
    
    const ta = document.getElementById('param-lyrics-json');
    if (ta && appState.songMap && appState.songMap.songLyrics) ta.value = JSON.stringify(appState.songMap.songLyrics, null, 2);
    else if (ta) ta.value = "";

    document.getElementById('track-name').textContent = item.name;
    document.getElementById('song-timeline').classList.remove('hidden');
    switchMode(appState.currentMode);
    
    features.call('songPrepared', item, appState.songMap);
    await togglePlay(); 
    updateTimeline();
  } else {
    await loadAudio(item.file);
    features.call('songPrepared', item, appState.songMap);
    await togglePlay();
  }
}

async function removePlaylistItem(idx) {
  if (idx < 0 || idx >= appState.playlist.length) return;
  
  const wasPlayingCurrent = (idx === appState.playlistIndex);
  appState.playlist.splice(idx, 1);
  
  if (appState.playlist.length === 0) {
    await clearPlaylist();
    return;
  }
  
  if (wasPlayingCurrent) {
    let nextIdx = appState.playlistIndex;
    if (nextIdx >= appState.playlist.length) nextIdx = 0;
    await playPlaylistItem(nextIdx);
  } else {
    if (idx < appState.playlistIndex) {
      appState.playlistIndex--;
    }
    updatePlaylistUI();
  }
}

export async function clearPlaylist() {
  appState.playlist = [];
  appState.playlistIndex = -1;
  updatePlaylistUI();
  
  if (appState.playing && appState.source) {
    try { appState.source.stop(); } catch(e){}
  }
  appState.playing = false;
  appState.audioBuffer = null;
  appState.songMap = null;
  appState.waveformValid = false;
  
  document.getElementById('track-name').textContent = 'Kein Song geladen';
  const btnPP = document.getElementById('btn-play-pause');
  if (btnPP) {
    btnPP.textContent = 'Abspielen';
    btnPP.disabled = true;
  }
  setExportReady(false);
  document.getElementById('song-timeline').classList.add('hidden');
}

/** Frees the decoded sound of songs that are not current, next or previous. */
export function trimPlaylistMemory() {
  return releaseSongs(appState.playlist, appState.playlistIndex);
}

async function decodePlaylistItem(item) {
  if (item.audioBuffer) return;
  const ab = await item.file.arrayBuffer();
  item.audioBuffer = await appState.audioCtx.decodeAudioData(ab);
}

/** Decodes and analyses a playlist item in the background (no UI switch). */
export function preparePlaylistItem(item) {
  if (!item || !appState.audioCtx) return Promise.resolve(false);
  if (!item._preparing) {
    item._preparing = _preparePlaylistItem(item).finally(() => { item._preparing = null; });
  }
  return item._preparing;
}
async function _preparePlaylistItem(item) {
  await decodePlaylistItem(item);
  if (!item.songMap || item.songMap.isPlaceholder) {
    item.songMap = makeFallbackSongMap(item.audioBuffer.duration);
    const label = document.getElementById('track-name')?.textContent;
    item.songMap = await analyzeSong(item.audioBuffer, item.name);
    const tn = document.getElementById('track-name');
    const started = appState.playlist[appState.playlistIndex] === item;
    if (tn && label) tn.textContent = started ? item.name : label; // keep showing the current song
    // the user started this song while it was still being analysed: swap the placeholder
    if (started && appState.songMap?.isPlaceholder) {
      appState.songMap = item.songMap;
      appState.waveformValid = false;
      updateTimeline();
    }
  }
  features.call('songPrepared', item, item.songMap);
  return true;
}

export async function crossfadeToNext() {
  if (appState.crossfadeBusy || !appState.audioCtx || !appState.source || appState.playlist.length <= 1 || liveInputActive) return;
  appState.crossfadeBusy = true;
  try {
    const nextIdx = (appState.playlistIndex + 1) % appState.playlist.length;
    const item = appState.playlist[nextIdx];
    const startSource = appState.source;
    // If the song changed while the next one was loading, give up quietly
    if (!(await preparePlaylistItem(item)) || !appState.playing || appState.source !== startSource) { appState.crossfadeBusy = false; return; }

    const plan = currentTransitionPlan();
    const fade = Math.max(0.5, plan.fadeSec || CFG.crossfadeSec || 6);
    const ctxNow = appState.audioCtx.currentTime;
    const { startAt, offset } = computeCrossfadeStart(appState.songMap && appState.songMap.beats, getPlaybackTime(), ctxNow, item.songMap.beats);

    // Old song: fade out from startAt and stop afterwards (no auto-advance)
    const oldSource = appState.source, oldGain = appState.sourceGain;
    oldSource.onended = null;
    if (oldGain) {
      oldGain.gain.setValueAtTime(1, startAt);
      oldGain.gain.linearRampToValueAtTime(0, startAt + fade);
    }
    try { oldSource.stop(startAt + fade + 0.05); } catch (_) {}

    // New song: starts on the old song's bar "1", fades in
    const newSource = appState.audioCtx.createBufferSource();
    newSource.buffer = item.audioBuffer;
    newSource.loop = false;
    const newGain = appState.audioCtx.createGain();
    newGain.gain.setValueAtTime(0.0001, ctxNow);
    newGain.gain.setValueAtTime(0.0001, startAt);
    newGain.gain.linearRampToValueAtTime(1, startAt + fade);
    newSource.connect(newGain);
    newGain.connect(appState.analyser);
    newSource.start(startAt, offset);
    appState.pendingCrossfadeSource = newSource;
    newSource.onended = () => {
      if (appState.playing && appState.source === newSource) advanceAfterSongEnd();
    };

    // Visuals follow the new song once it actually starts
    const swapIn = Math.max(0, (startAt - appState.audioCtx.currentTime) * 1000);
    setTimeout(() => {
      if (!appState.playing) { appState.crossfadeBusy = false; try { newSource.stop(); } catch (_) {} return; }
      appState.source = newSource;
      appState.sourceGain = newGain;
      appState.pendingCrossfadeSource = null;
      appState.audioBuffer = item.audioBuffer;
      appState.songMap = item.songMap;
      appState.playlistIndex = nextIdx;
      trimPlaylistMemory();
      appState.playbackStartCtxTime = startAt;
      appState.playbackStartOffset = offset;
      beatCrossing.reset();
      appState.lastSectionId = -1;
      appState.waveformValid = false;
      updatePlaylistUI();
      const tn = document.getElementById('track-name');
      if (tn) tn.textContent = item.name;
      updateTimeline();
      appState.crossfadeBusy = false;
      console.log(`[Crossfade] → ${item.name}`);
    }, swapIn);
  } catch (e) {
    console.warn('[Crossfade] failed, falling back to a hard switch:', e);
    appState.crossfadeBusy = false;
  }
  // crossfadeBusy is released once the new song has taken over
}

/** A song ended on its own: next song with the setlist's transition (cut or blackout pause). */
export function advanceAfterSongEnd() {
  if (!features.first('songEnded')) playNextSong().catch(console.error);
}

/** How the current song hands over to the next one (a feature may decide, e.g. a setlist). */
export function currentTransitionPlan() {
  return features.first('transitionPlan')
    || (CFG.crossfade !== false ? { mode: 'crossfade', fadeSec: CFG.crossfadeSec || 6 } : { mode: 'cut' });
}

export async function playNextSong() {
  if (appState.playlist.length <= 1) return;
  let nextIdx = appState.playlistIndex + 1;
  if (nextIdx >= appState.playlist.length) nextIdx = 0;
  await playPlaylistItem(nextIdx);
}

export async function playPrevSong() {
  if (appState.playlist.length <= 1) return;
  let prevIdx = appState.playlistIndex - 1;
  if (prevIdx < 0) prevIdx = appState.playlist.length - 1;
  await playPlaylistItem(prevIdx);
}

// ── BPM-locked beat phase ─────────────────────────────────────
export function getBeatPhase() {
  if (liveInputActive) return appState.liveBeatPhase;
  if (!appState.songMap || !appState.songMap.beats || appState.songMap.beats.length < 2 || !appState.playing) return appState.t * 2;
  return getBeatInfo(appState.songMap.beats, getSyncTime()).phase;
}

// ── Analysis progress bar ─────────────────────────────────────
export function setProgress(pct, label) {
  const fill = document.getElementById('analysis-progress-fill');
  const wrap = document.getElementById('analysis-progress');
  const name = document.getElementById('track-name');
  if (fill) fill.style.width = Math.min(100, pct) + '%';
  if (wrap) wrap.style.display = pct >= 100 ? 'none' : 'block';
  if (name && label) name.textContent = label;
}

// ── HSL hue (0–360) → THREE.js hex int ───────────────────────
export function hueToHex(hue, sat = 1.0, lit = 0.58) {
  const h = ((hue % 360) + 360) % 360 / 360;
  const s = sat, l = lit;
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s, p = 2 * l - q;
  const hc = c => {
    c = ((c % 1) + 1) % 1;
    if (c < 1/6) return p + (q - p) * 6 * c;
    if (c < 1/2) return q;
    if (c < 2/3) return p + (q - p) * (2/3 - c) * 6;
    return p;
  };
  const r = Math.round(hc(h + 1/3) * 255);
  const g = Math.round(hc(h)       * 255);
  const b = Math.round(hc(h - 1/3) * 255);
  return (r << 16) | (g << 8) | b;
}

export function setupPlayback() {
    features = createFeatureRegistry();
}

/** The video export and its preview need an analysed song. */
export function setExportReady(on) {
  for (const id of ['btn-render', 'btn-render-preview']) {
    const b = document.getElementById(id);
    if (b) b.disabled = !on;
  }
}
