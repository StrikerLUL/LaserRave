// Render loop: animate() / animateFrame() and the first per-frame steps.
// Split out of main.js (same code; nothing runs at load, main.js only calls the functions).
// Values that several modules change live in ./state.js.

import { CFG } from '../config.js';
import * as THREE from 'three';
import { makeLightCue } from '../FloorLightShow.js';
import { shotOverdue } from '../CameraDirector.js';
import { lyricAt } from '../LyricsText.js';
import { chordAt } from '../Harmony.js';
import { makeLissajous } from '../MusicAnalysis.js';
import {
    countBeatsInRange, getBeatInfo, computeBandBins, avgBins, pickMotionRate, rephase,
    preDropBlackout
} from '../BeatSync.js';
import { cueStateAt, cuesCrossed } from '../Cues.js';
import { appState } from './state.js';
import { sectionLaserHues, setSectionHueTargets, targetSectionHues } from '../main.js';
import {
    camera, controls, cutTvCamera, midiManager, photoModeManager, renderer, scene, tvShotClock
} from './scene.js';
import { applyShadowFlags, ledScreenMat, stageBuildQueue, stageGroup } from './stageEnvironment.js';
import {
    _stageWorldPos, crowdObjects, laserObjects, resetBeamPool, updateShaderSectionHues
} from './lasers.js';
import { compileScannerPoints } from './laserWriter.js';
import { triggerFogJet } from './atmosphere.js';
import { allowAutoPyro } from './pyro.js';
import {
    crossfadeToNext, currentTransitionPlan, features, getBeatPhase, getPlaybackTime,
    getSyncTime, hueToHex, preparePlaylistItem, showNow
} from './playback.js';
import { getCurrentSection, getSongFrame, livePatternDecider, videoCtx } from './songAnalysis.js';
import { liveInputActive } from './transport.js';
import {
    autoSyncLyrics, drawViz, userLaserWriterText, vizCanvas, vizCtx
} from './uiBindings.js';
import {
    beatCrossing, beatState, getDropTimes, liveHatDetector, liveKickDetector, liveTempo,
    motion, quantizeMotionRate, rtBands, showOverride
} from './timeline.js';
import {
    FIXED_STEP, MAX_STEP, fLerp, laserDyn, updateInstancedMovingHeads
} from './laserAnimation.js';
import {
    renderFrameOutput, updateCameraMotion, updateLightsFxAndOutputs, updateLiveCrowd,
    updateParticlesAndScene, updateStudioMappingAndHaze
} from './frameUpdates.js';
import { builderCamera, stageBuilder } from './controllers.js';

// ── Frame error containment ──────────────────────────────────────────────────
// setAnimationLoop does not catch exceptions: a single throw anywhere in the
// frame stops the loop for good and leaves the canvas black with no explanation.
// That has already happened once during development, so the frame body is now
// wrapped. Errors are reported, the loop survives, and the scene still renders
// through a minimal path so the user sees the show instead of a black rectangle.
let frameErrorCount = 0;
let frameErrorShown = false;

function reportFrameError(e) {
    frameErrorCount++;
    if (frameErrorCount <= 3) {
        console.error(`Render loop error (frame ${appState.frameCount}):`, e);
    } else if (frameErrorCount === 4) {
        console.error('Further render loop errors suppressed.');
    }
    if (!frameErrorShown && typeof document !== 'undefined') {
        frameErrorShown = true;
        const bar = document.createElement('div');
        bar.id = 'render-error-bar';
        bar.style.cssText = 'position:fixed;left:0;right:0;bottom:0;z-index:99999;' +
            'background:#7a1020;color:#fff;font:12px/1.5 system-ui,sans-serif;padding:8px 12px;';
        bar.textContent = 'Darstellungsfehler: ' + (e && e.message ? e.message : String(e)) +
            ' – die Ansicht läuft vereinfacht weiter. Details in der Browser-Konsole (F12).';
        document.body.appendChild(bar);
    }
}

export function animate() {
    try {
        animateFrame();
    } catch (e) {
        reportFrameError(e);
        // Keep something on screen even if the full frame path is broken.
        try {
            const cam = stageBuilder.active ? builderCamera : camera;
            renderer.render(scene, cam);
        } catch (_) { /* renderer itself is gone; nothing more we can do */ }
    }
}

