// ═══════════════════════════════════════════════════════════════════════
//  Show realism check — would this show work with real lasers, and does
//  it sit on the music?
//
//  Plays a show's cues over an analysed song without rendering (same
//  pattern formulas and laser-cue logic as the app) and measures every laser
//  per frame: aim (pan / tilt), brightness, colour. From that:
//
//    farben       colours lit at the same time (real rigs: 1–2 + white)
//    flackern     share of lit laser time that flashes faster than 4 × per
//                 second outside strobe cues (looks like a fault, and is
//                 above the usual photosensitivity limit of 3 flashes/s)
//    spruenge     share of lit beam frames whose aim jumps more than 12° in
//                 one frame (1/60 s) – a scanner would draw a line through
//                 the room; real shows blank the beam or sweep it
//    zittern      share of lit beam frames that shake (direction changes
//                 back and forth > 6 × per second)
//    publikum     share of lit beams that come down below 3 m inside the
//                 audience (2–40 m in front): not allowed without an
//                 audience-scanning permit, real shows keep beams above heads
//    aufMusik     share of flashes that start within ±50 ms of a kick, snare
//                 or beat (zufall = what random flashes would reach)
//    aufTakt      share of look changes (pattern / colour / laser cues) on
//                 a bar's first beat; kurz = changes less than 4 bars after
//                 the one before (hectic)
//    symmetrie    how alike the left and right half are (1 = mirrored)
//    amAnschlag   share of lit beams that stick to the lower height limit
//                 (within 1.5°): no up / down movement left to see
//    hoehe        height range the beams use (degrees, 10th–90th percentile)
//    tempo        mean speed of the lit beams in degrees per beat, per part
//                 type: should rise from intro / break over strophe to drop
// ═══════════════════════════════════════════════════════════════════════

import { cueStateAt } from './Cues.js';
import { laserLayersAt, layerGate, layerHsl, fitCtx, restoreCtx, layerAim, poseRank } from './LaserLayers.js';
import { laserPatternPose, laserPatternOpacity, SNAPPY_PATTERNS } from './LaserPatterns.js';
import { getBeatInfo } from './BeatSync.js';
import { extractDrumHits } from './LaserDynamics.js';
import { peakJitter, smoothAudio, maxDownTilt } from './LaserPhysics.js';
import { buildMotionPlan, motionAt, choreoCtx, placeLaser, fitTilt, PoseGlide } from './LaserChoreo.js';

const DEG = 180 / Math.PI;

function sampleMap(arr, hop, t) {
    if (!arr || !arr.length || !hop) return 0;
    const f = Math.max(0, Math.min(arr.length - 1, Math.floor(t / hop)));
    return arr[f] || 0;
}

/** Part type at time t from the show's sections (or the map's). */
function partAt(sections, t) {
    let type = '';
    for (const s of sections || []) {
        const a = Number.isFinite(s.start) ? s.start : s.startTime;
        if (a <= t + 1e-3) type = s.type || type; else break;
    }
    return type;
}

/**
 * @param {object} map     analysed song map (beats from the show's grid)
 * @param {Array}  cues    the show's cues
 * @param {object} [opts]
 * @param {number} [opts.lasers=60]
 * @param {number} [opts.fps=60]
 * @param {Array}  [opts.sections]  show parts (start, type)
 * @param {boolean} [opts.legacy]   simulate the runtime before Dec 21 2026 (peak-drop shake,
 *                                  aim shaking with the audio, beams into the audience)
 * @param {number} [opts.height=15] laser height (m)
 * @returns {object} metrics (see top of file)
 */
