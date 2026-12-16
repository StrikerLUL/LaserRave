// Visualizer and the UI / mode bindings (camera modes, laser writer controls, weather).
// Split out of main.js (same code). main.js calls the setup function at the end of this
// file at the spot where this code used to run. Values that several modules change live in ./state.js.

import { CFG } from '../config.js';
import * as THREE from 'three';
import { CROWD_AMBIENT } from '../Crowd.js';
import { markCut } from '../CameraDirector.js';
import { parseLyricsJson } from '../LyricsText.js';
import { putCachedAnalysis } from '../AnalysisCache.js';
import { appState } from './state.js';
import { updateGoboCanvas } from '../main.js';
import {
    activeKeys, afterimagePass, baseCamPos, baseCamTarget, camera, controls, dronePos,
    droneVel, filmPass, initRainParticleSystem, rainAudioSynth, rainEnabled, rebuildPostChain,
    refreshCameraZone, rgbShiftPass, setRainState, syncScreenFxStyles, tvShotClock
} from './scene.js';
import { ledScreenMat } from './stageEnvironment.js';
import { crowdObjects, initMovingHeads, movingHeadObjects } from './lasers.js';
import { initCrowd, initUpLights } from './crowdAndLaserWriter.js';
import { compileScannerPoints, initLaserWriter, parseSVGToPaths } from './laserWriter.js';
import { triggerConfettiBurst, triggerFogJet } from './atmosphere.js';
import {
    clearPlaylist, handleBpmTap, playNextSong, playPlaylistItem, playPrevSong,
    updatePlaylistUI
} from './playback.js';
import { toggleFullscreen } from './songAnalysis.js';
import { togglePlay } from './transport.js';

// ─────────────────────────────────────────────
//  VISUALIZER
// ─────────────────────────────────────────────
export let vizCanvas; // set in setupUiBindings()
export let vizCtx; // set in setupUiBindings()
export function drawViz() {
  const W = vizCanvas.width, H = vizCanvas.height;
  vizCtx.clearRect(0, 0, W, H);
  if (!appState.analyser) return;

  const numBars = 64;
  const binsPerBar = Math.floor(appState.analyser.frequencyBinCount / numBars); // e.g. 1024 / 64 = 16
  const padding = 1.5;
  const bw = (W - (numBars - 1) * padding) / numBars;

  for (let i = 0; i < numBars; i++) {
    let sum = 0;
    const startBin = i * binsPerBar;
    for (let j = 0; j < binsPerBar; j++) {
      sum += appState.dataArray[startBin + j];
    }
    const avg = sum / binsPerBar;
    const bh = (avg / 255) * H;

    // Linear gradient for each bar shifting from violet (top) to cyan (bottom)
    const gradient = vizCtx.createLinearGradient(0, H - bh, 0, H);
    gradient.addColorStop(0, `hsl(260, 100%, 65%)`);
    gradient.addColorStop(1, `hsl(200, 100%, 50%)`);

    vizCtx.fillStyle = gradient;
    
    const x = i * (bw + padding);
    const y = H - bh;
    
    vizCtx.beginPath();
    vizCtx.roundRect(x, y, bw, Math.max(2, bh), 3);
    vizCtx.fill();
  }
}
let btnClearPlaylist; // set in setupUiBindings()
let btnPrevSong; // set in setupUiBindings()
let btnNextSong; // set in setupUiBindings()
let elCrowdPOV; // set in setupUiBindings()

// Drone Mouse Look dragging listeners
let isDraggingDrone = false;
const prevMousePos = { x: 0, y: 0 };

export let autoSyncLyrics = true;
// what the user typed; lyrics only borrow the projection text and give it back
export let userLaserWriterText; // set in setupUiBindings()
function restoreUserLaserText() {
    if (appState.laserWriterText === userLaserWriterText) return;
    appState.laserWriterText = userLaserWriterText;
    const el = document.getElementById('param-laserwriter-text');
    if (el) el.value = userLaserWriterText;
    compileScannerPoints();
}
let elGoboTheme; // set in setupUiBindings()
let elAutoConfetti; // set in setupUiBindings()
let elFireConfetti; // set in setupUiBindings()
let elFireFog; // set in setupUiBindings()
let elUlIntensity; // set in setupUiBindings()
let paramPeak; // set in setupUiBindings()
let paramTiktok; // set in setupUiBindings()
let paramWeatherRain; // set in setupUiBindings()
let paramRainIntensity; // set in setupUiBindings()
let btnTapBpm; // set in setupUiBindings()

