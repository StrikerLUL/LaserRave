// Resize, multiplayer client sync and phone remote commands.
// Split out of main.js (same code). main.js calls the setup function at the end of this
// file at the spot where this code used to run. Values that several modules change live in ./state.js.

import { CFG } from '../config.js';
import { Multiplayer } from '../Multiplayer.js';
import { saveSettings } from '../Settings.js';
import { appState } from './state.js';
import { updateGoboCanvas } from '../main.js';
import {
    camera, glBloomPass, glComposer, rebuildPostChain, renderer, syncScreenFxStyles
} from './scene.js';
import { buildStageEnvironment } from './stageEnvironment.js';
import { firePyro, initPyroSystems, setPyroByUser } from './pyro.js';
import { initLasers, initMovingHeads } from './lasers.js';
import { triggerFogJet } from './atmosphere.js';
import { features, getPlaybackTime, initAudioContext } from './playback.js';
import { loadAudio } from './songAnalysis.js';
import { togglePlay } from './transport.js';
import { _settingsStorage, jumpToCue, syncSettingsUI } from './cueEditor.js';
import { beatState, showOverride } from './timeline.js';
import { stageBuilder } from './controllers.js';
import { sendRemoteInfo } from './editors.js';

// --- NEW UI LISTENERS ---
let btnLoadPreset; // set in setupRemoteSync()
let btnSavePreset; // set in setupRemoteSync()
let paramFxDof; // set in setupRemoteSync()
let btnMpHost; // set in setupRemoteSync()
let btnMpJoin; // set in setupRemoteSync()
let inputMpRoom; // set in setupRemoteSync()
let mpStatus; // set in setupRemoteSync()

// ── Multiplayer client sync ───────────────────────────────────
// Camera choice stays per viewer: the client forces the drone cam on join.
const MP_LOCAL_ONLY_PARAMS = new Set(['param-dronecam', 'param-crowdpov']);
const MP_DRIFT_TOLERANCE_S = 0.35;
let mpAudioLoading = false;

async function mpHandleReceivedAudio(file) {
    mpAudioLoading = true;
    try {
        await loadAudio(file);
        const tn = document.getElementById('track-name');
        if (tn) tn.textContent = file.name;
        if (mpStatus) mpStatus.textContent = 'Mit dem VJ-Host verbunden, synchron.';
    } finally {
        mpAudioLoading = false;
    }
}

function mpHandleReceivedState(payload) {
    // broadcastState() is called with { cfg, uiState }; replay the host's control
    // values through the normal UI handlers so every side effect runs as usual.
    const uiState = payload && payload.uiState;
    if (!uiState) return;
    for (const id in uiState) {
        if (MP_LOCAL_ONLY_PARAMS.has(id)) continue;
        const el = document.getElementById(id);
        if (!el || el.type === 'file') continue;
        const v = uiState[id];
        if (el.type === 'checkbox' || el.type === 'radio') {
            if (el.checked === !!v) continue;
            el.checked = !!v;
        } else {
            if (String(el.value) === String(v)) continue;
            el.value = v;
        }
        el.dispatchEvent(new Event('input', { bubbles: true }));
        el.dispatchEvent(new Event('change', { bubbles: true }));
    }
}

function mpHandlePlaybackUpdate(time, isPlaying) {
    if (mpAudioLoading || !appState.audioBuffer || !appState.audioCtx) return;
    const target = ((time % appState.audioBuffer.duration) + appState.audioBuffer.duration) % appState.audioBuffer.duration;
    if (isPlaying && !appState.playing) {
        appState.playbackStartOffset = target;
        togglePlay();
    } else if (!isPlaying && appState.playing) {
        togglePlay();
        appState.playbackStartOffset = target;
    } else if (isPlaying && appState.playing && Math.abs(getPlaybackTime() - target) > MP_DRIFT_TOLERANCE_S) {
        togglePlay();
        appState.playbackStartOffset = target;
        togglePlay();
    }
}

