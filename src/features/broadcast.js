// ── Feature: TV-Regie ────────────────────────────────────────────────────────
// Several cameras with cuts like a broadcast (rules: src/Broadcast.js).
//   TV-Modus      camera 1 is the camera flight of the song (from the show file,
//                 or made up for the song when there is none), in between the
//                 picture cuts to the crowd, the DJ and the stage
//   Kamerafahrt   the flight of a show file gets the same cutaways
// The switch „Publikum und Nahaufnahmen einschneiden“ turns the cutaways off.
// All of it follows the song time, so the video export has the same cuts.

import { planBroadcast, cutawayAt, cameraPose, pickCamera, TV_CAMERAS } from '../Broadcast.js';
import { makeAutoCameraPath } from '../AutoCamera.js';
import { makeAutoShow } from '../AutoShow.js';
import { downbeatTimes } from '../ShowGenerator.js';
import { cameraPulse, resolveCameraPath, sampleCameraPath } from '../CameraPath.js';
import { getStagePlan } from '../stages/index.js';
import { extras, switchRow, toggleList, gridOf } from '../ExtrasUi.js';

export const id = 'broadcast';

export function init(host) {
    const CFG = extras(host.CFG);
    const tvBox = document.getElementById('param-tvmode');
    const tvOn = () => !!(tvBox && tvBox.checked);

    const grid = gridOf('param-tvmode');
    const tally = document.createElement('small');
    tally.className = 'hint span-all';
    tally.id = 'tv-tally';
    tally.hidden = true;
    if (grid) {
        const list = toggleList([switchRow(CFG, {
            id: 'param-tv-cutaways', key: 'tvCutaways', label: 'Publikum und Nahaufnahmen einschneiden',
            title: 'Im TV-Modus und in der Kamerafahrt einer Show: immer wieder ein paar Takte Publikum, DJ oder Bühne ganz nah, dann zurück. Auch im Video-Export.',
        })]);
        list.classList.add('span-all');
        grid.append(list, tally);
    }

    // The edit of the current song; made again when song, show, flight or crowd change
    let plan = { key: [], cutaways: [], path: null };
    function edit(own) {
        const map = host.song.map();
        if (!map || map.isPlaceholder || !Array.isArray(map.beats) || map.beats.length < 8) return null;
        const { area, pit } = host.crowdPlaces();
        const cues = host.cues.active();
        const key = [map, map.beats, map.showParts, own, cues.length ? cues : null, cues.length, !!area, !!pit];
        if (key.every((k, i) => k === plan.key[i])) return plan;
        plan = { key, cutaways: [], path: null };
        try {
            const parts = map.showParts && map.showParts.length ? map.showParts : makeAutoShow(map, { duration: host.song.buffer()?.duration || 0 }).parts;
            const downbeats = downbeatTimes(map);
            plan.path = own || makeAutoCameraPath(parts, { downbeats, cues });
            plan.cutaways = planBroadcast(plan.path, { parts, downbeats, cues, crowd: !!area, pit: !!pit });
        } catch (e) { console.warn('[TV-Regie]', e); }
        return plan;
    }

    let ready = { path: null, bounds: null, keys: [] };
    function mainCamera(path, t) {
        const bounds = host.camera.bounds();
        if (ready.path !== path || ready.bounds !== bounds) ready = { path, bounds, keys: resolveCameraPath(path, bounds) };
        const s = sampleCameraPath(ready.keys, t, { bounds });
        if (s) s.fov -= cameraPulse(ready.keys, host.song.map().beats, t);
        return s;
    }

    function pose(cam, f, side, t) {
        const { area, pit } = host.crowdPlaces();
        const stage = getStagePlan(host.CFG.stagePreset || 'openair');
        const bounds = host.camera.bounds();
        const dj = stage && stage.dj ? stage.dj : { x: bounds.focus.x, y: Math.max(0, bounds.focus.y - 2), standZ: bounds.focus.z };
        return cameraPose(cam, { bounds, area, pit, dj }, f, side, t);
    }

    let shown = '', liveCam = null;
    function show(cam) {
        const text = cam === null ? '' : `Auf Sendung: ${cam ? TV_CAMERAS[cam].label : 'Kamera 1'}`;
        if (text === shown) return;
        shown = text; tally.textContent = text; tally.hidden = !text;
    }

    return {
        /** the plan of the current song (tests, screenshots) */
        get plan() { return plan; },
        cameraSample(t) {
            const flight = host.camera.flight();
            // points set by hand stay as they are, unless the user asks for the TV mode
            const programmed = flight && flight.some(k => k.view);
            if (!tvOn() && !(programmed && CFG.tvCutaways)) { show(null); return null; }
            const p = edit(flight);
            if (!p || !p.path) return null;
            const cut = CFG.tvCutaways ? cutawayAt(p.cutaways, t) : null;
            const s = cut && pose(cut.cam, (t - cut.start) / (cut.end - cut.start), cut.side, t);
            show(s ? cut.cam : '');
            return s || mainCamera(p.path, t);
        },
        /** TV mode without a known song (live input): every second cut is a cutaway */
        tvCamera({ cuts, held, time }) {
            if (!CFG.tvCutaways || !host.song.playing() || cuts % 2 === 0) { liveCam = null; show(tvOn() && host.song.playing() ? '' : null); return null; }
            if (!liveCam || liveCam.cuts !== cuts) {
                const { area, pit } = host.crowdPlaces();
                liveCam = { cuts, cam: pickCamera(host.song.part(), cuts >> 1, { crowd: !!area, pit: !!pit }), side: cuts % 4 === 1 ? 1 : -1 };
            }
            show(liveCam.cam);
            return pose(liveCam.cam, Math.min(1, held / 12), liveCam.side, time);
        },
        frame() { if (!host.song.playing()) show(null); },
    };
}