function animateFrame() {
  // Using setAnimationLoop below instead of requestAnimationFrame
  if (photoModeManager.isActive) {
      appState.lastFrameTs = 0; // resume cleanly instead of jumping by the whole pause
      return;
  }

  // ── Real frame delta ────────────────────────────────────────
  // Offline (video export) rendering advances by a deterministic fixed step so
  // the exported file is identical regardless of how fast the encoder runs.
  advanceFrameClock();

  // Lazy Loading Stage Builder Staggered Execution
  runStageBuildQueueAndLod();

  controls.update();
  if (!appState.isOfflineRendering) features.call('frame', performance.now());
  features.call('showFrame', { dt: appState.frameDelta, offline: appState.isOfflineRendering });

  // Basic t increment always moving for UI/Background noise
  appState.t += 0.6 * appState.frameDelta;

  // Real-time spectrum: only when real audio is flowing through the analyser
  // (a song in the Live tab or the live input). The Studio tab and the 4K
  // export run on the song analysis instead.
  const hasRt = !!(appState.analyser && appState.playing && !appState.isOfflineRendering && (appState.currentMode === 'live' || liveInputActive));
  if (hasRt) {
    appState.analyser.getByteFrequencyData(appState.dataArray); drawViz();
  } else if (appState.currentMode === 'live') {
    vizCtx.clearRect(0, 0, vizCanvas.width, vizCanvas.height);
  }

  // ── Real-time FFT bands ─────────────────────────────────────
  // Bin ranges follow the real sample rate (44.1 vs 48 kHz) and every band
  // gets its own attack/release envelope and auto gain.
  let rtSubBass = 0, rtBass = 0, rtKick = 0, rtSnare = 0, rtMid = 0, rtHigh = 0, rtEnergy = 0, rtRawEnergy = 0;
  if (hasRt) {
      const binKey = (appState.audioCtx.sampleRate || 44100) + ':' + (appState.analyser.fftSize || 2048);
      if (binKey !== appState.rtBandBinsKey) {
          appState.rtBandBinsKey = binKey;
          appState.rtBandBins = computeBandBins(appState.audioCtx.sampleRate || 44100, appState.analyser.fftSize || 2048);
      }
      const B = appState.rtBandBins, dt = appState.frameDelta;
      const rawBass = avgBins(appState.dataArray, B.bass[0], B.bass[1]);
      const rawMid  = avgBins(appState.dataArray, B.mid[0], B.mid[1]);
      const rawHigh = avgBins(appState.dataArray, B.high[0], B.high[1]);
      rtRawEnergy = rawBass * 0.5 + rawMid * 0.3 + rawHigh * 0.2;
      rtSubBass = rtBands.subBass.process(avgBins(appState.dataArray, B.subBass[0], B.subBass[1]), dt);
      rtBass    = rtBands.bass.process(rawBass, dt);
      rtKick    = rtBands.kick.process(avgBins(appState.dataArray, B.kick[0], B.kick[1]), dt);
      rtSnare   = rtBands.snare.process(avgBins(appState.dataArray, B.snare[0], B.snare[1]), dt);
      rtMid     = rtBands.mid.process(rawMid, dt);
      rtHigh    = rtBands.high.process(rawHigh, dt);
      rtEnergy  = rtBass * 0.5 + rtMid * 0.3 + rtHigh * 0.2;
  }

  // ── Song-map frame lookup (Stems) ────────────────────────────
  const syncT   = appState.playing ? getSyncTime() : 0;
  const frame   = appState.playing ? getSongFrame()      : null;
  const section = appState.playing ? getCurrentSection() : null;
  const hasGrid = !!(appState.playing && !liveInputActive && appState.songMap && appState.songMap.beats && appState.songMap.beats.length > 1);
  const gridCross = hasGrid ? beatCrossing.update(appState.songMap.beats, syncT)
                            : { beat: false, downbeat: false, phraseStart: false, strength: 0, index: -1 };
  if (!hasGrid) beatCrossing.reset();

  // ── Cue list (per song, programmed in the Studio tab) ───────────
  if (hasGrid && appState.songMap.cues && appState.songMap.cues.length) {
    const beatSec = 60 / (appState.songMap.bpm || 120);
    appState.cueState = cueStateAt(appState.songMap.cues, syncT, beatSec);
    for (const c of cuesCrossed(appState.songMap.cues, appState.lastCueT, syncT)) {
      if (c.action === 'drop') { appState.manualDropUntil = showNow() + beatSec * 8000; beatState.flashDecay = 1.0; }
      else features.call('cueFired', c); // effect cues (src/features/cueEffects.js, fireworks.js)
    }
    appState.lastCueT = syncT;
  } else {
    appState.cueState = { pattern: null, hue: null, blackout: false, strobe: false };
    appState.lastCueT = syncT;
  }
  appState.forcedPatternNow = (showOverride.strobe || appState.cueState.strobe) ? 'strobe' : (showOverride.pattern || appState.cueState.pattern || null);
  const overrideHue = showOverride.hue !== null ? showOverride.hue : appState.cueState.hue;

  // Silence: from the real signal when we have one, else from the song map
  const isSilent = !appState.playing ? true
                 : hasRt ? (rtRawEnergy < 0.04)
                 : frame ? (frame.energy < 0.04)
                 : true;

  if (appState.playing && autoSyncLyrics && appState.songMap) {
      // Only songs with lyrics take over the projection text; without lyrics
      // the user's own text stays (it used to be wiped to blank on every song).
      const hasLyrics = Array.isArray(appState.songMap.songLyrics) && appState.songMap.songLyrics.length > 0;
      const currentLyricObj = hasLyrics ? lyricAt(appState.songMap.songLyrics, getSyncTime()) : null;
      const targetText = !hasLyrics ? userLaserWriterText
                       : currentLyricObj ? String(currentLyricObj.text || '').trim().toUpperCase() || ' ' : ' ';
      if (appState.laserWriterText !== targetText) {
          appState.laserWriterText = targetText;
          const el = document.getElementById('param-laserwriter-text');
          if (el) el.value = targetText;
          compileScannerPoints();
      }
  }

  if (appState.playing && section) {
      const secId = (section.id !== undefined) ? section.id : 0;
      if (secId !== appState.lastActiveSecIdForTrigger) {
          appState.lastActiveSecIdForTrigger = secId;
          
          // Fire once when a drop starts, not again for every part of the same drop
          const dropStart = section.isDropStart !== undefined ? section.isDropStart : section.type === 'drop';
          if (dropStart) {
              const secName = (section.id !== undefined) ? `section ${section.id}` : 'fallback section';
              console.log(`🔥 [Deep-AI Show Generator] DROP DETECTED at ${secName} — firing pyro, sparks and CO2 jets`);
              triggerFogJet(-28, 0.2, -22, 1.5, 0.4, 0.4);
              triggerFogJet(28, 0.2, -22, -1.5, 0.4, 0.4);
              triggerFogJet(-12, 0.2, -25, 0.5, 0.6, 0.4);
              triggerFogJet(12, 0.2, -25, -0.5, 0.6, 0.4);
              
              allowAutoPyro(); // stays off when the user switched it off

              beatState.flashDecay = 1.0;
              beatState.strobeOn = true;
          }
      }
  }

  // With a live signal the song map and the real-time bands are blended;
  // without one (Studio tab, 4K export) the song map is used on its own.
  const bass   = frame ? (hasRt ? frame.bass   * 0.45 + rtBass   * 0.55 : frame.bass)   : rtBass;
  const vocals = frame ? (hasRt ? frame.vocals * 0.9  + rtMid    * 0.1  : frame.vocals) : rtMid;
  const drums  = frame ? (hasRt ? frame.drums  * 0.6  + rtHigh   * 0.4  : frame.drums)  : rtHigh;
  const melody = frame ? (hasRt ? frame.melody * 0.8  + rtMid    * 0.2  : frame.melody) : rtMid;
  const kick   = hasRt ? rtKick : (frame ? frame.kick : 0);
  const energy = frame ? (hasRt ? frame.energy * 0.4  + rtEnergy * 0.6  : frame.energy) : rtEnergy;
  const subBass = hasRt ? rtSubBass : (frame ? frame.kick : 0);
  const vocal   = frame ? frame.vocal : 0;
  const sigEnergy = hasRt ? rtEnergy : energy;
  
  // Aliases to prevent crash in legacy pattern logic
  const mid = vocals;
  const high = drums;
  
  // Shared audio values for the pyro update
  updatePyroFromMusic({ frame, section, bass, kick, energy, subBass, sigEnergy, mid, high });

  // ── Build-up strength ─────────────────────────────────────────
  const buildUp = (frame && appState.songMap && appState.songMap.buildUpMap)
    ? appState.songMap.buildUpMap[frame.f] : 0;
    
  // ── Absolute Drop Peak (Maximum Chaos Level) ───────────
  // A MIDI "drop" pad forces peak mode for a few seconds (see midiCallbacks.dropTrigger).
  // The first two bars of every detected drop always count as peak.
  const dropBeatSec = appState.songMap && appState.songMap.bpm ? 60 / appState.songMap.bpm : 0.5;
  const inDropHit = !!(section && section.isDropStart && syncT - section.startTime < dropBeatSec * 8);
  // Peak mode: the first bars of a drop, or a really loud moment inside a drop.
  // It used to fire on every kick (subBass is the kick level of the song map,
  // > 0.8 on each hit), so normal parts kept jumping to the drop looks.
  const loudInDrop = energy > 0.85 && (!section || section.type === 'drop' || hasRt);
  const isPeakDrop = (appState.playing && appState.peakModeEnabled && (inDropHit || loudInDrop || (hasRt && subBass > 0.8 && energy > 0.7)) && buildUp < 0.2)
                  || (appState.playing && showNow() < appState.manualDropUntil);

  // ── Pre-drop blackout: lasers fade out over the last beat before a drop ──
  appState.preDropBlackoutAmt = (hasGrid && CFG.preDropBlackout && appState.peakModeEnabled)
      ? preDropBlackout(getDropTimes(), syncT, dropBeatSec) : 0;
  if (showOverride.blackout || appState.cueState.blackout || features.first('forceBlackout')) appState.preDropBlackoutAmt = 1;

  // ── Section-driven parameters ─────────────────────────────────
  // secPat is now determined by the LIVE intelligent pattern decider,
  // not just frozen at analysis time. Section baseline still feeds in.
  const secPat    = livePatternDecider(bass, mid, high, energy, kick, buildUp, melody, drums, section, isPeakDrop, isSilent,
                                       hasGrid, gridCross, appState.frameDelta, vocal);
  appState.livePatternNow = secPat;
  const liss      = section ? section.liss       : makeLissajous(0);
  const secSpeed  = section ? section.speedScale : 1.0;
  const secSpread = section ? section.spreadMod  : 1.0;

  // ── Beat-locked motion phase ──────────────────────────────────
  // Movement runs at a musical rate (¼ … 4 cycles per beat). Energy, drops
  // and build-ups choose the rate, but it only changes on a downbeat, and the
  // phase is carried over so nothing jumps. Before, the phase was multiplied
  // by energy/bass/kick every frame, which pushed the motion off the beat.
  const rawBeatPhase = getBeatPhase();
  const bpmBeatPhase = rawBeatPhase; // plain grid phase (crowd bounce etc.)
  const phaseDelta = rawBeatPhase - appState.lastRawBeatPhase;
  appState.lastRawBeatPhase = rawBeatPhase;
  const wantedRate = quantizeMotionRate(pickMotionRate(energy, isPeakDrop, buildUp) * CFG.speed * secSpeed);
  const rateChangePoint = hasGrid ? gridCross.downbeat : beatState.isDownbeat;
  if (phaseDelta < 0 || phaseDelta > 4 || !appState.playing) {
      // Seek / loop / stop: re-anchor without a visual jump
      motion.rate = wantedRate;
      motion.offset = appState.dynamicBeatPhase - rawBeatPhase * motion.rate;
  } else if (wantedRate !== motion.rate && (rateChangePoint || (isPeakDrop && gridCross.beat))) {
      motion.offset = rephase(rawBeatPhase, motion.rate, motion.offset, wantedRate);
      motion.rate = wantedRate;
  }
  appState.dynamicBeatPhase = rawBeatPhase * motion.rate + motion.offset;

  // Blend: Dynamic BPM phase when playing a song, free-running otherwise
  const tAnim = (appState.playing && appState.songMap) ? appState.dynamicBeatPhase * (Math.PI * 2 / 8) : appState.t;

  // ── Section change → update target colors + variation ─────────
  updateSectionColorState({ syncT, section, hasGrid, gridCross, overrideHue, isSilent, energy });

    // ── Video Color Extraction ───────────────────────────────
  let hasVideoColor = extractVideoColor({ tAnim });

    // ── LED Screen Color Update ──────────────────────────
  updateLedScreenAndHues({ section, isSilent, bass, energy, mid, high, buildUp, tAnim, hasVideoColor });

    // ── Beats ─────────────────────────────────────────────────────
    // With an analysed song the beats come straight from the grid (known in
    // advance, latency-corrected). Live input uses the onset detector.
    // All timers here are in seconds, so 60/120/144 Hz behave the same.
  updateBeatReactions({ hasRt, rtKick, rtHigh, hasGrid, gridCross, bass, drums, kick, energy, vocal, buildUp, isPeakDrop, secPat, rawBeatPhase });
    // Blitz-Schutz (src/features/flashGuard.js): at most 3 flashes per second
    appState.flashGuard = features.first('flashGuard');
    if (appState.flashGuard) beatState.strobeOn = appState.flashGuard.filter(beatState.strobeOn, showNow() / 1000);

    // ── Playlist: beat-matched crossfade into the next song ──────
    const _plan = currentTransitionPlan();
    if (appState.playing && !liveInputActive && !appState.isOfflineRendering && _plan.mode === 'crossfade' && appState.playlist.length > 1 && appState.audioBuffer && !appState.crossfadeBusy) {
      const left = appState.audioBuffer.duration - getPlaybackTime();
      const fade = _plan.fadeSec || CFG.crossfadeSec || 6;
      if (left < 30 && !appState.crossfadePreloading) {
        // decode + analyse the next song early so the crossfade starts on time
        const nxt = appState.playlist[(appState.playlistIndex + 1) % appState.playlist.length];
        if (nxt && (!nxt.audioBuffer || !nxt.songMap || nxt.songMap.isPlaceholder)) {
          appState.crossfadePreloading = true;
          preparePlaylistItem(nxt).catch(console.warn).finally(() => { appState.crossfadePreloading = false; });
        }
      }
      if (left < fade + 2.5 && left > 0.5) crossfadeToNext();
    }

    // ── Free-running t (used as fallback + opacity) ───────────────
    // Basic increment already done at top, but we add music-reactive boost here if playing
    if (appState.playing) {
        appState.t += 0.6 * appState.frameDelta * CFG.speed * secSpeed * (1.0 + bass * 2.0) * beatState.speedMult;
    }

    // ── Kamera-Bewegung (Camera-Shake) ────────────────────────────
  updateCameraMotion({ section, kick, energy, buildUp, isPeakDrop });

    // ── Moving Heads Update ──────────────────────────────────────
    if (appState.movingHeadsEnabled || appState.currentMode === 'studio') {
        updateInstancedMovingHeads(appState.t, tAnim, energy, vocals, drums, kick, isPeakDrop, isSilent, buildUp, section);
    }

    // ── Live Crowd Update (Boiler Room Silhouettes) ───────────────
  updateLiveCrowd({ energy, buildUp, bpmBeatPhase });
    // ── Light cue: one state for every non-laser light ───────────
    // Same song part, beat grid, drum hits, blackout and colour as the lasers,
    // so floor lights, LED bars, blinders and moving heads play together.
    const _bi = (hasGrid && appState.songMap && appState.songMap.beats && appState.songMap.beats.length > 1 && appState.playing && !liveInputActive)
        ? getBeatInfo(appState.songMap.beats, syncT) : null;
    const _beatNow = getBeatPhase();
    appState.lightCue = makeLightCue({
        playing: appState.playing, isSilent, sectionType: section ? section.type : '', energy, buildUp, isPeakDrop,
        beat: _beatNow, bar: _bi && _bi.index >= 0 ? _bi.bar + _bi.barPhase : _beatNow / 4,
        kick: laserDyn.kick || 0, snare: laserDyn.snare || 0,
        blackout: appState.preDropBlackoutAmt,
        strobe: appState.playing && secPat === 'strobe', strobeOn: beatState.strobeOn,
        hue: overrideHue, time: appState.t,
    });

    features.call('lightFrame', appState.lightCue, { dt: appState.frameDelta, isPeakDrop, section, playing: appState.playing, offline: appState.isOfflineRendering });

    // ── Floor lights (uplights + pixel tubes) ─────────────────────
  updateLightsFxAndOutputs({ isSilent, bass, kick, energy, buildUp, isPeakDrop, secPat, hasVideoColor });

    // ──────────────────────────────────────────────────────────────
    //  MODE A: Procedural (Instanced)
    // ──────────────────────────────────────────────────────────────
  updateStudioMappingAndHaze({ section, isSilent, bass, melody, kick, energy, mid, high, buildUp, isPeakDrop, tAnim });

    // ── Physics & Collision Spot Updates ─────────────────
  updateParticlesAndScene({ bass, kick, energy, mid, high, isPeakDrop });

  renderFrameOutput();
}