export function checkShowRealism(map, cues, { lasers = 60, fps = 60, sections = null, legacy = false, height = 15, from = 0, to = null } = {}) {
    const beats = map.beats || [];
    const dur = Number.isFinite(map.duration) ? map.duration : (beats.length ? beats[beats.length - 1].time + 1 : 0);
    const end = Math.min(dur, to ?? dur);
    const frames = Math.max(0, Math.floor((end - from) * fps));
    const beatSec = 60 / (map.bpm || 120);
    const hop = map.hopSec || 0.023;
    const sorted = [...(cues || [])].sort((a, b) => a.time - b.time);
    const hits = extractDrumHits(map, 0.35) || {};
    const ctx = { laserCount: lasers, sp: 1.2, tiltRad: 30 / DEG, buConverge: 0, salvoX: 0, salvoZ: 0, tunnelOmega: 0, vOff: 0, freqBias: 0 };
    const saved = {};
    const audState = {};
    const crowdLimit = maxDownTilt(height);
    const meter = { t: 0, beat: 0, beatInBar: 0, bar: 0, hits, beatSec, stems: map.stems || null };
    const prevPan = new Float32Array(lasers), prevTilt = new Float32Array(lasers), prevD = new Float32Array(lasers);
    const lit = new Uint8Array(lasers);
    const rotPan = new Float32Array(lasers), rotTilt = new Float32Array(lasers);
    const flashTimes = Array.from({ length: lasers }, () => []);
    const turnTimes = Array.from({ length: lasers }, () => []);
    const maxDown = Math.atan((height - 3) / 40); // below this angle a beam comes down into the audience
    // the app's choreography (src/LaserChoreo.js), with the show's own parts
    const plan = legacy ? null : buildMotionPlan({ ...map, showParts: sections });
    const glideState = new PoseGlide();
    let lookId = 0, lookSeg = null, lookPat = '';
    let stuckFrames = 0;
    const heights = new Uint32Array(181), speed = {};
    let litFrames = 0, jumpFrames = 0, audFrames = 0, colorSum = 0, colorFrames = 0, over2 = 0, strobeFrames = 0;
    let symSum = 0, symN = 0;
    const strobeAt = new Uint8Array(frames);
    const litAt = new Uint8Array(frames * lasers);
    for (let f = 0; f < frames; f++) {
        const t = from + f / fps;
        const info = beats.length > 1 ? getBeatInfo(beats, t) : { phase: t / beatSec, beatInBar: 0, bar: 0 };
        meter.t = t; meter.beat = info.phase; meter.beatInBar = info.beatInBar; meter.bar = info.bar;
        const cs = cueStateAt(sorted, t, beatSec);
        const strobe = cs.strobe;
        strobeAt[f] = strobe ? 1 : 0;
        if (strobe) strobeFrames++;
        const pat = strobe ? 'strobe' : (cs.pattern || 'fan');
        const layers = laserLayersAt(sorted, t, beatSec, lasers);
        const part = partAt(sections, t);
        const energy = sampleMap(map.energyMap, hop, t), bass = sampleMap(map.bassMap, hop, t), kick = sampleMap(map.kickMap, hop, t);
        const buildUp = sampleMap(map.buildUpMap, hop, t);
        const isPeakDrop = part === 'drop';
        const raw = { bass, mid: energy * 0.6, high: energy * 0.5, kick, energy };
        // "Wie echte Laser" (app default since Dec 21 2026): the aim follows smoothed levels
        const aud = legacy ? raw : smoothAudio(audState, raw, f === 0 ? 1 : 0.09);
        Object.assign(ctx, { tAnim: info.phase * Math.PI * 2 / 8, beat: info.phase, mb: info.phase, ...aud, buildUp, isPeakDrop, realistic: !legacy });
        const mo = plan ? motionAt(plan, Math.max(0, info.phase)) : null;
        if (mo) {
            choreoCtx(ctx, mo, { mb: mo.mb, spread: 1.2, ...aud });
            ctx.laserCount = lasers;
            if (lookSeg !== mo.seg || lookPat !== pat) { lookId++; lookSeg = mo.seg; lookPat = pat; }
            glideState.frame(lasers, t);
        }
        ctx.strobeOn = strobe && (Math.floor(t * 16) % 2 === 0); ctx.playing = true;
        const hues = new Set();
        const lv = new Float32Array(lasers);
        for (let i = 0; i < lasers; i++) {
            const wn = lasers > 1 ? i / (lasers - 1) : 0.5;
            ctx.i = i; ctx.wn = wn; ctx.norm2 = wn * 2 - 1; ctx.iPhase = i % 2 === 0 ? 1 : -1;
            ctx.phaseOff = wn * Math.PI * 2; ctx.lxp = ctx.phaseOff; ctx.lyp = ctx.phaseOff * 0.7; ctx.lzp = ctx.phaseOff * 1.3;
            ctx.lxf = 0.5 + (i * 0.7391 % 0.12); ctx.lyf = 0.5; ctx.lzf = 0.5;
            const flip = mo ? placeLaser(ctx, pat, i, lasers, wn, 'front') : false;
            const L = layers && !strobe ? layers.layer[i] : null;
            const out = { pan: 0, tilt: 0 };
            let op;
            const pt = L && L.pattern ? L.pattern : pat;
            if (L && (L.pattern || L.speed || L.offset || L.stagger || L.mirror)) {
                fitCtx(ctx, L, poseRank(L, layers.rank[i], layers.size[i]), layers.size[i], saved);
                laserPatternPose(pt, ctx, out);
                op = laserPatternOpacity(pt, ctx);
                restoreCtx(ctx, saved);
                if (L.mirror && layers.rank[i] >= layers.size[i] / 2) out.pan = -out.pan;
            } else {
                laserPatternPose(pat, ctx, out);
                if (flip) out.pan = -out.pan;
                op = laserPatternOpacity(pat, ctx);
            }
            if (L) {
                if (L.tilt) out.tilt += L.tilt;
                if (L.pan) out.pan += L.pan;
                if (L.aim) out.tilt += layerAim(L, meter);
                const g = layerGate(L, layers.rank[i], layers.size[i], meter);
                if (g !== null) op *= g;
            }
            if (legacy) {
                const j = peakJitter({ tAnim: ctx.tAnim, energy, isPeakDrop, kick }, i, true);
                out.pan += j.pan; out.tilt += j.tilt;
            }
            // the app eases every beam towards its target (src/app/laserAnimation.js)
            if (mo) {
                out.tilt = fitTilt(mo.height, out.tilt - mo.split * ctx.iPhase, crowdLimit);
                glideState.apply(i, lookId, L, out, t, strobe ? 0.03 : mo.glideBeats * beatSec);
                out.tilt = Math.min(out.tilt, crowdLimit);
            } else {
                const ls = SNAPPY_PATTERNS.has(pt) ? 0.45 : 0.1;
                if (f === 0) { rotPan[i] = out.pan; rotTilt[i] = out.tilt; }
                rotPan[i] += (out.pan - rotPan[i]) * ls; rotTilt[i] += (out.tilt - rotTilt[i]) * ls;
                out.pan = rotPan[i]; out.tilt = rotTilt[i];
            }
            if (cs.blackout) op = 0;
            op = Math.max(0, Math.min(1, op));
            lv[i] = op;
            // flashes: up through 0.5 after being below 0.25
            if (op >= 0.5 && !lit[i]) { lit[i] = 1; flashTimes[i].push(t); }
            else if (op < 0.25) lit[i] = 0;
            if (op >= 0.35) {
                litAt[f * lasers + i] = 1;
                litFrames++;
                if (f > 0) {
                    const d = Math.hypot(out.pan - prevPan[i], out.tilt - prevTilt[i]) * DEG;
                    if (d > 12) jumpFrames++;
                    const dp = out.pan - prevPan[i];
                    if (Math.abs(dp) * DEG > 0.3 && Math.sign(dp) !== Math.sign(prevD[i]) && prevD[i] !== 0) turnTimes[i].push(t);
                    if (Math.abs(dp) * DEG > 0.3) prevD[i] = dp;
                }
                if (out.tilt > maxDown + 1e-9) audFrames++;
                if (out.tilt > crowdLimit - 1.5 / DEG) stuckFrames++;
                heights[Math.max(0, Math.min(180, Math.round(out.tilt * DEG) + 90))]++;
                if (f > 0) {
                    const sp = speed[part || '?'] || (speed[part || '?'] = { deg: 0, n: 0 });
                    sp.deg += Math.hypot(out.pan - prevPan[i], out.tilt - prevTilt[i]) * DEG; sp.n++;
                }
                const hsl = L ? layerHsl(L, layers.rank[i], layers.size[i]) : null;
                const h = hsl ? (hsl[1] < 0.1 || L.color === 'white' ? 'w' : Math.round(hsl[0] * 12) % 12) : Math.round(((cs.hue ?? 200) / 30)) % 12;
                hues.add(h);
            }
            prevPan[i] = out.pan; prevTilt[i] = out.tilt;
        }
        if (hues.size) { colorSum += hues.size; colorFrames++; if ([...hues].filter(h => h !== 'w').length > 2) over2++; }
        let s = 0, n = 0;
        for (let i = 0; i < lasers >> 1; i++) { const a = lv[i], b = lv[lasers - 1 - i]; if (a > 0.05 || b > 0.05) { s += 1 - Math.abs(a - b); n++; } }
        if (n) { symSum += s / n; symN++; }
    }
    // flicker: per laser, flashes in the second around each flash (outside strobes)
    let flickerLitFrames = 0;
    const flick = new Uint8Array(frames * lasers);
    for (let i = 0; i < lasers; i++) {
        const ft = flashTimes[i];
        for (let k = 0; k < ft.length; k++) {
            let c = 0;
            for (let j = k; j < ft.length && ft[j] < ft[k] + 1; j++) c++;
            if (c > 4) {
                const f0 = Math.floor((ft[k] - from) * fps), f1 = Math.min(frames, Math.floor((ft[k] + 1 - from) * fps));
                for (let f = f0; f < f1; f++) if (!strobeAt[f]) flick[f * lasers + i] = 1;
            }
        }
    }
    let shake = 0;
    const shk = new Uint8Array(frames * lasers);
    for (let i = 0; i < lasers; i++) {
        const tt = turnTimes[i];
        for (let k = 0; k < tt.length; k++) {
            let c = 0;
            for (let j = k; j < tt.length && tt[j] < tt[k] + 1; j++) c++;
            if (c > 6) {
                const f0 = Math.floor((tt[k] - from) * fps), f1 = Math.min(frames, Math.floor((tt[k] + 1 - from) * fps));
                for (let f = f0; f < f1; f++) shk[f * lasers + i] = 1;
            }
        }
    }
    for (let k = 0; k < frames * lasers; k++) if (litAt[k]) { if (flick[k]) flickerLitFrames++; if (shk[k]) shake++; }
    // flashes on the music
    const events = [...(hits.kick || []), ...(hits.snare || []), ...beats.map(b => b.time)].sort((a, b) => a - b);
    const near = t => { let lo = 0, hi = events.length - 1; while (lo < hi) { const m = (lo + hi) >> 1; if (events[m] < t) lo = m + 1; else hi = m; } return Math.min(Math.abs(events[lo] - t), lo > 0 ? Math.abs(events[lo - 1] - t) : 99); };
    let flashes = 0, onMusic = 0;
    for (const ft of flashTimes) for (const t of ft) { flashes++; if (events.length && near(t) <= 0.05) onMusic++; }
    let cover = 0;
    for (let k = 0; k < 400; k++) { const t = from + (k + 0.5) * (end - from) / 400; if (events.length && near(t) <= 0.05) cover++; }
    // look changes: on a bar's first beat, and how long a look holds
    const downs = beats.filter(b => b.isDownbeat).map(b => b.time);
    const changeTimes = [...new Set(sorted.filter(c => (c.action === 'pattern' || c.action === 'color' || (c.action === 'laser' && !c.beats)) && c.time > 0.5 && c.time >= from && c.time < end).map(c => Math.round(c.time * 100) / 100))];
    let onBar = 0, short = 0;
    const barSec = beatSec * 4;
    changeTimes.forEach((t, k) => {
        if (downs.some(d => Math.abs(d - t) < 0.08)) onBar++;
        if (k > 0 && t - changeTimes[k - 1] < 4 * barSec - 0.1) short++;
    });
    const minutes = (end - from) / 60;
    const heightAt = p => { let c = 0; for (let k = 0; k <= 180; k++) { c += heights[k]; if (c >= p * litFrames) return k - 90; } return 0; };
    const tempo = {};
    for (const [k, v] of Object.entries(speed)) tempo[k] = v.n ? v.deg / v.n * fps * beatSec : 0;
    return {
        seconds: end - from,
        farben: colorFrames ? colorSum / colorFrames : 0,
        mehrAls2Farben: colorFrames ? over2 / colorFrames : 0,
        flackern: litFrames ? flickerLitFrames / litFrames : 0,
        spruenge: litFrames ? jumpFrames / litFrames : 0,
        zittern: litFrames ? shake / litFrames : 0,
        amAnschlag: litFrames ? stuckFrames / litFrames : 0,
        hoehe: litFrames ? heightAt(0.9) - heightAt(0.1) : 0,
        tempo,
        publikum: litFrames ? audFrames / litFrames : 0,
        aufMusik: flashes ? onMusic / flashes : 0,
        zufall: cover / 400,
        blitzeProMinute: flashes / Math.max(1e-6, minutes) / lasers,
        wechselProMinute: changeTimes.length / Math.max(1e-6, minutes),
        aufTakt: changeTimes.length ? onBar / changeTimes.length : 0,
        kurz: changeTimes.length > 1 ? short / (changeTimes.length - 1) : 0,
        symmetrie: symN ? symSum / symN : 0,
        strobe: frames ? strobeFrames / frames : 0,
    };
}

