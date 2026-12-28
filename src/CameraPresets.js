// ── Camera presets: one key, one place ───────────────────────────────────────
// Pure logic (tests/cameraPresets.test.js). Every preset is a view relative to
// the camera zone of the stage (CameraDirector.js), so it fits every stage.
// Keys, buttons and the hook into the camera: src/features/cameraPresets.js

import { clampToBounds, viewPose } from './CameraDirector.js';

const TAU = Math.PI * 2;

/** key = default shortcut (Shortcuts.js cam1 … cam7) */
export const CAMERA_PRESETS = {
    totale: { key: '1', label: 'Totale', title: 'Die ganze Bühne von vorn', fov: 58 },
    publikum: { key: '2', label: 'Publikum', title: 'Mitten in der Menge, auf Augenhöhe', fov: 66 },
    rand: { key: '3', label: 'Bühnenrand', title: 'Vom Bühnenrand quer über die Bühne', fov: 68 },
    drohne: { key: '4', label: 'Drohne', title: 'Kreist langsam über der Menge (fliegt von selbst)', fov: 60 },
    graben: { key: '5', label: 'Graben', title: 'Direkt vor der Bühne, Blick nach oben in die Laser', fov: 78 },
    kran: { key: '6', label: 'Kran', title: 'Fährt langsam hoch und wieder runter', fov: 58 },
    dj: { key: '7', label: 'DJ-Sicht', title: 'Hinter dem Pult, Blick über die Menge', fov: 74 },
};

/**
 * Pose of a preset at a time.
 * @param {string} name key of CAMERA_PRESETS
 * @param {object} bounds camera zone (getCameraBounds)
 * @param {{time?:number, beat?:number, playing?:boolean, dj?:{x,y,standZ,top}|null}} s
 * @returns {{pos:number[], target:number[], fov:number}|null}
 */
export function presetPose(name, bounds, { time = 0, beat = 0, playing = false, dj = null } = {}) {
    const p = CAMERA_PRESETS[name];
    if (!p) return null;
    const s = bounds.scale ?? 1;
    const drift = Math.sin(time * 0.17), sway = Math.sin(time * 0.31 + 1);
    let view;
    switch (name) {
        case 'totale': view = { u: drift * 0.05, v: 0.28, w: 0.72, lx: 0, ly: 4 }; break;
        case 'publikum': view = { u: 0.12 + drift * 0.02, v: 0.035, w: 0.42, lx: -1, ly: 6 }; break;
        case 'rand': view = { u: -0.5, v: 0.14 + sway * 0.01, w: 0.04, lx: 12, ly: 3 + drift }; break;
        case 'graben': view = { u: 0.06 + drift * 0.04, v: 0.03, w: 0.16, lx: drift * 2, ly: 11 }; break;
        case 'kran': { const k = 0.5 - 0.5 * Math.cos(time * TAU / 24); view = { u: -0.28 + k * 0.4, v: 0.05 + k * 0.8, w: 0.55 + k * 0.15, lx: 0, ly: 5 - k * 4 }; break; }
        case 'drohne': { const a = time * TAU / 48; view = { u: Math.sin(a) * 0.7, v: 0.72 + Math.sin(a * 2) * 0.12, w: 0.62 + Math.cos(a) * 0.3, lx: 0, ly: 1 }; break; }
        default: view = { u: 0, v: 0.2, w: 0.5, lx: 0, ly: 0 };
    }
    if (name === 'dj' && dj) {
        // over the shoulder of the DJ, the crowd in front
        const back = Math.max(0.9, 2.2 * Math.min(1, s * 1.4));
        return {
            pos: [dj.x + (0.9 + drift * 0.25) * Math.min(1, s * 2), dj.y + 2.25, dj.standZ - back],
            target: [dj.x - drift * 2 * s, dj.y + 1.6, dj.standZ + 30 * s],
            fov: p.fov,
        };
    }
    const pose = viewPose(view, bounds);
    let { x, y, z } = clampToBounds(pose.pos, bounds);
    // people jump: the camera in the crowd goes a little with them
    if (name === 'publikum' && playing) y += Math.abs(Math.sin(beat * Math.PI)) * 0.09;
    return { pos: [x, y, z], target: [pose.look.x, pose.look.y, pose.look.z], fov: p.fov };
}