// Frame clock: real/fixed frame delta, FPS, beam pool and renderer counters (part of animateFrame).
function advanceFrameClock() {
  if (appState.isOfflineRendering) {
      appState.frameDelta = FIXED_STEP;
      appState.lastFrameTs = 0;
      appState.exportClockMs += FIXED_STEP * 1000;
  } else {
      const nowTs = performance.now();
      if (appState.lastFrameTs === 0) {
          appState.frameDelta = FIXED_STEP;
          appState.realFrameDelta = 0;
      } else {
          appState.realFrameDelta = (nowTs - appState.lastFrameTs) / 1000;
          appState.frameDelta = Math.min(appState.realFrameDelta, MAX_STEP);
      }
      appState.lastFrameTs = nowTs;
  }
  appState.deltaScale = appState.frameDelta / FIXED_STEP;
  // FPS from the real (unclamped) frame time; frameDelta is capped at 1/15 s
  // for the animation, so it cannot show how slow a weak machine really is.
  // Gaps over 1 s (tab in the background) are ignored. Time-based smoothing
  // (~0.5 s) reacts the same at 10 and at 144 fps.
  if (appState.realFrameDelta > 0 && appState.realFrameDelta < 1) {
      const a = 1 - Math.exp(-appState.realFrameDelta / 0.5);
      appState.smoothedFPS += (1 / Math.max(appState.realFrameDelta, 1e-4) - appState.smoothedFPS) * a;
  }

  appState.frameCount++;
  resetBeamPool();

  // renderer.info resets itself at the start of every render() call. The composer
  // issues several per frame, so the automatic counter only ever reports the last
  // fullscreen pass. Reset once per frame instead and the numbers become the real
  // per-frame totals (including the shadow-map passes).
  if (renderer.info && renderer.info.autoReset) renderer.info.autoReset = false;
  if (renderer.info && renderer.info.reset) renderer.info.reset();
}

