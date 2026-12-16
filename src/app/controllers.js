// Stage builder controller, stage presets, DJ avatar, MIDI and the service worker.
// Split out of main.js (same code). main.js calls the setup function at the end of this
// file at the spot where this code used to run. Values that several modules change live in ./state.js.

import { CFG } from '../config.js';
import * as THREE from 'three';
import { loadLayoutFromStorage, compileCustomStageLayout } from '../StageBuilder.js';
import { getStagePreset } from '../StagePresets.js';
import { createStageBuilderController } from '../StageBuilderController.js';
import { MIDI_CONFIG } from '../MIDIController.js';
import { registerServiceWorker } from '../PWA.js';
import { appState } from './state.js';
import {
    camera, controls, glBloomPass, midiManager, scene
} from './scene.js';
import { buildStageEnvironment } from './stageEnvironment.js';
import { initPyroSystems } from './pyro.js';
import { initLasers, initMovingHeads } from './lasers.js';
import { initCrowd, initUpLights } from './crowdAndLaserWriter.js';
import { triggerFogJet } from './atmosphere.js';
import { refreshLaserColors } from './playback.js';
import { updateUndoButtons } from './editors.js';

// ─────────────────────────────────────────────
//  STAGE BUILDER CONTROLLER (R1) & STAGE PRESETS (R2)
// ─────────────────────────────────────────────

// The editor itself lives in src/StageBuilderController.js.
export let stageBuilder; // set in setupControllers()
export let builderCamera; // set in setupControllers()
// Stage Preset Dropdown Listener
let stagePresetSelect; // set in setupControllers()
// ─── 3D DJ Avatar Toggle Listener (R6) ───────────────────────────
let djAvatarToggle; // set in setupControllers()
// ─── Web MIDI Controller Integration UI & Dispatcher (R7) ────────
let midiIndicatorEl; // set in setupControllers()
let midiModalOverlay; // set in setupControllers()
let btnMidiPanel; // set in setupControllers()
let btnMidiClose; // set in setupControllers()
let btnMidiDone; // set in setupControllers()
let btnMidiReset; // set in setupControllers()
let midiDeviceListEl; // set in setupControllers()
let midiTableEl; // set in setupControllers()

function updateMidiStatusUI() {
    if (midiIndicatorEl) {
        midiIndicatorEl.style.display = midiManager.isConnected ? 'block' : 'none';
        midiIndicatorEl.textContent = midiManager.isConnected ? 'MIDI verbunden' : 'MIDI offline';
    }
    if (midiDeviceListEl) {
        if (midiManager.inputs.length > 0) {
            const names = midiManager.inputs.map(i => i.name).join(', ');
            midiDeviceListEl.textContent = `Verbundene Eingänge (${midiManager.inputs.length}): ${names}`;
            midiDeviceListEl.style.color = '#00ffcc';
        } else {
            midiDeviceListEl.textContent = 'Erkannte Eingänge: keine (USB-MIDI-Controller anschließen)';
            midiDeviceListEl.style.color = '#888';
        }
    }
}

function renderMidiMappingTable() {
    if (!midiTableEl) return;
    midiTableEl.innerHTML = '';

    const paramLabels = {
        intensity: 'Laser Intensity',
        hazeDensity: 'Haze Density',
        spread: 'Laser Spread',
        speed: 'Laser Speed',
        bloom: 'Bloom Strength',
        dropTrigger: 'Manual Drop Trigger',
        co2Fire: 'Fire CO2 Jet Blast',
        autoCamToggle: 'Toggle Auto-Cam',
        themeCycle: 'Cycle Color Theme',
        cameraPan: 'Camera Orbit Pan'
    };

    for (const [key, mapping] of Object.entries(midiManager.mappings)) {
        const row = document.createElement('div');
        row.className = 'midi-map-row';

        const label = document.createElement('div');
        label.className = 'midi-param-label';
        label.textContent = paramLabels[key] || mapping.label || key;

        const badge = document.createElement('div');
        badge.className = 'midi-code-badge';
        if (mapping.type === 'pitchbend') {
            badge.textContent = 'Pitch Bend';
        } else if (mapping.type === 'note') {
            badge.textContent = `Note ${mapping.number}`;
        } else {
            badge.textContent = `CC ${mapping.number}`;
        }

        const barContainer = document.createElement('div');
        barContainer.className = 'midi-value-bar-container';
        const barFill = document.createElement('div');
        barFill.className = 'midi-value-bar-fill';
        const recentVal = midiManager.recentValues[mapping.number] ?? 0;
        barFill.style.width = `${Math.min(100, Math.max(0, recentVal * 100))}%`;
        barContainer.appendChild(barFill);

        const learnBtn = document.createElement('button');
        learnBtn.className = `midi-learn-btn ${midiManager.isLearning && midiManager.learningTarget === key ? 'learning' : ''}`;
        learnBtn.textContent = (midiManager.isLearning && midiManager.learningTarget === key) ? 'Learning...' : 'Learn';
        learnBtn.addEventListener('click', () => {
            if (midiManager.isLearning && midiManager.learningTarget === key) {
                midiManager.cancelLearn();
            } else {
                midiManager.startLearn(key);
            }
            renderMidiMappingTable();
        });

        row.appendChild(label);
        row.appendChild(badge);
        row.appendChild(barContainer);
        row.appendChild(learnBtn);
        midiTableEl.appendChild(row);
    }
}

