// Live pattern decision, full song analysis and playback state.
// Split out of main.js (same code). main.js calls the setup function at the end of this
// file at the spot where this code used to run. Values that several modules change live in ./state.js.

import { CFG } from '../config.js';
import { createPatternDeciderState, decidePattern } from '../PatternDecider.js';
import { runAnalysisWorker as runAnalysisWorkerJob, startLyricsTranscription, setLyricsUiHook } from '../AnalysisJobs.js';
import { loadLyricsSettings } from '../LyricsText.js';
import { fingerprintAudio, getCachedAnalysis, putCachedAnalysis } from '../AnalysisCache.js';
import { showKey, applyShow, getShow } from '../ShowStore.js';
import { analyzeAudioData, makeFallbackSongMap, suggestDoubleTempo, applyAutoDoubleTempo } from '../MusicAnalysis.js';
import { appState } from './state.js';
import { features, getSyncTime, initAudioContext, setProgress } from './playback.js';
import { liveInputActive } from './transport.js';
import { switchMode } from './beamControls.js';
import { updateTimeline } from './timeline.js';

// ═══════════════════════════════════════════════════════════════════════
//  LIVE PATTERN DECISION SYSTEM
//  Evaluates real-time audio signals (bass / energy / buildUp / kick /
//  melody / drums) every frame and picks the BEST fitting pattern with:
//    • Priority rules (peak > buildUp > silence > spectral character)
//    • Hysteresis: a new pattern must be "wanted" for N consecutive frames
//      before switching, preventing jittery micro-switches.
//    • Cooldown: after switching, cannot switch again for minHoldFrames.
//    • Section baseline: falls back to the offline-analyzed section.pattern
//      when no strong live signal overrides it.
// ═══════════════════════════════════════════════════════════════════════
export let _lpd; // set in setupSongAnalysis()

export function livePatternDecider(bass, mid, high, energy, kick, buildUp, melody, drums, section, isPeakDrop, isSilent,
                            hasGrid = false, gridCross = null, dt = 1 / 60, vocal = 0) {
  return decidePattern(_lpd, {
    bass, mid, high, energy, kick, buildUp, melody, drums, section, isPeakDrop, isSilent,
    hasGrid, gridCross, dt, vocal, forced: appState.forcedPatternNow, playing: appState.playing, theme: CFG.theme,
    variety: CFG.laserVariety, realistic: CFG.laserRealistic !== false,
  });
}

// ── Full song analysis ────────────────────────────────────────
export async function analyzeSong(audioBuf, fileName) {
  try {
    const sr = audioBuf.sampleRate || 44100;
    const len = audioBuf.length;

    setProgress(15, 'Audio wird analysiert … 15 %');

    // Downmix to mono
    const numChannels = audioBuf.numberOfChannels || 1;
    const rawData = new Float32Array(len);
    if (numChannels === 1) {
        rawData.set(audioBuf.getChannelData(0));
    } else {
        const c0 = audioBuf.getChannelData(0);
        const c1 = audioBuf.getChannelData(1);
        for (let i = 0; i < len; i++) rawData[i] = (c0[i] + c1[i]) * 0.5;
    }

    // The heavy DSP runs in a worker so the UI keeps running; the
    // main-thread path is the fallback when workers are unavailable.
    // AI lyrics run on their own when switched on in "Laser-Schreiben"
    // (button "Songtext erkennen" for a single song: src/features/aiLyrics.js)
    const lyricsSettings = loadLyricsSettings(typeof localStorage !== 'undefined' ? localStorage : null);
    const lyricSamples = lyricsSettings.auto ? rawData.slice() : null;
    // Songs analysed before load straight from the IndexedDB cache
    const cacheKey = fingerprintAudio(rawData, sr, fileName || '');
    let result = await getCachedAnalysis(cacheKey);
    if (result) {
        result.songLyrics = result.songLyrics || [];
        console.log('[Audio Analysis] loaded from cache');
    } else {
        result = await runAnalysisWorker(rawData, sr);
    }
    if (!result) {
        await new Promise(r => setTimeout(r, 0));
        result = analyzeAudioData(rawData, sr, {
            onProgress: (pct, label) => setProgress(pct, `${label} … ${pct} %`),
        });
    }

    // Drum & bass found at half tempo (87 instead of 174): fix it right away.
    const _dbl = applyAutoDoubleTempo(result);
    if (_dbl.double) console.log(`[Audio Analysis] tempo doubled automatically → ${result.bpm} BPM (${_dbl.reason})`);

    // Optional non-blocking Whisper lyrics. The lyrics are attached to THIS
    // song's map, so switching songs meanwhile cannot mix them up.
    result.cacheKey = cacheKey;
    result.fileName = fileName || '';
    putCachedAnalysis(cacheKey, result).catch(() => {});
    // Cues and grid corrections live in their own store and survive cache
    // eviction and re-analysis.
    try {
        const show = await getShow(showKey(cacheKey));
        if (show) { applyShow(result, show); console.log(`[Show] ${(show.cues || []).length} cues restored`); }
    } catch (e) { /* no IndexedDB */ }
    if (lyricSamples && !(result.songLyrics && result.songLyrics.length)) {
        startLyricsTranscription(result, lyricSamples, sr, {
            onDone: () => putCachedAnalysis(cacheKey, result).catch(() => {}),
            language: lyricsSettings.language,
            model: lyricsSettings.model,
        });
    }

    setProgress(100, '✓ ' + fileName);
    const btnPP = document.getElementById('btn-play-pause');
    if (btnPP) btnPP.disabled = false;
    const btnR = document.getElementById('btn-render');
    if (btnR) btnR.disabled = false;

    document.getElementById('song-timeline').classList.remove('hidden');
    switchMode(appState.currentMode);
    appState.waveformValid = false;
    updateTimeline();

    result.tempoHint = (result.gridEdited || result.tempoAuto) ? null : suggestDoubleTempo(result);
    const drops = result.sections.filter(s => s.isDropStart).length;
    console.log(`[Audio Analysis] ${result.beats.length} beats @ ${result.bpm} BPM, ${result.sections.length} sections, ${drops} drops`);
    return result;

  } catch (err) {
    console.error("Analysis failed, returning safe fallback map:", err);
    const btnPP = document.getElementById('btn-play-pause');
    if (btnPP) btnPP.disabled = false;
    const btnR = document.getElementById('btn-render');
    if (btnR) btnR.disabled = false;
    appState.waveformValid = false;
    return makeFallbackSongMap(audioBuf && audioBuf.duration, 'drop');
  }
}