export function setupUiBindings() {
    vizCanvas = document.getElementById('audio-visualizer');
    vizCtx = vizCanvas.getContext('2d');
    // ─────────────────────────────────────────────
    //  UI & MODES BINDINGS
    // ─────────────────────────────────────────────
    document.getElementById('audio-upload').addEventListener('change', async e => {
      const files = Array.from(e.target.files);
      if (!files || files.length === 0) return;
      
      const wasEmpty = appState.playlist.length === 0;
      
      files.forEach(f => {
        if (!appState.playlist.some(item => item.name === f.name)) {
          appState.playlist.push({
            file: f,
            name: f.name,
            audioBuffer: null,
            songMap: null
          });
        }
      });
      
      updatePlaylistUI();
      
      if (wasEmpty && appState.playlist.length > 0) {
        await playPlaylistItem(0);
      }
    });
    btnClearPlaylist = document.getElementById('btn-clear-playlist');
    if (btnClearPlaylist) btnClearPlaylist.addEventListener('click', clearPlaylist);
    btnPrevSong = document.getElementById('btn-prev-song');
    if (btnPrevSong) btnPrevSong.addEventListener('click', playPrevSong);
    btnNextSong = document.getElementById('btn-next-song');
    if (btnNextSong) btnNextSong.addEventListener('click', playNextSong);
    document.getElementById('video-upload').addEventListener('change', e => {
      const f = e.target.files[0];
      if (!f) return;
      if (appState.videoObj) {
        appState.videoObj.pause();
        URL.revokeObjectURL(appState.videoObj.src);
      }
      appState.videoObj = document.createElement('video');
      appState.videoObj.src = URL.createObjectURL(f);
      appState.videoObj.crossOrigin = 'anonymous';
      appState.videoObj.loop = true;
      appState.videoObj.muted = true;
      appState.videoObj.playsInline = true;
      if (appState.playing) appState.videoObj.play().catch(console.error);
      
      if (appState.videoTexture) appState.videoTexture.dispose();
      try {
        appState.videoTexture = new THREE.VideoTexture(appState.videoObj);
        appState.videoTexture.minFilter = THREE.LinearFilter;
        appState.videoTexture.magFilter = THREE.LinearFilter;

        appState.customVideoElement = appState.videoObj;
        if (ledScreenMat) {
            ledScreenMat.map = appState.videoTexture;
            ledScreenMat.needsUpdate = true;
            ledScreenMat.color.setHex(0xffffff);
        }
      } catch (err) {
        console.error("Failed to create VideoTexture:", err);
      }
    });
    document.getElementById('param-autocam').addEventListener('change', e => {
      appState.autoCamEnabled = e.target.checked;
      if (appState.autoCamEnabled) {
          appState.droneEnabled = false;
          appState.crowdPOVEnabled = false;
          const elDrone = document.getElementById('param-dronecam');
          if (elDrone) elDrone.checked = false;
          const elPOV = document.getElementById('param-crowdpov');
          if (elPOV) elPOV.checked = false;
      }
      if (!appState.autoCamEnabled && !appState.tvModeEnabled && !appState.droneEnabled && !appState.crowdPOVEnabled && appState.currentMode === 'live') {
        controls.enabled = true;
        camera.position.copy(baseCamPos);
        controls.target.copy(baseCamTarget);
        camera.lookAt(baseCamTarget);
      }
    });
    document.getElementById('param-tvmode').addEventListener('change', e => {
      appState.tvModeEnabled = e.target.checked;
      if (appState.tvModeEnabled) {
          refreshCameraZone();
          appState.currentTvCamIdx = 0;
          markCut(tvShotClock, appState.camTime);
          appState.justCut = true;
          appState.droneEnabled = false;
          appState.crowdPOVEnabled = false;
          const elDrone = document.getElementById('param-dronecam');
          if (elDrone) elDrone.checked = false;
          const elPOV = document.getElementById('param-crowdpov');
          if (elPOV) elPOV.checked = false;
      } else if (!appState.autoCamEnabled && !appState.droneEnabled && !appState.crowdPOVEnabled && appState.currentMode === 'live') {
          controls.enabled = true;
          camera.position.copy(baseCamPos);
          controls.target.copy(baseCamTarget);
          camera.lookAt(baseCamTarget);
      }
    });
    document.getElementById('param-dronecam').addEventListener('change', e => {
      appState.droneEnabled = e.target.checked;
      if (appState.droneEnabled) {
          appState.autoCamEnabled = false;
          appState.tvModeEnabled = false;
          appState.crowdPOVEnabled = false;
          const elAuto = document.getElementById('param-autocam');
          if (elAuto) elAuto.checked = false;
          const elTv = document.getElementById('param-tvmode');
          if (elTv) elTv.checked = false;
          const elPOV = document.getElementById('param-crowdpov');
          if (elPOV) elPOV.checked = false;
          
          controls.enabled = false;
          
          // Inherit camera position and direction seamlessly
          dronePos.copy(camera.position);
          const dir = new THREE.Vector3();
          camera.getWorldDirection(dir);
          appState.droneYaw = Math.atan2(-dir.x, -dir.z);
          const dXZ = Math.sqrt(dir.x * dir.x + dir.z * dir.z);
          appState.dronePitch = Math.atan2(dir.y, dXZ);
          
          droneVel.set(0, 0, 0);
          appState.droneYawVel = 0;
          appState.dronePitchVel = 0;
      } else {
          if (!appState.autoCamEnabled && !appState.tvModeEnabled && !appState.crowdPOVEnabled && appState.currentMode === 'live') {
              controls.enabled = true;
              camera.position.copy(baseCamPos);
              controls.target.copy(baseCamTarget);
              camera.lookAt(baseCamTarget);
          }
      }
    });
    elCrowdPOV = document.getElementById('param-crowdpov');
    if (elCrowdPOV) {
      elCrowdPOV.addEventListener('change', e => {
        appState.crowdPOVEnabled = e.target.checked;
        if (appState.crowdPOVEnabled) {
          appState.autoCamEnabled = false;
          appState.tvModeEnabled = false;
          appState.droneEnabled = false;
          const elAuto = document.getElementById('param-autocam');
          if (elAuto) elAuto.checked = false;
          const elTv = document.getElementById('param-tvmode');
          if (elTv) elTv.checked = false;
          const elDrone = document.getElementById('param-dronecam');
          if (elDrone) elDrone.checked = false;

          controls.enabled = false;
          if (crowdObjects.length > 0) {
            appState.povCurrentCrowdIdx = Math.floor(Math.random() * crowdObjects.length);
            appState.povTargetCrowdIdx = appState.povCurrentCrowdIdx;
            appState.povHopElapsed = 0.6;
            appState.povHopActive = false;
            appState.povBeatCount = 0;
          }
        } else {
          if (!appState.autoCamEnabled && !appState.tvModeEnabled && !appState.droneEnabled && appState.currentMode === 'live') {
            controls.enabled = true;
            camera.position.copy(baseCamPos);
            controls.target.copy(baseCamTarget);
            camera.lookAt(baseCamTarget);
          }
        }
      });
    }
    // Drone Keyboard Control listeners
    window.addEventListener('keydown', e => {
        if (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA') return;
        activeKeys[e.code] = true;
    });
    window.addEventListener('keyup', e => {
        activeKeys[e.code] = false;
    });
    window.addEventListener('mousedown', e => {
        if (!appState.droneEnabled) return;
        isDraggingDrone = true;
        prevMousePos.x = e.clientX;
        prevMousePos.y = e.clientY;
    });
    window.addEventListener('mousemove', e => {
        if (!appState.droneEnabled || !isDraggingDrone) return;
        const dx = e.clientX - prevMousePos.x;
        const dy = e.clientY - prevMousePos.y;
        
        appState.droneYaw -= dx * 0.0025;
        appState.dronePitch -= dy * 0.0025;
        appState.dronePitch = Math.max(-Math.PI * 0.47, Math.min(Math.PI * 0.47, appState.dronePitch));
        
        prevMousePos.x = e.clientX;
        prevMousePos.y = e.clientY;
    });
    window.addEventListener('mouseup', () => {
        isDraggingDrone = false;
    });
    // ─── Laser Writer VJ UI Event listeners ───────────────────────
    document.getElementById('param-laserwriter-enable').addEventListener('change', e => {
        appState.laserWriterEnabled = e.target.checked;
        if (appState.laserWriterEnabled && !appState.laserWriterGroup) {
            initLaserWriter();
        }
    });
    document.getElementById('param-laserwriter-mode').addEventListener('change', e => {
        appState.laserWriterMode = e.target.value;
        const txtGrp = document.getElementById('laserwriter-text-group');
        const svgGrp = document.getElementById('laserwriter-svg-group');
        if (appState.laserWriterMode === 'text') {
            if (txtGrp) txtGrp.style.display = 'flex';
            if (svgGrp) svgGrp.style.display = 'none';
        } else {
            if (txtGrp) txtGrp.style.display = 'none';
            if (svgGrp) svgGrp.style.display = 'flex';
        }
        compileScannerPoints();
    });
    userLaserWriterText = appState.laserWriterText;
    document.getElementById('param-lyric-sync-enable')?.addEventListener('change', e => {
        autoSyncLyrics = e.target.checked;
        if (!autoSyncLyrics) restoreUserLaserText();
    });
    document.getElementById('btn-apply-lyrics')?.addEventListener('click', () => {
        try {
            const jsonStr = document.getElementById('param-lyrics-json').value;
            const parsed = jsonStr.trim() ? parseLyricsJson(jsonStr) : [];
            if (appState.songMap) {
                appState.songMap.songLyrics = parsed;
                if (appState.songMap.cacheKey) putCachedAnalysis(appState.songMap.cacheKey, appState.songMap).catch(() => {});
                if (!parsed.length) restoreUserLaserText();
                alert(parsed.length ? `Songtext gespeichert (${parsed.length} Zeilen).` : 'Songtext gelöscht.');
            } else {
                alert("Es ist aktuell kein Song geladen!");
            }
        } catch (err) {
            alert(`Songtext nicht gespeichert: ${err.message}`);
            console.error(err);
        }
    });
    document.getElementById('param-laserwriter-text').addEventListener('input', e => {
        appState.laserWriterText = e.target.value || ' ';
        userLaserWriterText = appState.laserWriterText;
        compileScannerPoints();
    });
    document.getElementById('param-laserwriter-speed').addEventListener('input', e => {
        appState.laserWriterSpeed = +e.target.value;
        const elVal = document.getElementById('val-laserwriter-speed');
        if (elVal) elVal.textContent = appState.laserWriterSpeed + '%';
    });
    document.getElementById('param-laserwriter-size').addEventListener('input', e => {
        appState.laserWriterSize = +e.target.value;
        const elVal = document.getElementById('val-laserwriter-size');
        if (elVal) elVal.textContent = appState.laserWriterSize + '%';
        compileScannerPoints();
    });
    document.getElementById('param-laserwriter-style').addEventListener('change', e => {
        appState.laserWriterStyle = e.target.value;
        compileScannerPoints();
    });
    document.getElementById('param-laserwriter-color').addEventListener('change', e => {
        appState.laserWriterColor = e.target.value;
    });
    document.getElementById('param-laserwriter-intensity').addEventListener('input', e => {
        appState.laserWriterIntensity = +e.target.value / 100;
        const elVal = document.getElementById('val-laserwriter-intensity');
        if (elVal) elVal.textContent = Math.round(appState.laserWriterIntensity * 100) + '%';
    });
    document.getElementById('param-laserwriter-blanking').addEventListener('change', e => {
        appState.laserWriterBlanking = e.target.checked;
    });
    document.getElementById('param-laserwriter-pulse').addEventListener('change', e => {
        appState.laserWriterPulse = e.target.checked;
    });
    document.getElementById('param-laserwriter-svg-file').addEventListener('change', e => {
        const file = e.target.files[0];
        if (!file) return;
        
        const reader = new FileReader();
        reader.onload = evt => {
            const svgContent = evt.target.result;
            appState.uploadedSVGPaths = parseSVGToPaths(svgContent);
            compileScannerPoints();
        };
        reader.readAsText(file);
    });
    document.getElementById('param-movingheads').addEventListener('change', e => {
        appState.movingHeadsEnabled = e.target.checked;
        initMovingHeads(CFG.movingHeadCount);
    });
    document.getElementById('param-livecrowd').addEventListener('change', e => {
      appState.liveCrowdEnabled = e.target.checked;
      initCrowd();
    });
    document.getElementById('param-dynamiccrowd').addEventListener('change', e => {
      appState.dynamicCrowdEnabled = e.target.checked;
      const baseColor = new THREE.Color(appState.dynamicCrowdEnabled ? CROWD_AMBIENT : 0xffffff);
      crowdObjects.forEach(c => {
          if (c.matDown) c.matDown.color.copy(baseColor);
          if (c.matUp) c.matUp.color.copy(baseColor);
      });
    });
    elGoboTheme = document.getElementById('param-gobo-theme');
    if (elGoboTheme) {
      elGoboTheme.addEventListener('change', e => {
        updateGoboCanvas(e.target.value);
      });
    }
    elAutoConfetti = document.getElementById('param-confetti');
    if (elAutoConfetti) {
      appState.autoConfettiEnabled = elAutoConfetti.checked;
      elAutoConfetti.addEventListener('change', e => { appState.autoConfettiEnabled = e.target.checked; });
    }
    elFireConfetti = document.getElementById('btn-fire-confetti');
    if (elFireConfetti) {
      elFireConfetti.addEventListener('click', () => triggerConfettiBurst());
    }
    elFireFog = document.getElementById('btn-fire-fog');
    if (elFireFog) {
      elFireFog.addEventListener('click', () => {
        triggerFogJet(-28, 0.2, -22, 1.5, 0.4, 0.4);
        triggerFogJet(28, 0.2, -22, -1.5, 0.4, 0.4);
      });
    }
    document.getElementById('param-uplights').addEventListener('change', e => {
      appState.upLightsEnabled = e.target.checked;
      initUpLights();
    });
    document.getElementById('param-pixeltubes')?.addEventListener('change', () => initUpLights());
    elUlIntensity = document.getElementById('param-ul-intensity');
    if(elUlIntensity) elUlIntensity.addEventListener('input', e => { CFG.ulIntensity = +e.target.value; });
    document.getElementById('param-bounce').addEventListener('change', e => appState.raybounceEnabled = e.target.checked);
    document.getElementById('param-fx-vhs').addEventListener('change', e => { 
      appState.fxVhsEnabled = e.target.checked;
      filmPass.enabled = appState.fxVhsEnabled;
      rgbShiftPass.enabled = appState.fxVhsEnabled;
      rebuildPostChain();
        syncScreenFxStyles();
    });
    document.getElementById('param-fx-flare').addEventListener('change', e => { 
      appState.fxFlareEnabled = e.target.checked;
      movingHeadObjects.forEach(mh => {
         if (mh.lensflare) mh.lensflare.visible = appState.fxFlareEnabled;
      });
    });
    paramPeak = document.getElementById('param-peakmode');
    if(paramPeak) paramPeak.addEventListener('change', e => appState.peakModeEnabled = e.target.checked);
    document.getElementById('param-fx-blur').addEventListener('change', e => { 
      appState.fxBlurEnabled = e.target.checked;
      afterimagePass.enabled = appState.fxBlurEnabled;
      rebuildPostChain();
        syncScreenFxStyles();
    });
    paramTiktok = document.getElementById('param-tiktok');
    if (paramTiktok) {
      paramTiktok.addEventListener('change', e => {
        appState.tiktokModeEnabled = e.target.checked;
        window.dispatchEvent(new Event('resize')); 
      });
    }
    paramWeatherRain = document.getElementById('param-weather-rain');
    if (paramWeatherRain) {
        paramWeatherRain.addEventListener('change', e => {
            setRainState(e.target.checked, appState.rainIntensity);
        });
    }
    paramRainIntensity = document.getElementById('param-rain-intensity');
    if (paramRainIntensity) {
        paramRainIntensity.addEventListener('input', e => {
            const val = +e.target.value;
            appState.rainIntensity = val;
            const valEl = document.getElementById('val-rain-intensity');
            if (valEl) valEl.textContent = val;
            if (rainEnabled) {
                initRainParticleSystem(val);
                if (appState.audioCtx) {
                    rainAudioSynth.setIntensity(val, true);
                }
            }
        });
    }
    document.getElementById('btn-fullscreen').addEventListener('click', toggleFullscreen);
    document.addEventListener('keydown', (e) => {
      if (e.key === 'f' || e.key === 'F') {
        // Prevent triggering if user is typing in an input field
        if (document.activeElement && (document.activeElement.tagName === 'INPUT' || document.activeElement.tagName === 'TEXTAREA')) {
          return;
        }
        toggleFullscreen();
      }
    });
    document.getElementById('btn-play-pause').addEventListener('click', togglePlay);
    btnTapBpm = document.getElementById('btn-tap-bpm');
    if (btnTapBpm) btnTapBpm.addEventListener('click', handleBpmTap);
}