// Staggered stage building, shadow flags and distance LOD (part of animateFrame).
function runStageBuildQueueAndLod() {
  if (stageBuildQueue.length > 0) {
      const itemsToBuild = Math.min(3, stageBuildQueue.length);
      for (let i = 0; i < itemsToBuild; i++) {
          const action = stageBuildQueue.shift();
          if (action) action();
      }
      appState.shadowFlagsDirty = true; appState.occludersDirty = true;
  } else if (appState.shadowFlagsDirty) {
      // The stage is built in chunks across several frames, so the cast/receive
      // flags are applied once the queue has actually drained.
      appState.shadowFlagsDirty = false;
      // This walks scene objects built by several different code paths. A throw
      // here would happen inside the render loop and blank the screen, so it is
      // contained — shadow flags are cosmetic, the show must keep running.
      try {
          applyShadowFlags();
      } catch (e) {
          console.warn('applyShadowFlags failed; continuing without updated shadow flags:', e);
      }
  }

  // Distance-Based Level of Detail (LOD) check every 15 frames
  if (appState.frameCount % 15 === 0) {
      if (appState.liveCrowdEnabled && crowdObjects.length > 0) {
          crowdObjects.forEach(c => {
              const dist = c.mesh.position.distanceTo(camera.position);
              if (dist > 75) {
                  c.mesh.visible = false;
                  c.lod = 2;
              } else if (dist > 45) {
                  c.mesh.visible = true;
                  c.lod = 1;
              } else {
                  c.mesh.visible = true;
                  c.lod = 0;
              }
          });
      }
      if (stageGroup) {
          stageGroup.children.forEach(child => {
              child.getWorldPosition(_stageWorldPos);
              const dist = _stageWorldPos.distanceTo(camera.position);
              child.visible = dist <= 110;
          });
      }
  }
}