// Analysis and lyrics workers live in src/AnalysisJobs.js
function runAnalysisWorker(mono, sampleRate) {
  return runAnalysisWorkerJob(mono, sampleRate, (pct, msg) => setProgress(pct, `${msg} … ${pct} %`));
}

// ── Live lookup helpers ───────────────────────────────────────
export function getSongFrame() {
  if (!appState.songMap || liveInputActive) return null;
  const f = Math.min(Math.floor(getSyncTime() / appState.songMap.hopSec), appState.songMap.N - 1);
  if (f < 0) return null;
  return { 
      f, 
      bass: appState.songMap.bassMap[f], 
      vocals: appState.songMap.midMap[f], 
      drums: appState.songMap.highMap[f], 
      melody: appState.songMap.melodyMap ? appState.songMap.melodyMap[f] : appState.songMap.midMap[f],
      kick: appState.songMap.kickMap ? appState.songMap.kickMap[f] : appState.songMap.bassMap[f],
      vocal: appState.songMap.vocalMap ? appState.songMap.vocalMap[f] : 0,
      energy: appState.songMap.energyMap[f] 
  };
}

export function getCurrentSection() {
  if (!appState.songMap || liveInputActive) return null;
  const t = getSyncTime();
  return appState.songMap.sections.find(s => s.startTime <= t && s.endTime > t) || appState.songMap.sections[0];
}
let videoCanvas; // set in setupSongAnalysis()
export let videoCtx; // set in setupSongAnalysis()

