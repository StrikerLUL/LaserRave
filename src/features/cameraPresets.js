// ── Feature: Kamera-Presets ──────────────────────────────────────────────────
// Fixed places for the camera, one key each: 1 Totale, 2 Publikum, 3 Bühnenrand,
// 4 Drohne, 5 Graben, 6 Kran, 7 DJ-Sicht, 0 back to the free camera. Buttons in
// „Kamera“; the keys can be changed in the shortcut list (Shortcuts.js).
// A preset wins over the camera flight of the show and is also exported.
// Logic: src/CameraPresets.js

import { CAMERA_PRESETS, presetPose } from '../CameraPresets.js';
import { getStagePlan } from '../stages/index.js';

export const id = 'camera-presets';

const OTHER_CAMERAS = ['param-autocam', 'param-tvmode', 'param-dronecam', 'param-crowdpov'];

export function init(host) {
    let active = null, time = 0;
    const buttons = {};
    const anchor = document.getElementById('param-autocam');
    const grid = anchor && anchor.closest('.controls-grid');

    function select(name) {
        // the same key again: back to the free camera
        active = name && CAMERA_PRESETS[name] && name !== active ? name : null;
        time = 0;
        if (active) {
            for (const boxId of OTHER_CAMERAS) {
                const box = document.getElementById(boxId);
                if (box && box.checked) box.click();
            }
        } else host.camera.free();
        for (const [k, b] of Object.entries(buttons)) {
            b.classList.toggle('is-active', k === active);
            b.setAttribute('aria-pressed', String(k === active));
        }
    }

    if (grid) {
        const row = document.createElement('div');
        row.className = 'btn-grid span-all camera-presets';
        row.setAttribute('role', 'group');
        row.setAttribute('aria-label', 'Kamera-Presets');
        for (const [name, p] of Object.entries(CAMERA_PRESETS)) {
            const b = document.createElement('button');
            b.type = 'button';
            b.className = 'btn';
            b.id = `btn-cam-${name}`;
            b.title = `${p.title} (Taste ${p.key}, nochmal = wieder frei)`;
            b.setAttribute('aria-pressed', 'false');
            const key = document.createElement('kbd');
            key.textContent = p.key;
            b.append(key, ' ' + p.label);
            b.addEventListener('click', () => select(name));
            buttons[name] = b;
            row.append(b);
        }
        grid.append(row);
        // another camera was switched on: it takes over
        for (const boxId of OTHER_CAMERAS) {
            document.getElementById(boxId)?.addEventListener('change', e => { if (e.target.checked && active) select(null); });
        }
    }

    return {
        select,
        /** by number (shortcuts): 0 = free */
        selectNumber(n) { select(Object.keys(CAMERA_PRESETS).find(k => CAMERA_PRESETS[k].key === String(n)) || null); },
        get active() { return active; },
        showFrame({ dt }) { time += dt; },
        cameraPreset() {
            if (!active) return null;
            const plan = getStagePlan(host.CFG.stagePreset || 'openair');
            const dj = plan ? plan.dj : { x: 0, y: 0, standZ: -10.9 };
            return presetPose(active, host.camera.bounds(), { time, beat: host.song.beatPhase(), playing: host.song.playing(), dj });
        },
    };
}