// Pyro triggers from the music (part of animateFrame).
function updatePyroFromMusic({ frame, section, bass, kick, energy, subBass, sigEnergy, mid, high }) {
  let _pyroBass = bass, _pyroMid = mid, _pyroHigh = high, _pyroKick = kick, _pyroEnergy = energy;
  let _pyroIsPeak = (appState.playing && appState.peakModeEnabled && (energy > 0.82 || subBass > 0.75) && ((frame && frame.energy > 0.75) || sigEnergy > 0.75 || subBass > 0.75))
             || (appState.playing && section && section.type === 'drop' && energy > 0.5);

  // ── Pyrotechnik update ──
  // Runs AFTER the audio values for this frame are known. It used to sit at the
  // top of the frame, before _pyroKick/_pyroIsPeak were filled in, so the worker
  // always got kick = 0 and isPeak = false and the flames never fired.
  if (appState.pyroFireTimer > 0) {
      appState.pyroFireTimer = Math.max(0, appState.pyroFireTimer - appState.frameDelta);
      _pyroIsPeak = true;
      _pyroKick = 1;
      _pyroBass = Math.max(_pyroBass, 0.9);
      _pyroEnergy = Math.max(_pyroEnergy, 0.9);
  }
  if (appState.pyroEnabled) {
      const dt = appState.frameDelta; // real elapsed time, one fixed step in the video export
      appState.pyroSystems.forEach(ps => {
          const isFlame = ps.type === 'flame';
          const isSpark = ps.type === 'spark';
          if ((isFlame && !appState.pyroFlameEnabled) || (isSpark && !appState.pyroSparkEnabled)) {
              ps.points.visible = false;
              return;
          }
          // Stay visible while the worker computes the next step (the buffers
          // still hold the last frame). Hiding here made the flames flicker.
          ps.points.visible = true;
          if (ps.isUpdating) return;
          ps.update(
              dt, appState.t,
              _pyroEnergy, _pyroBass, _pyroMid, _pyroHigh, _pyroKick,
              CFG.windX || 0, CFG.windY || 0, CFG.pyroIntensity || 1.0,
              _pyroIsPeak
          );
      });
  } else {
      appState.pyroSystems.forEach(ps => { ps.points.visible = false; });
  }
}

