// ═══════════════════════════════════════════════════════════════════════
//  Laser preview — what the beams of a show look like at a moment, without
//  the 3D stage: the same pattern formulas, single-laser cues and motion
//  plan as the app, for a small rig, drawn as lines on a 2D canvas.
//  Used by src/features/cuePreview.js (cue editor, cue markers).
// ═══════════════════════════════════════════════════════════════════════

import { cueStateAt } from './Cues.js';
import { laserLayersAt, layerGate, layerHsl, fitCtx, restoreCtx, layerAim, poseRank } from './LaserLayers.js';
import { laserPatternPose, laserPatternOpacity } from './LaserPatterns.js';
import { patternPose, isCustomPattern, findCustomPattern } from './PatternEditor.js';
import { getBeatInfo } from './BeatSync.js';
import { extractDrumHits, partLook, laserLevel, hitEnvelope } from './LaserDynamics.js';
import { maxDownTilt } from './LaserPhysics.js';
import { motionPlan, motionAt, freeMotion, choreoCtx, placeLaser, fitTilt } from './LaserChoreo.js';

const TAU = Math.PI * 2;
const RIG_HEIGHT = 13;

/** A cue like the one being edited, put on top of the show from time t on. */
export function withDraft(cues, draft, t) {
    const list = Array.isArray(cues) ? cues : [];
    if (!draft || !draft.action) return list;
    const rest = draft.id ? list.filter(c => c.id !== draft.id) : list;
    // the last word: later cues of the same kind must not hide it
    return [...rest.filter(c => c.time <= t), { ...draft, id: 'draft', time: t }];
}

/**
 * The beams at time t.
 * @param {object} map   analysed song (beats, bpm; energyMap, … if there)
 * @param {Array}  cues  cues to play, sorted by time
 * @param {number} t     song time (s)
 * @param {object} [o]   { count, patterns: own patterns, pattern: look without a cue, spread, bright: also show quiet parts clearly }
 * @returns {{x, pan, tilt, op, hsl}[]} x −1…1 on the truss, angles in rad (tilt > 0 = down)
 */
export function beamsAt(map, cues, t, { count = 36, patterns = [], pattern = 'fan', spread = 1.2, bright = false } = {}) {
    const beats = (map && map.beats) || [];
    const beatSec = 60 / ((map && map.bpm) || 120);
    const info = beats.length > 1 ? getBeatInfo(beats, t) : { phase: t / beatSec, beatInBar: Math.floor(t / beatSec) % 4, bar: Math.floor(t / beatSec / 4) };
    const at = arr => (arr && arr.length && map.hopSec ? arr[Math.max(0, Math.min(arr.length - 1, Math.floor(t / map.hopSec)))] || 0 : 0.5);
    const energy = at(map && map.energyMap), bass = at(map && map.bassMap);
    const cs = cueStateAt(cues, t, beatSec);
    const pat = cs.strobe ? 'strobe' : (cs.pattern || pattern);
    const custom = isCustomPattern(pat) ? findCustomPattern(patterns, pat) : null;
    const layers = laserLayersAt(cues, t, beatSec, count);
    const hits = beats.length > 1 && map.kickMap ? extractDrumHits(map, 0.35) : null;
    const meter = { t, beat: info.phase, beatInBar: info.beatInBar, bar: info.bar, hits, beatSec, stems: (map && map.stems) || null };
    const plan = map ? motionPlan(map) : null;
    const move = plan ? motionAt(plan, Math.max(0, info.phase), {}) : freeMotion(info.phase, info.phase, { energy });
    const look = partLook({ sectionType: move.type, energy, isPeakDrop: move.type === 'drop' });
    const level = laserLevel(look, { kick: hits ? hitEnvelope(hits.kick, t, 0.11, 0.01, hits.kickStrength) : Math.exp(-(info.phase % 1) * 4) });
    const ctx = { laserCount: count, sp: spread, tiltRad: 0, buConverge: 0, salvoX: 0, salvoZ: 0, tunnelOmega: 0, vOff: 0, freqBias: 0, lxf: 0.55, lyf: 0.5, lzf: 0.6 };
    choreoCtx(ctx, move, { mb: move.mb, spread, bass, mid: energy * 0.6, high: energy * 0.5, kick: 0.5, energy });
    ctx.laserCount = count; ctx.playing = true;
    ctx.strobeOn = cs.strobe && Math.floor(t * 16) % 2 === 0;
    const limit = maxDownTilt(RIG_HEIGHT), saved = {}, out = [];
    for (let i = 0; i < count; i++) {
        const wn = count > 1 ? i / (count - 1) : 0.5;
        ctx.i = i; ctx.wn = wn; ctx.norm2 = wn * 2 - 1; ctx.iPhase = i % 2 === 0 ? 1 : -1;
        ctx.phaseOff = wn * TAU; ctx.lxp = ctx.phaseOff; ctx.lyp = ctx.phaseOff * 0.7; ctx.lzp = ctx.phaseOff * 1.3;
        const flip = placeLaser(ctx, pat, i, count, wn, 'front');
        const L = layers && !cs.strobe ? layers.layer[i] : null;
        const pose = { pan: 0, tilt: 0 };
        let op;
        const own = L && L.pattern && isCustomPattern(L.pattern) ? findCustomPattern(patterns, L.pattern) : null;
        if (custom || own) {
            const p = patternPose(own || custom, i, count, ctx.tAnim, { bass, mid: energy, beatPos: info.phase });
            pose.pan = p.pan; pose.tilt = p.tilt; op = p.gate;
        } else if (L && (L.pattern || L.speed || L.offset || L.stagger || L.mirror)) {
            const p = L.pattern || pat;
            fitCtx(ctx, L, poseRank(L, layers.rank[i], layers.size[i]), layers.size[i], saved);
            laserPatternPose(p, ctx, pose);
            op = laserPatternOpacity(p, ctx);
            restoreCtx(ctx, saved);
            if (L.mirror && layers.rank[i] >= layers.size[i] / 2) pose.pan = -pose.pan;
        } else {
            laserPatternPose(pat, ctx, pose);
            if (flip) pose.pan = -pose.pan;
            op = laserPatternOpacity(pat, ctx);
        }
        op *= bright ? 0.55 + 0.45 * level : level;
        let hsl = null;
        if (L) {
            pose.tilt += (L.tilt || 0) + (L.aim ? layerAim(L, meter) : 0);
            pose.pan += L.pan || 0;
            const g = layerGate(L, layers.rank[i], layers.size[i], meter);
            if (g !== null) op = g;
            hsl = layerHsl(L, layers.rank[i], layers.size[i]);
        }
        if (cs.blackout) op = 0;
        out.push({
            x: wn * 2 - 1,
            pan: pose.pan, tilt: Math.min(limit, fitTilt(move.height, pose.tilt - move.split * ctx.iPhase, limit)),
            op: Math.max(0, Math.min(1, op)),
            hsl: hsl || [((cs.hue ?? 190) % 360) / 360, 0.95, 0.55],
        });
    }
    return out;
}