// ── Revised loadAudio ─────────────────────────────────────────
export async function loadAudio(file) {
  try {
    initAudioContext();
    if (appState.playing && appState.source) { appState.source.stop(); appState.playing = false; }
    appState.playbackStartOffset = 0;

    if (!file) {
      throw new Error("No audio file provided.");
    }
    const ab = await file.arrayBuffer();
    if (!appState.audioCtx) throw new Error("AudioContext not initialized");
    // decodeAudioData() detaches `ab`, so keep a copy for multiplayer clients.
    appState.mpLastAudio = { buffer: ab.slice(0), name: file.name };
    if (window.mpSystem && window.mpSystem.isHost) {
        window.mpSystem.setAudioBuffer(appState.mpLastAudio.buffer, appState.mpLastAudio.name);
    }

    appState.audioBuffer = await new Promise((resolve, reject) => {
      try {
        const p = appState.audioCtx.decodeAudioData(ab, resolve, reject);
        if (p && typeof p.catch === 'function') {
          p.catch(reject);
        }
      } catch (err) {
        reject(err);
      }
    });

    // Store in the playlist queue item
    let playlistItem = appState.playlist.find(item => item.file === file || item.name === file.name);
    if (playlistItem) {
      playlistItem.audioBuffer = appState.audioBuffer;
    }

    // Instant placeholder map (120 BPM grid) until the analysis is done
    const tempSongMap = makeFallbackSongMap(appState.audioBuffer.duration);

    if (playlistItem) {
      playlistItem.songMap = tempSongMap;
    }
    appState.songMap = tempSongMap;
    appState.waveformValid = false;

    // Enable Play/Export buttons immediately
    const btnPP = document.getElementById('btn-play-pause');
    if (btnPP) btnPP.disabled = false;
    const btnR = document.getElementById('btn-render');
    if (btnR) btnR.disabled = false;
    document.getElementById('song-timeline').classList.remove('hidden');
    switchMode(appState.currentMode);
    updateTimeline();

    // Asynchronously trigger detailed analysis in the background
    analyzeSong(appState.audioBuffer, file.name).then(fullMap => {
      if (playlistItem) {
        playlistItem.songMap = fullMap;
      }
      // Hot-swap if this song is still the active one!
      if (appState.playlistIndex !== -1 && appState.playlist[appState.playlistIndex] === playlistItem) {
        appState.songMap = fullMap;
        appState.waveformValid = false;
        updateTimeline();
        console.log(`[Background Analysis] Hot-swapped map for ${playlistItem.name}`);
      }
      // features (setlist cues, show files) get the real map, not the placeholder
      if (playlistItem) features.call('songPrepared', playlistItem, fullMap);
    }).catch(err => {
      console.error("Background analysis failed:", err);
    });

  } catch (error) {
    console.error("Error loading audio:", error);
    alert('Die Audiodatei konnte nicht geladen werden. Probier eine MP3- oder WAV-Datei. Bis dahin läuft eine stumme Spur.');

    // Graceful fallback for audio buffer
    try {
        initAudioContext();
        if (!appState.audioCtx) throw new Error("No audioCtx available for fallback");

        let localAudioBuffer = null;
        try {
            localAudioBuffer = appState.audioCtx.createBuffer(1, appState.audioCtx.sampleRate * 10, appState.audioCtx.sampleRate);
        } catch (e) {
            const TempAudioContext = window.AudioContext || window.webkitAudioContext;
            if (TempAudioContext) {
                const tempCtx = new TempAudioContext();
                localAudioBuffer = tempCtx.createBuffer(1, tempCtx.sampleRate * 10, tempCtx.sampleRate);
                tempCtx.close().catch(() => {});
            } else {
                throw e;
            }
        }

        if (!localAudioBuffer) throw new Error("Could not create actual AudioBuffer instance");

        appState.audioBuffer = localAudioBuffer;
        appState.songMap = makeFallbackSongMap(10, 'drop');
        appState.waveformValid = false;
    } catch (fallbackError) {
        console.error("Fallback audio generation failed:", fallbackError);
        // Attempt one last time to create an AudioBuffer, otherwise use the plain object
        try {
            const TempAudioContext = window.AudioContext || window.webkitAudioContext;
            if (TempAudioContext) {
                const tempCtx = new TempAudioContext();
                appState.audioBuffer = tempCtx.createBuffer(1, tempCtx.sampleRate * 10, tempCtx.sampleRate);
                tempCtx.close().catch(() => {});
            } else {
                throw new Error("No AudioContext");
            }
        } catch (e2) {
             try {
                 const OfflineCtx = window.OfflineAudioContext || window.webkitOfflineAudioContext;
                 if (OfflineCtx) {
                     const tempCtx = new OfflineCtx(1, 44100 * 10, 44100);
                     appState.audioBuffer = tempCtx.createBuffer(1, 44100 * 10, 44100);
                 } else {
                     throw new Error("No OfflineAudioContext");
                 }
             } catch (e3) {
                 appState.audioBuffer = { duration: 10, sampleRate: 44100, length: 441000, numberOfChannels: 1, getChannelData: () => new Float32Array(441000) };
             }
        }

        appState.songMap = makeFallbackSongMap(10, 'drop');
        appState.waveformValid = false;
    }
  }
}

export function toggleFullscreen() {
  if (!document.fullscreenElement) {
    document.documentElement.requestFullscreen().catch(err => {
      console.warn(`Error attempting to enable fullscreen: ${err.message}`);
    });
  } else {
    if (document.exitFullscreen) {
      document.exitFullscreen();
    }
  }
}

export function setupSongAnalysis() {
    _lpd = createPatternDeciderState();
    setLyricsUiHook((map, lyrics) => {
      if (appState.songMap !== map) return;
      const ta = document.getElementById('param-lyrics-json');
      if (ta) ta.value = JSON.stringify(lyrics, null, 2);
    });
    videoCanvas = document.createElement('canvas');
    videoCanvas.width = 16;
     videoCanvas.height = 16;
    videoCtx = videoCanvas.getContext('2d', { willReadFrequently: true });
}