// Wire real-time MIDI parameter callbacks to simulation
const midiCallbacks = {
    intensity: (val) => {
        CFG.intensity = val;
        const slider = document.getElementById('param-intensity');
        if (slider) slider.value = val;
    },
    hazeDensity: (val) => {
        CFG.hazeDensity = val;
        const slider = document.getElementById('param-haze');
        const valEl = document.getElementById('val-haze');
        if (slider) slider.value = Math.round(val * 100);
        if (valEl) valEl.textContent = `${Math.round(val * 100)}%`;
    },
    spread: (val) => {
        CFG.spread = val;
        const slider = document.getElementById('param-spread');
        if (slider) slider.value = val;
    },
    speed: (val) => {
        CFG.speed = val;
        const slider = document.getElementById('param-speed');
        if (slider) slider.value = val;
    },
    bloom: (val) => {
        // The CC 74 mapping is declared as min 0.0 / max 2.0 in MIDI_CONFIG, so `val`
        // arrives in [0, 2]; scale it so a centred knob lands near the default 0.55.
        appState.glBloomStrength = THREE.MathUtils.clamp(val, 0, 2) * 0.6;
        if (glBloomPass) glBloomPass.strength = appState.glBloomStrength;
    },
    dropTrigger: () => {
        // isPeakDrop is a per-frame local inside animate(); assigning to it here threw a
        // ReferenceError (module code is strict). Force peak mode through a timestamp instead.
        appState.manualDropUntil = performance.now() + 3000;
    },
    co2Fire: () => {
        triggerFogJet(-28, 0.2, -22, 1.5, 0.4, 0.4);
        triggerFogJet(28, 0.2, -22, -1.5, 0.4, 0.4);
    },
    autoCamToggle: (state) => {
        appState.autoCamEnabled = (typeof state === 'boolean') ? state : !appState.autoCamEnabled;
        const chk = document.getElementById('param-autocam');
        if (chk) chk.checked = appState.autoCamEnabled;
    },
    themeCycle: () => {
        const themeSelect = document.getElementById('param-theme');
        if (themeSelect) {
            const options = Array.from(themeSelect.options);
            const nextIdx = (themeSelect.selectedIndex + 1) % options.length;
            themeSelect.selectedIndex = nextIdx;
            CFG.theme = options[nextIdx].value;
            refreshLaserColors();
        }
    },
    cameraPan: (val) => {
        if (controls && controls.target) {
            camera.position.x += val * 0.4;
            controls.update();
        }
    }
};

/**
 * Connects to Web MIDI. Called on demand (opening the MIDI panel) and
 * automatically at startup only when the permission has already been granted —
 * prompting every visitor for MIDI access before they asked for it is hostile,
 * and in Chrome an unanswered prompt blocks the promise indefinitely.
 */
export function connectMIDI() {
    return midiManager.initMIDIAccess().then((ok) => {
        updateMidiStatusUI();
        return ok;
    });
}