// ── Phone remote commands (remote.html) ───────────────────────
export function handleRemoteCommand(action, value) {
    switch (action) {
        case 'drop':
            appState.manualDropUntil = performance.now() + (appState.songMap && appState.songMap.bpm ? 60000 / appState.songMap.bpm * 8 : 3500);
            beatState.flashDecay = 1.0;
            triggerFogJet(-28, 0.2, -22, 1.5, 0.4, 0.4);
            triggerFogJet(28, 0.2, -22, -1.5, 0.4, 0.4);
            break;
        case 'blackout': showOverride.blackout = !!value; break;
        case 'panic': { const p = features.get('panic'); if (p && p.toggle) p.toggle(); break; }
        case 'strobe': showOverride.strobe = !!value; break;
        case 'color': showOverride.hue = (value === null || value === 'auto') ? null : (((+value % 360) + 360) % 360); break;
        case 'pyro': {
            setPyroByUser(true); // fired by hand
            triggerFogJet(-12, 0.2, -25, 0.5, 0.6, 0.4);
            triggerFogJet(12, 0.2, -25, -0.5, 0.6, 0.4);
            firePyro(1.5); // the remote button only switched pyro on before, nothing fired
            break;
        }
        case 'playpause': togglePlay(); break;
        case 'pattern': showOverride.pattern = (!value || value === 'auto') ? null : String(value); sendRemoteInfo(); break;
        case 'cue-next': jumpToCue(1); break;
        case 'cue-prev': jumpToCue(-1); break;
        case 'hello': sendRemoteInfo(); break;
        default: break;
    }
}

/** Share links for a hosted room: viewers (watch along) and the phone remote. */
function showRoomLinks(id) {
    const base = location.origin + location.pathname.replace(/[^/]*$/, '');
    const viewerUrl = `${location.origin}${location.pathname}?join=${encodeURIComponent(id)}`;
    const remoteUrl = `${base}remote.html?room=${encodeURIComponent(id)}`;
    let box = document.getElementById('mp-links');
    if (!box && mpStatus) {
        box = document.createElement('div');
        box.id = 'mp-links';
        box.style.cssText = 'display:flex; gap:6px; margin-top:6px;';
        mpStatus.after(box);
    }
    if (!box) return;
    box.innerHTML = '';
    const mk = (label, url, title) => {
        const b = document.createElement('button');
        b.className = 'tl-btn';
        b.textContent = label;
        b.title = title + '\n' + url;
        b.style.cssText = 'flex:1; padding:0.4rem; font-size:0.72rem; border-radius:6px; cursor:pointer;';
        b.addEventListener('click', async () => {
            try { await navigator.clipboard.writeText(url); b.textContent = '✓ kopiert'; }
            catch (_) { window.prompt('Link kopieren:', url); }
            setTimeout(() => { b.textContent = label; }, 1500);
        });
        box.appendChild(b);
    };
    mk('Zuschauer-Link', viewerUrl, 'Andere sehen die Show synchron mit');
    mk('Handy-Fernbedienung', remoteUrl, 'Auf dem Handy öffnen: Drop, Blackout, Strobo, Farben');
}