// Section / cue / chord / phrase colour changes and section beat counters (part of animateFrame).
function updateSectionColorState({ syncT, section, hasGrid, gridCross, overrideHue, isSilent, energy }) {
    if (section && section.id !== appState.lastSectionId) {
      appState.lastSectionId  = section.id;
      appState.beatsInSection = 0;
      appState.variationPhase = 0;
      
      // TV Mode Cut on Section Change
      if (appState.tvModeEnabled) cutTvCamera('section');
      
      appState.phraseHueShift = 0;
      setSectionHueTargets(section);
      // Section borders sit on bar lines now, so the new colours cut in hard
      // on the "1" instead of drifting over a few seconds.
      if (hasGrid) appState.snapHuesToTargets = true;
    }

    // ── Remote / cue colour: cut in at once ──
    if (section && overrideHue !== appState.lastOverrideHue) {
      appState.lastOverrideHue = overrideHue;
      setSectionHueTargets(section);
      appState.snapHuesToTargets = true;
    }

    // ── Chord changes nudge the colours (they glide, no hard cut) ──
    if (hasGrid && section && appState.songMap.chords && appState.songMap.chords.length) {
      const ch = chordAt(appState.songMap.chords, syncT);
      if (ch !== appState.currentChord) {
        appState.currentChord = ch;
        setSectionHueTargets(section);
      }
    }

    // ── Colour hits on the music ──────────────────────────────────
    // Every new 8-bar phrase in loud parts turns the palette by 45°, cut on
    // the downbeat.
    if (hasGrid && gridCross.phraseStart && section && !isSilent
        && (section.type === 'drop' || section.type === 'buildup' || energy > 0.6)) {
      appState.phraseHueShift = (appState.phraseHueShift + 45) % 360;
      setSectionHueTargets(section);
      appState.snapHuesToTargets = true;
    }

    // ── Update beatsInSection + variationPhase ────────────────────
    if (appState.playing && appState.songMap && section && !liveInputActive) {
      // binary search instead of filtering every beat of the song each frame
      const secBeatsNow = countBeatsInRange(appState.songMap.beats, section.startTime, syncT);
      if (secBeatsNow !== appState.beatsInSection) {
        appState.beatsInSection = secBeatsNow;
        appState.variationPhase = Math.floor(appState.beatsInSection / 16) % 4;
      }
    }
}