export function setupControllers() {
    stageBuilder = createStageBuilderController({
        scene,
        onLaunch: compiled => {
            appState.compiledCustomLayout = compiled;
            CFG.stagePreset = 'custom';
            buildStageEnvironment();
            initLasers();
            initMovingHeads();
            initPyroSystems();
            initUpLights();
            initCrowd();
        },
        onHistoryChange: () => updateUndoButtons(),
    });
    builderCamera = stageBuilder.camera;
    stagePresetSelect = document.getElementById('param-stage-preset');
    if (stagePresetSelect) {
        stagePresetSelect.addEventListener('change', e => {
            const presetKey = e.target.value;
            CFG.stagePreset = presetKey;

            if (presetKey === 'custom') {
                const layout = loadLayoutFromStorage();
                appState.compiledCustomLayout = compileCustomStageLayout(layout);
            } else {
                const preset = getStagePreset(presetKey);
                CFG.hazeDensity = preset.hazeDensity;
                const hazeSlider = document.getElementById('param-haze');
                const hazeVal = document.getElementById('val-haze');
                if (hazeSlider) hazeSlider.value = Math.round(preset.hazeDensity * 100);
                if (hazeVal) hazeVal.textContent = `${Math.round(preset.hazeDensity * 100)}%`;

                if (preset.forcedTheme) {
                    CFG.theme = preset.forcedTheme;
                    const themeSel = document.getElementById('param-theme');
                    if (themeSel) themeSel.value = preset.forcedTheme;
                    refreshLaserColors();
                }

                if (preset.cameraPreset) {
                    camera.position.set(preset.cameraPreset.x, preset.cameraPreset.y, preset.cameraPreset.z);
                    camera.fov = preset.cameraPreset.fov;
                    camera.updateProjectionMatrix();
                    controls.target.set(0, 0, 0);
                    controls.update();
                }
            }

            buildStageEnvironment();
            initLasers();
            initMovingHeads();
            initPyroSystems();
            initUpLights();
            initCrowd();
        });
    }
    djAvatarToggle = document.getElementById('param-djavatar');
    if (djAvatarToggle) {
        djAvatarToggle.addEventListener('change', e => {
            appState.djAvatarEnabled = !!e.target.checked;
            if (appState.djAvatarRig && appState.djAvatarRig.root) {
                appState.djAvatarRig.root.visible = appState.djAvatarEnabled;
            }
        });
    }
    midiIndicatorEl = document.getElementById('midi-status-indicator');
    midiModalOverlay = document.getElementById('midi-modal-overlay');
    btnMidiPanel = document.getElementById('btn-midi-panel');
    btnMidiClose = document.getElementById('btn-midi-close');
    btnMidiDone = document.getElementById('btn-midi-done');
    btnMidiReset = document.getElementById('btn-midi-reset');
    midiDeviceListEl = document.getElementById('midi-device-list');
    midiTableEl = document.getElementById('midi-mapping-table');
    // ── MIDI Manager wiring ──────────────────────────────────────────────────────
    // The manager re-binds every input on hotplug, so the dispatch context lives
    // inside it rather than being patched onto input.onmidimessage from out here.
    midiManager.setMessageContext({
        state: { triggers: {} },
        cfg: CFG,
        callbacks: midiCallbacks
    });
    midiManager.onStateChange(() => {
        updateMidiStatusUI();
        renderMidiMappingTable();
    });
    midiManager.onMessage(() => {
        renderMidiMappingTable();
    });
    if (typeof navigator !== 'undefined' && navigator.requestMIDIAccess) {
        if (navigator.permissions && navigator.permissions.query) {
            navigator.permissions.query({ name: 'midi', sysex: false })
                .then(status => { if (status.state === 'granted') connectMIDI(); })
                .catch(() => { /* Firefox/Safari don't expose the midi permission — wait for the panel */ });
        }
    }
    if (btnMidiPanel) {
        btnMidiPanel.addEventListener('click', () => {
            connectMIDI(); // opening the panel is the explicit user gesture that justifies the prompt
            appState.isMidiModalOpen = true;
            if (midiModalOverlay) midiModalOverlay.style.display = 'flex';
            updateMidiStatusUI();
            renderMidiMappingTable();
        });
    }
    if (btnMidiClose) {
        btnMidiClose.addEventListener('click', () => {
            appState.isMidiModalOpen = false;
            if (midiModalOverlay) midiModalOverlay.style.display = 'none';
            midiManager.cancelLearn();
        });
    }
    if (btnMidiDone) {
        btnMidiDone.addEventListener('click', () => {
            appState.isMidiModalOpen = false;
            if (midiModalOverlay) midiModalOverlay.style.display = 'none';
            midiManager.cancelLearn();
            midiManager.saveToStorage();
        });
    }
    if (btnMidiReset) {
        btnMidiReset.addEventListener('click', () => {
            midiManager.mappings = JSON.parse(JSON.stringify(MIDI_CONFIG.defaultMappings));
            midiManager.saveToStorage();
            renderMidiMappingTable();
        });
    }
    // ─── Offline PWA & Service Worker Registration (R8) ──────────────
    // ── Service Worker ───────────────────────────────────────────────────────────
    // Only in a production build. During development Vite serves every module as a
    // separate request under /src/ and /node_modules/.vite/, and a caching service
    // worker will happily hand back yesterday's copy of one module next to today's
    // copy of another. The result is a half-updated app that fails in ways that look
    // nothing like the code on disk.
    //
    // Registering is not enough to undo: a worker installed by an earlier build stays
    // in control of the origin until something removes it, so dev also actively tears
    // down any worker and cache it finds.
    if (import.meta.env && import.meta.env.PROD) {
        registerServiceWorker('/sw.js');
    } else if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
        navigator.serviceWorker.getRegistrations()
            .then(async (regs) => {
                if (!regs.length) return;
                await Promise.all(regs.map(r => r.unregister()));
                if (typeof caches !== 'undefined') {
                    const keys = await caches.keys();
                    await Promise.all(keys.filter(k => k.startsWith('laserrave-')).map(k => caches.delete(k)));
                }
                console.warn('[PWA] Removed a service worker left over from a production build. ' +
                             'Reload once to make sure every module comes from the dev server.');
            })
            .catch(() => { /* not fatal in dev */ });
    }
}