export function setupRemoteSync() {
    // ─────────────────────────────────────────────
    //  RESIZE
    // ─────────────────────────────────────────────
    window.addEventListener('resize', () => {
      if (appState.exportView) return; // the video export has its own size; endExportView() catches up
      const W = window.innerWidth, H = window.innerHeight;
      let renderW = W;
      let renderH = H;
      
      if (typeof appState.tiktokModeEnabled !== 'undefined' && appState.tiktokModeEnabled) {
          // 9:16 aspect ratio fitting inside window
          const aspect = 9 / 16;
          renderW = H * aspect;
          renderH = H;
          if (renderW > W) {
              renderW = W;
              renderH = W / aspect;
          }
          renderer.domElement.style.position = 'absolute';
          renderer.domElement.style.left = '50%';
          renderer.domElement.style.top = '50%';
          renderer.domElement.style.transform = 'translate(-50%, -50%)';
      } else {
          renderer.domElement.style.position = 'static';
          renderer.domElement.style.transform = 'none';
          renderer.domElement.style.left = 'auto';
          renderer.domElement.style.top = 'auto';
      }

      camera.aspect = renderW / renderH;
      camera.updateProjectionMatrix();

      if (typeof stageBuilder !== 'undefined' && stageBuilder) {
          stageBuilder.resize(renderW / renderH);
      }

      renderer.setSize(renderW, renderH);
      // The composer owns its own render targets — they must follow the canvas size,
      // otherwise the bloom stays at the old resolution and the image goes blurry/stretched.
      if (glComposer) {
          glComposer.setSize(renderW, renderH);
          if (glBloomPass && glBloomPass.resolution) glBloomPass.resolution.set(renderW, renderH);
      }
    });
    btnLoadPreset = document.getElementById('btn-load-preset');
    btnSavePreset = document.getElementById('btn-save-preset');
    paramFxDof = document.getElementById('param-fx-dof');
    btnMpHost = document.getElementById('btn-mp-host');
    btnMpJoin = document.getElementById('btn-mp-join');
    inputMpRoom = document.getElementById('input-mp-room');
    mpStatus = document.getElementById('mp-status');
    if (btnLoadPreset) {
      btnLoadPreset.addEventListener('change', e => {
        const file = e.target.files[0];
        if (!file) return;
        const reader = new FileReader();
        reader.onload = evt => {
          try {
            const savedCfg = JSON.parse(evt.target.result);
            Object.assign(CFG, savedCfg);
            syncSettingsUI();
            saveSettings(_settingsStorage, CFG);
            buildStageEnvironment();
            initLasers(CFG.stageSize === 'large' ? 180 : 40);
            initMovingHeads(CFG.stageSize === 'large' ? 120 : 20);
            initPyroSystems();
            updateGoboCanvas(CFG.theme);
            alert('Preset geladen!');
          } catch(err) {
            console.error('Error loading preset', err);
            alert('Preset konnte nicht geladen werden.');
          }
        };
        reader.readAsText(file);
      });
    }
    if (btnSavePreset) {
      btnSavePreset.addEventListener('click', () => {
        const dataStr = 'data:text/json;charset=utf-8,' + encodeURIComponent(JSON.stringify(CFG, null, 2));
        const dlAnchorElem = document.createElement('a');
        dlAnchorElem.setAttribute('href', dataStr);
        dlAnchorElem.setAttribute('download', 'lasershow_preset.json');
        dlAnchorElem.click();
      });
    }
    if (paramFxDof) {
      paramFxDof.addEventListener('change', e => {
        appState.fxDofEnabled = e.target.checked;
        rebuildPostChain();
            syncScreenFxStyles();
      });
    }
    if (btnMpHost) {
        btnMpHost.addEventListener('click', async () => {
            if (mpStatus) mpStatus.textContent = 'Raum wird geöffnet …';
            window.mpSystem = new Multiplayer(true);
            window.mpSystem.onConnectedAsHost = (id) => {
                if (mpStatus) {
                    mpStatus.textContent = `Raum offen: ${id} (an Freunde schicken!)`;
                    mpStatus.style.color = '#00ffaa';
                }
                if (inputMpRoom) inputMpRoom.style.display = 'none';
                if (btnMpHost) btnMpHost.disabled = true;
                if (btnMpJoin) btnMpJoin.disabled = true;
                window.mpSystem.onRemoteCommand = handleRemoteCommand;
                showRoomLinks(id);

                // Share a song that was loaded before the room was opened.
                if (appState.mpLastAudio) window.mpSystem.setAudioBuffer(appState.mpLastAudio.buffer, appState.mpLastAudio.name);

                if (appState.mpBroadcastTimer) clearInterval(appState.mpBroadcastTimer);
                appState.mpBroadcastTimer = setInterval(() => {
                    if (!window.mpSystem || !window.mpSystem.isHost) return;

                    const uiState = {};
                    document.querySelectorAll('[id^="param-"]').forEach(el => {
                        if (el.type === 'checkbox' || el.type === 'radio') {
                            uiState[el.id] = el.checked;
                        } else if (el.type !== 'file') {
                            uiState[el.id] = el.value;
                        }
                    });

                    window.mpSystem.broadcastState({ cfg: CFG, uiState });

                    // `State` was never imported here, so this threw a ReferenceError
                    // every 100 ms and no playback position ever reached the clients.
                    const time = appState.playing ? getPlaybackTime() : appState.playbackStartOffset;
                    window.mpSystem.broadcastPlayback(time, appState.playing);
                }, 100);
            };

            try {
                await window.mpSystem.init();
            } catch (err) {
                if (mpStatus) mpStatus.textContent = 'Raum konnte nicht geöffnet werden.';
                console.error(err);
            }
        });
    }
    if (btnMpJoin) {
        btnMpJoin.addEventListener('click', async () => {
            if (!inputMpRoom) return;
            if (inputMpRoom.style.display === 'none') {
                inputMpRoom.style.display = 'block';
                return;
            }

            const roomId = inputMpRoom.value.trim();
            if (!roomId) return;

            if (mpStatus) mpStatus.textContent = 'Trete dem Raum bei …';
            window.mpSystem = new Multiplayer(false, roomId);
            // These receive handlers were never assigned, so a client connected but
            // got no song, no settings and no playback sync from the host.
            window.mpSystem.onReceiveAudio = mpHandleReceivedAudio;
            window.mpSystem.onReceiveState = mpHandleReceivedState;
            window.mpSystem.onReceivePlaybackUpdate = mpHandlePlaybackUpdate;

            window.mpSystem.onConnectedAsClient = () => {
                if (mpStatus) {
                    mpStatus.textContent = 'Mit dem VJ-Host verbunden, warte auf Audio …';
                    mpStatus.style.color = '#00aaff';
                }
                inputMpRoom.style.display = 'none';
                if (btnMpHost) btnMpHost.disabled = true;
                if (btnMpJoin) btnMpJoin.disabled = true;

                const livePanel = document.getElementById('panel-live');
                if (livePanel) {
                    livePanel.style.pointerEvents = 'none';
                    livePanel.style.opacity = '0.5';
                }

                const droneBtn = document.getElementById('param-dronecam');
                if (droneBtn && !droneBtn.checked) {
                    droneBtn.checked = true;
                    droneBtn.dispatchEvent(new Event('change'));
                }
            };

            try {
                await window.mpSystem.init();
            } catch (err) {
                if (mpStatus) mpStatus.textContent = 'Beitritt fehlgeschlagen.';
                console.error(err);
            }
        });
    }
    // Viewer link: ?join=<room> joins the room straight away. Browsers only
    // allow sound after a tap, so the first tap anywhere starts the audio.
    (() => {
        const joinId = new URLSearchParams(location.search).get('join');
        if (!joinId || !btnMpJoin || !inputMpRoom) return;
        inputMpRoom.style.display = 'block';
        inputMpRoom.value = joinId;
        setTimeout(() => btnMpJoin.click(), 300);
        const unlock = () => {
            try { initAudioContext(); if (appState.audioCtx && appState.audioCtx.state === 'suspended') appState.audioCtx.resume(); } catch (_) {}
            document.removeEventListener('pointerdown', unlock);
        };
        document.addEventListener('pointerdown', unlock);
        if (mpStatus) mpStatus.title = 'Einmal irgendwo tippen, damit der Ton starten darf';
    })();
}