// Video colour extraction; returns whether the video drives the colours (part of animateFrame).
function extractVideoColor({ tAnim }) {
    let hasVideoColor = false;
    if (appState.playing && appState.videoObj && appState.videoObj.readyState >= 2) {
      if (tAnim - appState.lastVideoExtractT > 0.1) { // Max ~10 updates a sec to save perf
          appState.lastVideoExtractT = tAnim;
          videoCtx.drawImage(appState.videoObj, 0, 0, 16, 16);
          const px = videoCtx.getImageData(0, 0, 16, 16).data;
          
          let vibrantPx = [];
          for (let i = 0; i < px.length; i += 4) {
              const r = px[i]/255, g = px[i+1]/255, b = px[i+2]/255;
              const max = Math.max(r, g, b), min = Math.min(r, g, b);
              if (max < 0.1) continue; // skip too dark
              
              let h = 0, s = 0, l = (max + min) / 2;
              if (max !== min) {
                  const d = max - min;
                  s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
                  switch(max) {
                    case r: h = (g - b) / d + (g < b ? 6 : 0); break;
                    case g: h = (b - r) / d + 2; break;
                    case b: h = (r - g) / d + 4; break;
                  }
                  h /= 6;
              }
              if (s > 0.25 && l > 0.15) { // Only take vibrant, colorful pixels
                  vibrantPx.push({ h: h * 360, s, l, score: s * l });
              }
          }
          
          if (vibrantPx.length > 0) {
              // Sort by vibrancy score
              vibrantPx.sort((a,b) => b.score - a.score);
              let distinctHues = [];
              for (const v of vibrantPx) {
                  if (distinctHues.length >= 6) break;
                  let conflict = false;
                  // Ensure colors are visually distinct (at least 30 deg apart)
                  for (const dh of distinctHues) {
                      let dist = Math.abs(v.h - dh);
                      if (Math.min(dist, 360 - dist) < 30) { conflict = true; break; }
                  }
                  if (!conflict) distinctHues.push(v.h);
              }
              if (distinctHues.length === 0) distinctHues.push(vibrantPx[0].h);
              appState.extractedVideoHues = distinctHues;
              appState.videoBaseHue = distinctHues[0]; // keep fallback
          } else {
              appState.extractedVideoHues = [];
          }
      }
      hasVideoColor = appState.extractedVideoHues.length > 0;
    } else {
      hasVideoColor = false;
      appState.extractedVideoHues = [];
    }
  return hasVideoColor;
}

// LED screen colour and smooth hue lerp of every laser (part of animateFrame).
function updateLedScreenAndHues({ section, isSilent, bass, energy, mid, high, buildUp, tAnim, hasVideoColor }) {
    if (ledScreenMat) {
       let kickFlash = beatState.isBeat ? 0.4 : 0;
       let reactiveIntensity = Math.min(1.0, energy * 0.8 + buildUp * 0.5 + kickFlash);
       
       let mixedIntensity = THREE.MathUtils.lerp(1.0, reactiveIntensity, CFG.screenReactivity);
       let targetIntensity = isSilent 
           ? ((!appState.playing && isSilent) ? 0.25 : 0.0) 
           : (mixedIntensity * CFG.screenBrightness);
       
       // song title / drop countdown on the wall (src/features/ledWallInfo.js): keep it readable
       const ledHold = features.first('ledHold');
       if (ledHold) {
           ledScreenMat.color.setRGB(1.0, 1.0, 1.0);
       } else if (appState.videoObj || features.first('ledOwnColors')) {
           // video or the music visuals bring their own colours: no tint
           ledScreenMat.color.setRGB(1.0, 1.0, 1.0);
       } else {
           if (CFG.theme === 'dynamic') {
               let baseH = section ? section.baseHue : (appState.t * 50);
               let screenHex = hueToHex((baseH + appState.t * 60) % 360, 0.95, 0.5);
               ledScreenMat.color.setHex(screenHex);
           } else {
               const cols = CFG.themes[CFG.theme];
               if (cols && cols.length > 0) {
                   const colorIdx = Math.floor(tAnim * 1.5) % cols.length;
                   ledScreenMat.color.setHex(cols[colorIdx]);
               } else {
                   ledScreenMat.color.setRGB(bass, mid, high);
               }
           }
       }
       // 0.55: at full colour the big screen bloomed into a white wall behind
       // the stage and hid the lasers (the "Leinwand-Helligkeit" slider still scales it)
       if (ledHold) ledScreenMat.color.multiplyScalar(0.45 * Math.max(0.6, CFG.screenBrightness));
       else ledScreenMat.color.multiplyScalar(0.55 * targetIntensity * (1 - appState.preDropBlackoutAmt * 0.9));
    }

    // ── Smooth hue lerp toward targets (circular) ─────────────────
    const n = laserObjects.length;
    for (let i = 0; i < n; i++) {
      if (sectionLaserHues[i]  === undefined) sectionLaserHues[i]  = (i * 360 / n) % 360;
      
      // Override gracefully if video is loaded and themes are dynamic
      if (hasVideoColor && CFG.theme === 'dynamic') {
          targetSectionHues[i] = appState.extractedVideoHues[i % appState.extractedVideoHues.length];
      }
      
      if (targetSectionHues[i] === undefined) targetSectionHues[i] = sectionLaserHues[i];
      const dh = ((targetSectionHues[i] - sectionLaserHues[i] + 540) % 360) - 180;
      
      // If video is playing, lerp faster so colors adjust instantly with the visuals.
      // On a section/phrase change on the downbeat the colour cuts in at once.
      const lerxSpeed = (appState.snapHuesToTargets && !hasVideoColor) ? 1 : fLerp(hasVideoColor ? 0.08 : 0.014);
      sectionLaserHues[i] = (sectionLaserHues[i] + dh * lerxSpeed + 360) % 360;
    }
    appState.snapHuesToTargets = false;
    updateShaderSectionHues();
}