/** German report lines for a metrics object (optionally next to a "before"). */
export function realismReport(m, before = null) {
    m = { ...m, ...m.tempo }; if (before) before = { ...before, ...before.tempo };
    const pct = x => `${Math.round(x * 100)} %`;
    const row = (label, k, fmt, good) => {
        const now = fmt(m[k]);
        return before ? `  ${label.padEnd(34)} ${fmt(before[k]).padStart(7)} → ${now.padStart(7)}   (${good})` : `  ${label.padEnd(34)} ${now.padStart(7)}   (${good})`;
    };
    return [
        row('Farben gleichzeitig', 'farben', x => x.toFixed(1), 'echt: 1–2 + Weiß'),
        row('Zeit mit mehr als 2 Farben', 'mehrAls2Farben', pct, 'echt: selten'),
        row('Flackern (> 4 Blitze/s, ohne Strobo)', 'flackern', pct, 'Ziel: 0 %'),
        row('Sprünge (> 12° in 1/60 s)', 'spruenge', pct, 'Ziel: fast 0 %'),
        row('Zittern (> 6 Richtungswechsel/s)', 'zittern', pct, 'Ziel: 0 %'),
        row('Strahlen ins Publikum (< 3 m)', 'publikum', pct, 'Ziel: 0 %'),
        row('Blitze auf Kick/Snare/Beat', 'aufMusik', pct, `Zufall wäre ${pct(m.zufall)}`),
        row('Blitze pro Laser und Minute', 'blitzeProMinute', x => x.toFixed(0), 'weniger = ruhiger'),
        row('Look-Wechsel pro Minute', 'wechselProMinute', x => x.toFixed(1), ''),
        row('Wechsel auf der Takt-Eins', 'aufTakt', pct, 'Ziel: 100 %'),
        row('Wechsel nach weniger als 4 Takten', 'kurz', pct, 'weniger = ruhiger'),
        row('Links/rechts symmetrisch', 'symmetrie', pct, 'echt: hoch'),
        row('Strahlen kleben an der unteren Grenze', 'amAnschlag', pct, 'Ziel: wenig'),
        row('Genutzter Höhenbereich', 'hoehe', x => `${Math.round(x)}°`, 'mehr = Bewegung hoch/runter'),
        ...['intro', 'break', 'bridge', 'strophe', 'refrain', 'buildup', 'drop', 'outro'].filter(k => m.tempo[k] !== undefined)
            .map(k => row(`Tempo ${k} (Grad pro Beat)`, k, x => x === undefined ? '–' : x.toFixed(0), 'Drop am schnellsten, Intro am langsamsten')),
    ];
}