/** Where a beam starts and ends on the picture (0…1 both ways), seen from the audience. */
export function projectBeam(b, aspect = 16 / 9) {
    const f = 1.05; // focal length, camera at the back of the audience looking at the truss
    const cam = [0, 7, 46];
    const o = [b.x * 15, RIG_HEIGHT + 1.5 * Math.cos(b.x * 1.4), -4];
    const d = [Math.sin(b.pan) * Math.cos(b.tilt), -Math.sin(b.tilt), Math.cos(b.pan) * Math.cos(b.tilt)];
    // stop in front of the camera, a beam that goes past it leaves the picture
    const len = d[2] > 1e-3 ? Math.min(60, (cam[2] - 4 - o[2]) / d[2]) : 60;
    const to = [o[0] + d[0] * len, o[1] + d[1] * len, o[2] + d[2] * len];
    const pt = p => { const z = cam[2] - p[2]; return [0.5 + (p[0] - cam[0]) * f / z / aspect * 1.2, 0.62 - (p[1] - cam[1]) * f / z * 1.2]; };
    return [pt(o), pt(to)];
}

/** Draws beams on a 2D canvas context of w × h pixels. */
export function drawBeams(g, w, h, beams) {
    g.globalCompositeOperation = 'source-over';
    const sky = g.createLinearGradient(0, 0, 0, h);
    sky.addColorStop(0, '#05060d'); sky.addColorStop(1, '#0c0e1c');
    g.fillStyle = sky; g.fillRect(0, 0, w, h);
    // stage and crowd as dark shapes, so up and down are clear
    g.fillStyle = '#181b2b'; g.fillRect(w * 0.29, h * 0.4, w * 0.42, h * 0.012);
    g.fillRect(w * 0.29, h * 0.4, w * 0.008, h * 0.42); g.fillRect(w * 0.702, h * 0.4, w * 0.008, h * 0.42);
    g.fillStyle = '#12141f'; g.fillRect(w * 0.27, h * 0.78, w * 0.46, h * 0.05);
    g.fillStyle = '#04050a';
    for (let i = 0; i < 26; i++) { const x = (i + 0.5) / 26 * w; g.beginPath(); g.arc(x, h * (0.955 + 0.02 * Math.sin(i * 5.3)), w * 0.016, 0, TAU); g.fill(); g.fillRect(x - w * 0.02, h * 0.975, w * 0.04, h * 0.05); }
    g.globalCompositeOperation = 'lighter';
    g.lineCap = 'round';
    for (const b of beams) {
        if (b.op < 0.03) continue;
        const [[x0, y0], [x1, y1]] = projectBeam(b, w / h);
        const [hue, s, l] = b.hsl;
        const css = a => `hsla(${Math.round(hue * 360)}, ${Math.round(s * 100)}%, ${Math.round(Math.max(0.5, l) * 100)}%, ${a})`;
        const grad = g.createLinearGradient(x0 * w, y0 * h, x1 * w, y1 * h);
        grad.addColorStop(0, css(b.op)); grad.addColorStop(1, css(0));
        g.strokeStyle = grad;
        g.beginPath(); g.moveTo(x0 * w, y0 * h); g.lineTo(x1 * w, y1 * h);
        g.globalAlpha = 0.25; g.lineWidth = Math.max(2, h / 40); g.stroke();
        g.globalAlpha = 0.9; g.lineWidth = Math.max(0.8, h / 160); g.stroke();
    }
    g.globalAlpha = 1;
    g.globalCompositeOperation = 'source-over';
}