// Beat reactions while playing (part of animateFrame).
function updateBeatReactions({ hasRt, rtKick, rtHigh, hasGrid, gridCross, bass, drums, kick, energy, vocal, buildUp, isPeakDrop, secPat, rawBeatPhase }) {
    if (appState.playing) {
      let isBeat = false, isDownbeat = false, isPhraseStart = false, beatStrength = 0;
      if (hasGrid) {
        isBeat = gridCross.beat; isDownbeat = gridCross.downbeat; isPhraseStart = gridCross.phraseStart;
        beatStrength = gridCross.strength;
        // In breaks the grid keeps ticking, but without a kick there is no flash
        if (isBeat && Math.max(kick, bass) < 0.15) beatStrength *= 0.3;
      } else {
        const onsetBeat = liveKickDetector.process(hasRt ? rtKick : kick, appState.frameDelta);
        const nowMs = performance.now();
        const clk = features.first('externalClock', nowMs) || (midiManager && midiManager.clock);
        if (clk && clk.isActive(nowMs)) {
          // MIDI clock (DJ controller / DAW) or Ableton Link sets tempo and bar exactly
          const ph = clk.getPhase(nowMs);
          appState.liveBeatPhase = ph;
          const bi = Math.floor(ph);
          if (bi !== appState.lastClockBeat) {
            isBeat = appState.lastClockBeat !== -1;
            isDownbeat = isBeat && bi % 4 === 0;
            beatStrength = Math.min(1, 0.5 + kick);
            appState.lastClockBeat = bi;
          }
        } else {
        appState.lastClockBeat = -1;
        // Live beat grid: tempo, phase, bar "1" and drops from the last ~10 s
        const lt = liveTempo.update(hasRt ? rtKick : kick, hasRt ? rtHigh : drums, bass, energy, appState.frameDelta);
        if (lt.confident && lt.bpm) {
          isBeat = lt.beat;
          isDownbeat = lt.downbeat;
          appState.liveBeatPhase = lt.phase;
          if (isBeat) beatStrength = Math.min(1, 0.4 + kick);
          if (lt.drop && appState.peakModeEnabled) {
            // Kick back after a break: treat it like a drop for two bars
            appState.manualDropUntil = showNow() + (60000 / lt.bpm) * 8;
            beatState.flashDecay = 1.0;
            console.log('🔥 [Live Input] drop detected');
          }
        } else {
          // Not locked yet: fall back to single kick hits
          isBeat = onsetBeat;
          const liveBpm = liveKickDetector.estimateBpm() || 120;
          appState.liveBeatPhase += appState.frameDelta * liveBpm / 60;
          if (isBeat) {
            appState.liveBeatCounter++;
            isDownbeat = appState.liveBeatCounter % 4 === 0;
            beatStrength = Math.min(1, 0.5 + kick);
            appState.liveBeatPhase += (Math.round(appState.liveBeatPhase) - appState.liveBeatPhase) * 0.5;
          }
        }
        } // end: no MIDI clock
      }
      beatState.isBeat = isBeat;
      beatState.isDownbeat = isDownbeat;
      beatState.isPhraseStart = isPhraseStart;
      beatState.isTransient = liveHatDetector.process(hasRt ? rtHigh : drums, appState.frameDelta);

      if (isBeat) {
        const hit = Math.min(1, beatStrength * 0.6 + kick * 0.6);
        beatState.speedMult  = 1.0 + hit * 1.5;
        beatState.flashDecay = Math.max(beatState.flashDecay, isDownbeat ? 1.0 : 0.45 + hit * 0.55);
        // TV Mode cuts land on the "1"
        // (at most one cut per CAMERA_RULES.minShotSec; long shots get cut on the next "1")
        if (appState.tvModeEnabled && (isDownbeat || !hasGrid)) {
             if (shotOverdue(tvShotClock, appState.camTime)) cutTvCamera('beat');
             else if (energy > 0.6 && (isPhraseStart || Math.random() < 0.25)) cutTvCamera(isPeakDrop ? 'drop' : 'beat');
        }
      } else {
        beatState.speedMult = THREE.MathUtils.lerp(beatState.speedMult, 1.0, fLerp(0.07));
      }
      beatState.flashDecay = THREE.MathUtils.lerp(beatState.flashDecay, 0, fLerp(0.14));

      if (secPat !== 'strobe') {
        beatState.strobeOn = true;
      } else if (hasGrid) {
        // Strobe locked to the tempo: 1/8 notes, 1/16 when the energy is high
        // or a build-up is peaking, 1/32 right before the drop.
        let sub = buildUp > 0.85 ? 8 : (buildUp > 0.6 || energy > 0.7) ? 4 : 2;
        if (vocal > 0.65 && !isPeakDrop) sub = Math.max(1, sub / 2); // calmer while singing
        beatState.strobeOn = Math.floor(rawBeatPhase * sub) % 2 === 0;
      } else {
        // Strobe toggles every `sRate` 60fps-frames — accumulate in those units so
        // the flash frequency stays constant on 120/144 Hz displays.
        const sRate = Math.max(2, Math.round(8 - energy * 10 - buildUp * 3));
        const strobePrev = Math.floor(beatState.strobeTimer / sRate);
        beatState.strobeTimer += appState.deltaScale;
        const strobeNow = Math.floor(beatState.strobeTimer / sRate);
        beatState.strobeOn = (strobeNow === strobePrev) ? beatState.strobeOn : !beatState.strobeOn;
      }
    } else {
      beatState.speedMult = 1.0; beatState.flashDecay = 0; beatState.strobeOn = true;
      beatState.isBeat = false; beatState.isDownbeat = false; beatState.isPhraseStart = false;
    }
}
