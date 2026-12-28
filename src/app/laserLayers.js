// Runtime glue for "laser" cues (single lasers / groups, see src/LaserLayers.js):
// works out each laser's layer for this frame, its own pattern pose, its
// brightness gate on drum hits / beats, and pushes per-laser colours into the
// aCueColor instance attribute of the beam shaders.

import * as THREE from 'three';
import { appState } from './state.js';
import { laserObjects } from './lasers.js';
import { getSyncTime } from './playback.js';
import { activeCues } from './liveShow.js';
import { getBeatInfo } from '../BeatSync.js';
import { parseGroup, resolveGroup, laserLayersAt, layerGate, layerHsl, fitCtx, restoreCtx, layerShift, layerAim, poseRank } from '../LaserLayers.js';
import { laserPatternPose, laserPatternOpacity } from '../LaserPatterns.js';
import { patternPose, isCustomPattern, findCustomPattern } from '../PatternEditor.js';

const _saved = {};
const _meter = { t: 0, beat: 0, beatInBar: 0, bar: 0, hits: null, beatSec: 0.5, stems: null };
let _xs = new Float64Array(0), _rigKey = '';
let _colorActive = false;
const _c = new THREE.Color();

function rigPositions() {
    const n = laserObjects.length;
    const key = n + ':' + (laserObjects[0] ? laserObjects[0].pos.x.toFixed(2) : '') + ':' + (n ? laserObjects[n - 1].pos.x.toFixed(2) : '');
    if (key !== _rigKey || _xs.length !== n) {
        _xs = new Float64Array(n);
        for (let i = 0; i < n; i++) _xs[i] = laserObjects[i].pos ? laserObjects[i].pos.x : i;
        _rigKey = key;
    }
    return _xs;
}

let _ranks = new Int32Array(0), _ranksKey = '';
const ALL = parseGroup('alle');
/** Left → right rank of every laser in the rig (mirror partners are r and n-1-r). */
export function rigRanks() {
    const xs = rigPositions();
    if (_ranksKey !== _rigKey || _ranks.length !== xs.length) {
        _ranks = new Int32Array(xs.length);
        resolveGroup(ALL, xs.length, xs).forEach((i, r) => { _ranks[i] = r; });
        _ranksKey = _rigKey;
    }
    return _ranks;
}

/**
 * Layers of this frame, or null when the song's cues have no laser cues.
 * @param {object|null} drumHits  extractDrumHits result (kick / snare / hat times)
 */
export function frameLayers(drumHits) {
    const map = appState.songMap;
    const cues = appState.playing && map ? activeCues(map) : null;
    if (!cues || !cues.length) return null;
    const count = laserObjects.length;
    const t = getSyncTime();
    const beatSec = 60 / (map.bpm || 120);
    const st = laserLayersAt(cues, t, beatSec, count, rigPositions(), _rigKey);
    if (!st || !st.active) return null;
    const info = Array.isArray(map.beats) && map.beats.length > 1 ? getBeatInfo(map.beats, t) : null;
    _meter.t = t; _meter.beatSec = beatSec; _meter.hits = drumHits; _meter.stems = map.stems || null;
    _meter.beat = info ? info.phase : t / beatSec;
    _meter.beatInBar = info ? info.beatInBar : 0;
    _meter.bar = info ? info.bar : 0;
    st.meter = _meter;
    return st;
}

/**
 * Pose (and pattern gate) of a layered laser with its own pattern / speed /
 * phase. out gets { pan, tilt, gate }.
 */
export function layeredPose(L, mainPat, i, r0, n, ctx, out, extras) {
    const pat = L.pattern || mainPat;
    const r = poseRank(L, r0, n); // mirror: the right half plays the left half's lasers
    if (isCustomPattern(pat)) {
        const def = findCustomPattern(appState.customPatterns, pat);
        if (def) {
            const sp = L.speed || 1, sh = layerShift(L, r, n);
            const pose = patternPose(def, r, n, ctx.tAnim * sp - sh * Math.PI / 4, { bass: ctx.bass, mid: ctx.mid, beatPos: (Number.isFinite(ctx.beat) ? ctx.beat * sp - sh : 0) });
            out.pan = pose.pan; out.tilt = ctx.tiltRad + pose.tilt; out.gate = pose.gate;
            if (L.mirror && r0 >= n / 2) out.pan = -out.pan;
            return out;
        }
    }
    fitCtx(ctx, L, r, n, _saved);
    laserPatternPose(pat, ctx, out);
    ctx.strobeOn = extras.strobeOn; ctx.playing = extras.playing;
    out.gate = laserPatternOpacity(pat, ctx);
    restoreCtx(ctx, _saved);
    if (L.mirror && r0 >= n / 2) out.pan = -out.pan;
    return out;
}

/** Extra tilt (rad) of laser i from its layer's "aim" (melody / bass pitch). */
export function aimOf(fl, i) {
    const L = fl && fl.layer[i];
    return L && L.aim ? layerAim(L, fl.meter) : 0;
}

/** Does this layer take over the pose (own pattern, speed, phase, mirror)? */
export function layerMoves(L) {
    return !!(L && (L.pattern || L.speed || L.offset || L.stagger || L.mirror));
}

/** Brightness gate of laser i on its layer (null = no gating). */
export function gateOf(fl, i) {
    const L = fl.layer[i];
    return L ? layerGate(L, fl.rank[i], fl.size[i], fl.meter) : null;
}

/** [h, s, l] of laser i's layer colour, or null (theme colour). */
export function hslOf(fl, i) {
    const L = fl ? fl.layer[i] : null;
    return L ? layerHsl(L, fl.rank[i], fl.size[i]) : null;
}

/** Writes per-laser layer colours (or clears them) into aCueColor (rgb, a = on). */
export function syncCueColorAttr(fl) {
    const any = !!(fl && fl.layer.some(L => L && L.color !== undefined));
    if (!any && !_colorActive) return;
    _colorActive = any;
    [appState.laserCoreIM, appState.laserTubeIM, appState.laserSpotsIM].forEach(im => {
        if (!im || !im.geometry) return;
        const attr = im.geometry.getAttribute('aCueColor');
        if (!attr) return;
        attr.array.fill(0);
        if (any) {
            const n = Math.min(attr.count, fl.layer.length);
            for (let i = 0; i < n; i++) {
                const hsl = hslOf(fl, i);
                if (!hsl) continue;
                _c.setHSL(hsl[0], hsl[1], hsl[2]);
                attr.setXYZW(i, _c.r, _c.g, _c.b, 1);
            }
        }
        attr.needsUpdate = true;
    });
}
