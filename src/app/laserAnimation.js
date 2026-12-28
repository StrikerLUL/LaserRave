// Frame timing state and the zone-aware laser pattern engine.
// Split out of main.js (same code). main.js calls the setup function at the end of this
// file at the spot where this code used to run. Values that several modules change live in ./state.js.

import { CFG } from '../config.js';
import * as THREE from 'three';
import { patternPose, isCustomPattern, findCustomPattern } from '../PatternEditor.js';
import { tierSettings } from '../Performance.js';
import { laserPatternPose, laserPatternOpacity, SNAPPY_PATTERNS } from '../LaserPatterns.js';
import { laserOutputGain } from '../LaserBrightness.js';
import {
    extractDrumHits, hitEnvelope, warpBeat, partLook, laserLevel, laserInShare
} from '../LaserDynamics.js';
import {
    headFrameParams, headSectionIntensity, stepHead, headOpacity, headHue
} from '../MovingHeads.js';
import { appState } from './state.js';
import { _col1, _col2, dummy, sectionLaserHues } from '../main.js';
import { glBloomPass, glComposer, renderer } from './scene.js';
import { SHADOW_MAP_SIZES, setShadowQuality } from './stageEnvironment.js';
import {
    PATTERN_IDS, _dmxCol, applyBeamHaze, laserCoreMaterial, laserObjects, laserTubeMaterial, laserUniforms,
    movingHeadObjects, pushBeam, refreshBeamOccluders, syncCustomPatternAttr
} from './lasers.js';
import { getBeatPhase, getSyncTime } from './playback.js';
import { liveInputActive } from './transport.js';
import { beatState, quantizeMotionRate } from './timeline.js';
import { rigRanks, frameLayers, layeredPose, layerMoves, gateOf, hslOf, syncCueColorAttr, aimOf } from './laserLayers.js';
import { maxDownTilt, clampTiltAboveCrowd, smoothAudio } from '../LaserPhysics.js';
import { LivePart } from '../LiveShow.js';
import { motionPlan, motionAt, freeMotion, choreoCtx, placeLaser, fitTiltAt, PoseGlide } from '../LaserChoreo.js';


const _layOut = { pan: 0, tilt: 0, gate: 1 };
const _layExtras = { strobeOn: false, playing: true };

// ── Frame timing ──────────────────────────────────────────────
// The render loop is driven by renderer.setAnimationLoop(), which fires at the
// display's refresh rate (60 / 120 / 144 Hz …). Every animation below therefore
// has to be scaled by the real elapsed time, otherwise the whole show runs
// 2.4x too fast on a 144 Hz monitor and drifts away from the music.
export const FIXED_STEP = 1 / 60;     // the rate the original constants were tuned for
export const MAX_STEP   = 1 / 15;     // clamp after tab-switch / GC stall (no huge jumps)

/**
 * Frame-rate independent lerp factor.
 * `k` is the smoothing factor that was tuned at 60 fps; this converts it into
 * the equivalent factor for the current frame duration so decays (flash,
 * strobe, camera easing) fade over the same wall-clock time at any refresh rate.
 */
export function fLerp(k, dt = appState.frameDelta) {
    if (k <= 0) return 0;
    if (k >= 1) return 1;
    return 1 - Math.pow(1 - k, dt / FIXED_STEP);
}

const _headOpCtx = {}; // reused input for headOpacity()
export function updateInstancedMovingHeads(t, tAnim, energy, vocals, drums, kick, isPeakDrop, isSilent, buildUp, section) {
    if (!appState.mhBaseIM) return;
    const count = movingHeadObjects.length;
    let colorDirty = false;
    const activeMhIntensity = headSectionIntensity(section, CFG.mhIntensity);
    const hp = headFrameParams({ tAnim, energy, vocals, drums, buildUp, isPeakDrop, mhSpeed: CFG.mhSpeed });
    _headOpCtx.playing = appState.playing; _headOpCtx.isSilent = isSilent; _headOpCtx.vocals = vocals;
    _headOpCtx.drums = drums; _headOpCtx.flashDecay = beatState.flashDecay;
    _headOpCtx.intensity = activeMhIntensity; _headOpCtx.studio = appState.currentMode === 'studio';

    for (let i = 0; i < count; i++) {
        const mh  = movingHeadObjects[i];
        const hs  = mh.headState;
        
        dummy.scale.set(1, 1, 1);

        stepHead(hs, i, hp, kick, energy, beatState.isTransient);
        // blackout (remote, cue, panic, the dark beat before a drop) darkens the heads too
        const mhOp = headOpacity(hs, _headOpCtx) * (1 - appState.preDropBlackoutAmt * 0.97);

        // ── Matrices (always absolute — no accumulation drift) ─────────
        // 1. Base housing (hangs below the truss)
        const ms = appState.mhScale;
        dummy.scale.setScalar(ms);
        dummy.position.copy(mh.pos);
        dummy.rotation.set(0, 0, 0);
        dummy.updateMatrix();
        appState.mhBaseIM.setMatrixAt(i, dummy.matrix);

        // 2. Yoke — pans around Y axis
        dummy.position.set(mh.pos.x, mh.pos.y - 0.05 * ms, mh.pos.z);
        dummy.rotation.set(0, hs.pan, 0);
        dummy.updateMatrix();
        appState.mhYokeIM.setMatrixAt(i, dummy.matrix);

        // 3. Head (cylinder) — tilt pivots around local X after pan
        //    Euler order 'YXZ': first pan around world-Y, then tilt around body-X
        dummy.position.set(mh.pos.x, mh.pos.y - 0.55 * ms, mh.pos.z);
        dummy.rotation.set(hs.tilt, hs.pan, 0, 'YXZ');
        dummy.updateMatrix();
        appState.mhHeadIM.setMatrixAt(i, dummy.matrix);

        // 4. Beam cone (same pivot as head)
        //    Beam geometry shoots along +Z; combined YXZ rotation sweeps it like a real MH.
        //    With tilt > 0 the beam is directed downward (–Y component) → hits the floor correctly.
        dummy.scale.set(1, 1, 1); // the light keeps its size
        dummy.updateMatrix();
        appState.mhCoreIM.setMatrixAt(i, dummy.matrix);
        appState.mhWashIM.setMatrixAt(i, dummy.matrix);

        // ── Colour (avoid new THREE.Color every frame) ────────────────
        if (CFG.theme === 'dynamic') {
            const h = headHue(i, t, kick, sectionLaserHues);
            _col1.setHSL(h / 360, 0.95, 0.42 * mhOp + 0.04);
            _col2.copy(_col1).multiplyScalar(0.18);
        } else {
            const cols = CFG.themes[CFG.theme];
            _col1.set(cols[i % cols.length]);
            _col1.multiplyScalar(mhOp * 0.65 + 0.02);
            _col2.copy(_col1).multiplyScalar(0.2);
        }
        appState.mhCoreIM.setColorAt(i, _col1);
        appState.mhWashIM.setColorAt(i, _col2);
        colorDirty = true;
        if (CFG.dmx && CFG.dmx.enabled) {
            if (CFG.theme === 'dynamic') {
                _dmxCol.setHSL(headHue(i, t, kick, sectionLaserHues) / 360, 0.95, 0.5);
            } else {
                const cols = CFG.themes[CFG.theme];
                _dmxCol.set(cols[i % cols.length]);
            }
            mh.dmxOp = Math.min(1, Math.max(0, mhOp));
            mh.dmxR = _dmxCol.r; mh.dmxG = _dmxCol.g; mh.dmxB = _dmxCol.b;
        }

        if (mhOp > 0.05) {
            pushBeam(mh.pos.x, mh.pos.y - 0.55 * ms, mh.pos.z, hs.tilt, hs.pan, _col1, false);
        }
    }

    appState.mhBaseIM.instanceMatrix.needsUpdate = true;
    appState.mhYokeIM.instanceMatrix.needsUpdate = true;
    appState.mhHeadIM.instanceMatrix.needsUpdate = true;
    appState.mhCoreIM.instanceMatrix.needsUpdate = true;
    appState.mhWashIM.instanceMatrix.needsUpdate = true;
    if (colorDirty) {
        appState.mhCoreIM.instanceColor.needsUpdate = true;
        appState.mhWashIM.instanceColor.needsUpdate = true;
    }
}

// ── Zone-aware choreographic laser pattern engine ─────────────────────────
// Each laser knows its 'zone' (front / side-left / side-right / corner / diagonal)
// and its 'baseYaw' (which way it naturally faces). The pattern engine computes
// a LOCAL pan (around the laser's own Y-axis) and LOCAL tilt (around X), then
// adds the baseYaw so side/corner units always sweep INTO the dancefloor.
//
// Pattern philosophy:
//  fan       – all beams spread into a horizontal fan, staggered by position
//  wave      – travelling sinusoidal ripple from left to right
//  xcross    – beams converge/diverge in pairs, forming X shapes
//  salvo     – lasers lock onto one target point then burst outward together
//  tunnel    – circular sweep giving a 'looking-into-tunnel' feel
//  sidesweep – slow horizontal scan synced to bass
//  strobe    – sharp freeze-frames driven by transient hits
//  scatter   – chaotic high-energy explosion (used during peak drops)

// Reused per-laser inputs/outputs for LaserPatterns.js (no garbage per frame)
const _patCtx = {};
export const laserDyn = { accent: 0, width: 1, gain: 1 }; // smoothed part look (LaserDynamics.partLook)
const _beamCol = new THREE.Color();
const _patOut = { pan: 0, tilt: 0 };
// "Wie echte Laser": the aim follows smoothed band levels (no shake with every
// audio frame), see src/LaserPhysics.js
const _glide = new PoseGlide();
let _look = { id: 0, seg: null, pat: '' };
const _pose = { pan: 0, tilt: 0 };
const _aimAudio = { bass: 0, mid: 0, high: 0, kick: 0, energy: 0 };

const _livePart = new LivePart(); // live input: verse, build-up or drop?
export function updateInstancedLasers(t, tAnim, energy, bass, mid, high, kick, isPeakDrop, isSilent, section, melody, buildUp, skipPattern = false) {
    if (!appState.laserCoreIM) return;
    let colorDirty = false;
    let activeIntensity = CFG.intensity;
    if (section && section.type === 'intro') {
        activeIntensity = CFG.intensity * 0.3;  // was 0.02: intros were almost black
    } else if (section && section.type === 'outro') {
        activeIntensity = CFG.intensity * 0.25;
    } else if (section && section.type === 'drop') {
        activeIntensity = Math.max(activeIntensity, 1.4);
    }
    if (appState.preDropBlackoutAmt > 0) activeIntensity *= 1 - appState.preDropBlackoutAmt * 0.95;
    const count = laserObjects.length;
    // The live pattern decider (and cues / the remote / the pattern editor's
    // "test live") choose the pattern; the analysis section is only the fallback.
    const pat   = (appState.playing && appState.livePatternNow) ? appState.livePatternNow : (section ? section.pattern : 'fan');
    const customDef = isCustomPattern(pat) ? findCustomPattern(appState.customPatterns, pat) : null;
    const customBeatPos = customDef ? getBeatPhase() : 0;
    // Theme patterns (liquid, dna, aurora-flow, …) only exist here in JS, not in
    // the beam shader. They go through the same per-laser attribute as custom
    // patterns, otherwise the shader would draw a plain fan for them.
    // Since Dec 2026 every built-in pattern goes this way too: the JS version
    // snaps all speeds to the beat grid (LaserPatterns.js), the shader one did not.
    const jsOnlyPattern = !customDef && !skipPattern;
    const poseViaAttr = !!customDef || jsOnlyPattern;
    if (poseViaAttr && appState.customPoseBuf.length < count * 3) appState.customPoseBuf = new Float32Array(count * 3);
    const liss  = section ? section.liss      : { xf: 0.5, yf: 0.5, zf: 0.5, xp:0, yp:0, zp:0 };
    const secSpread = section ? section.spreadMod : 1.0;
    const tiltRad   = THREE.MathUtils.degToRad(CFG.tilt ?? 20);

    // Build-up convergence – beams slowly narrow to centre before drop
    const buConverge  = buildUp > 0.45 ? (buildUp - 0.45) * 1.8 : 0;
    const energyBoost = Math.max(0, energy - 0.7) * (isPeakDrop ? 4.5 : 1.5);
    // ── Music dynamics: part look, drum hits, beat push ──────────────
    // Choreography (src/LaserChoreo.js): speed, height and size of the motion
    // from the song's parts and bars. Needs the "Wie echte Laser" height rules.
    const choreo = CFG.laserChoreo !== false && CFG.laserRealistic !== false && !skipPattern;
    const plan = choreo && appState.playing && !liveInputActive ? motionPlan(appState.songMap) : null;
    const motion = plan ? motionAt(plan, Math.max(0, getBeatPhase())) : null;
    if (liveInputActive && appState.playing) _livePart.update(energy, appState.frameDelta, beatState.isDownbeat);
    const look = partLook({ sectionType: motion ? motion.type : liveInputActive ? _livePart.type : (section ? section.type : ''), energy, buildUp, isPeakDrop, playing: appState.playing, isSilent });
    const fl = fLerp(0.06); // ~0.3 s settle
    // "Schub auf dem Beat" slider: 0.4 (default) keeps the push subtle
    const push = Number.isFinite(CFG.laserBeatPush) ? CFG.laserBeatPush : 0.4;
    laserDyn.accent += (look.accent * push - laserDyn.accent) * fl;
    laserDyn.width  += (look.width  - laserDyn.width)  * fl;
    // up at once on the drop, down slowly after it
    laserDyn.gain += (look.gain - laserDyn.gain) * (look.gain > laserDyn.gain ? fLerp(0.35) : fLerp(0.04));
    let kickEnv = 0, snareEnv = 0, hatEnv = 0;
    const drumHits = (appState.playing && appState.songMap && !liveInputActive) ? extractDrumHits(appState.songMap, CFG.laserSensitivity ?? 0.35) : null;
    if (drumHits) {
        const st = getSyncTime();
        kickEnv  = hitEnvelope(drumHits.kick,  st, 0.11, 0.01, drumHits.kickStrength);
        snareEnv = hitEnvelope(drumHits.snare, st, 0.13, 0.01, drumHits.snareStrength);
        hatEnv   = hitEnvelope(drumHits.hat,   st, 0.05, 0.01, drumHits.hatStrength);
    } else if (appState.playing) {
        kickEnv = beatState.flashDecay; // live input: beat flash stands in for the kick
    }
    // "laser" cues: own look per laser / group (src/LaserLayers.js). A global
    // strobe cue still wins over the groups' patterns and gates.
    const layers = skipPattern ? null : frameLayers(drumHits);
    const globalStrobe = pat === 'strobe' && !!appState.forcedPatternNow;
    _layExtras.strobeOn = beatState.strobeOn; _layExtras.playing = appState.playing;
    const punchScale = (Number.isFinite(CFG.laserPunch) ? CFG.laserPunch : 0.6) / 0.6; // "Reaktion auf Schläge"
    const opLevel = laserLevel({ ...look, punch: look.punch * punchScale }, { kick: kickEnv, snare: snareEnv, intensity: CFG.intensity });
    laserDyn.opLevel = opLevel; laserDyn.kick = kickEnv; laserDyn.snare = snareEnv;
    const mbRaw = (appState.playing && appState.songMap) ? appState.dynamicBeatPhase : tAnim * 8 / (Math.PI * 2);
    const mb = warpBeat(mbRaw, laserDyn.accent);

    const sp = CFG.spread * secSpread * (1 + buildUp * 0.6 + energyBoost) * (1 - buConverge * 0.55) * laserDyn.width;

    // Shared salvo target: all lasers converge on a slowly orbiting point,
    // then the drop explodes them outward again.
    const salvoT   = tAnim * 0.18 + liss.xp;
    const salvoX   = Math.sin(salvoT) * 0.45 + kick * 0.3;      // local tilt target
    const salvoZ   = Math.cos(salvoT * 0.7) * 0.3;              // local pan target

    // Tunnel: shared angular phase around Z, per-laser offset by wallNorm position
    const tunnelOmega = tAnim * (0.4 + energy * 0.6) * CFG.mhSpeed;

    const energyChaosBase = energy > 0.80 ? (energy - 0.80) * 5.0 * (isPeakDrop ? 3.0 : 0.6) : 0;
    const activity = isPeakDrop ? (0.4 + kick * 0.6) : kick;

    // Update GPU shader uniforms so the laser vertex and fragment shaders get real values!
    laserUniforms.uTime.value = tAnim;
    laserUniforms.uBass.value = bass;
    laserUniforms.uMid.value = mid;
    laserUniforms.uHigh.value = high;
    laserUniforms.uKick.value = kick;
    laserUniforms.uEnergy.value = energy;
    laserUniforms.uBuildUp.value = buildUp;
    laserUniforms.uSpread.value = CFG.spread * secSpread;
    laserUniforms.uTilt.value = THREE.MathUtils.degToRad(CFG.tilt ?? 20);
    laserUniforms.uIsPeakDrop.value = isPeakDrop ? 1.0 : 0.0;
    laserUniforms.uIsSilent.value = isSilent ? 1.0 : 0.0;
    laserUniforms.uPattern.value = PATTERN_IDS[pat] ?? 0;
    laserUniforms.uSalvoX.value = salvoX;
    laserUniforms.uSalvoZ.value = salvoZ;
    laserUniforms.uTunnelOmega.value = tunnelOmega;
    const transient = high > 0.8 ? (high - 0.8) * 5.0 : 0.0;
    laserUniforms.uMelody.value = melody;
    laserUniforms.uTransient.value = transient;
    laserUniforms.uPlaying.value = appState.playing ? 1.0 : 0.0;
    laserUniforms.uEnergyChaosBase.value = CFG.laserRealistic !== false ? 0 : energyChaosBase;
    laserUniforms.uActivity.value = activity;
    laserUniforms.uVariationPhase.value = appState.variationPhase;
    laserUniforms.uIntensity.value = activeIntensity;
    laserUniforms.uOpLevel.value = opLevel;
    laserUniforms.uBlackout.value = appState.preDropBlackoutAmt * 0.95;
    laserUniforms.uFlashDecay.value = beatState.flashDecay;
    laserUniforms.uStrobeOn.value = beatState.strobeOn ? 1.0 : 0.0;
    laserUniforms.uIsStudioMode.value = (appState.currentMode === 'studio') ? 1.0 : 0.0;
    laserUniforms.uIsDynamicTheme.value = (CFG.theme === 'dynamic') ? 1.0 : 0.0;
    laserUniforms.uLissXf.value = liss.xf;
    laserUniforms.uLissYf.value = liss.yf;
    laserUniforms.uLissZf.value = liss.zf;
    laserUniforms.uLissXp.value = liss.xp;
    laserUniforms.uLissYp.value = liss.yp;
    laserUniforms.uLissZp.value = liss.zp;
    laserUniforms.uLaserCount.value = count;
    laserUniforms.uBrightness.value = laserOutputGain({
        brightness: CFG.laserBrightness, autoLimit: CFG.laserAutoLimit,
        beamCount: count * (CFG.beamsPerLaser || 1),
    }) * laserDyn.gain;

    applyBeamHaze();
    if (appState.occludersDirty || (++appState._occFrame % 180) === 0) refreshBeamOccluders();
    // Sync the cloned uniforms to the actual materials so the shaders get them
    [laserCoreMaterial, laserTubeMaterial, appState.laserSpotsMaterial].forEach(mat => {
        if (mat && mat.uniforms) {
            for (const key in laserUniforms) {
                if (mat.uniforms[key]) {
                    mat.uniforms[key].value = laserUniforms[key].value;
                }
            }
        }
    });

    _patCtx.tAnim = tAnim; _patCtx.sp = sp; _patCtx.tiltRad = tiltRad; _patCtx.buConverge = buConverge;
    const realistic = CFG.laserRealistic !== false;
    _patCtx.realistic = realistic;
    if (realistic) {
        smoothAudio(_aimAudio, { bass, mid, high, kick, energy }, fLerp(0.09));
        _patCtx.bass = _aimAudio.bass; _patCtx.mid = _aimAudio.mid; _patCtx.high = _aimAudio.high; _patCtx.kick = _aimAudio.kick;
        _patCtx.energy = _aimAudio.energy;
    } else {
        _patCtx.bass = bass; _patCtx.mid = mid; _patCtx.high = high; _patCtx.kick = kick;
        _patCtx.energy = energy;
    } _patCtx.buildUp = buildUp; _patCtx.isPeakDrop = isPeakDrop;
    _patCtx.salvoX = salvoX; _patCtx.salvoZ = salvoZ; _patCtx.tunnelOmega = tunnelOmega;
    _patCtx.laserCount = CFG.laserCount;
    _patCtx.beat = getBeatPhase(); // beat-locked patterns follow the grid directly
    _patCtx.mb = mb;                // musical time for the classic patterns
    const snappy = SNAPPY_PATTERNS.has(pat);
    let move = null, ranks = null, heightTrim = 0, glideSec = 0.5, songT = 0;
    if (choreo) {
        const rate = plan ? quantizeMotionRate(CFG.speed || 1) : 1; // speed slider: half / double, always on the grid
        move = motion || freeMotion(mbRaw, getBeatPhase(), { isPeakDrop, energy: _aimAudio.energy, buildUp, part: liveInputActive ? _livePart : null });
        if (rate !== 1) { move.beat *= rate; }
        choreoCtx(_patCtx, move, {
            mb: plan ? warpBeat(move.mb * rate, laserDyn.accent * move.push) : mb,
            spread: CFG.spread, bass: _aimAudio.bass, mid: _aimAudio.mid, high: _aimAudio.high, kick: _aimAudio.kick, energy: _aimAudio.energy,
        });
        _patCtx.laserCount = count;
        ranks = rigRanks();
        heightTrim = ((CFG.tilt ?? 30) - 30) * 0.5 * Math.PI / 180; // tilt slider: 30° = as choreographed
        songT = plan ? getSyncTime() : appState.t / 0.6;
        const beatSec = appState.songMap && appState.songMap.bpm ? 60 / appState.songMap.bpm : 0.5;
        glideSec = globalStrobe ? 0.03 : move.glideBeats * beatSec;
        if (_look.seg !== move.seg || _look.pat !== pat) _look = { id: _look.id + 1, seg: move.seg, pat };
        _glide.frame(count, songT);
    }

    for (let i = 0; i < count; i++) {
        const l    = laserObjects[i];
        const zone = l.zone     || 'front';
        const wn   = l.wallNorm ?? (i / Math.max(count - 1, 1)); // 0..1 position along truss
        const norm2 = wn * 2 - 1;                             // -1..1
        const iPhase = (i % 2 === 0) ? 1 : -1;
        const phaseOff = wn * Math.PI * 2;                    // per-laser unique phase
        const freqBias = appState.playing ? melody : 0;

        // Per-laser Lissajous modifier (micro-variation by section)
        const vOff = appState.variationPhase * 0.6283;
        const lSeed = liss.xp + i * 0.7391 + vOff;
        const vMod  = 1 + appState.variationPhase * 0.09;
        const lxf = (liss.xf + (lSeed % 0.12))          * vMod;
        const lyf = (liss.yf + ((lSeed * 1.618) % 0.10)) * (2 - vMod);
        const lzf = (liss.zf + ((lSeed * 2.718) % 0.14)) * vMod;
        const lxp = liss.xp + phaseOff + vOff;
        const lyp = liss.yp + phaseOff * 0.7;
        const lzp = liss.zp + phaseOff * 1.3 + vOff * 0.5;
        _patCtx.i = i; _patCtx.wn = wn; _patCtx.norm2 = norm2; _patCtx.iPhase = iPhase;
        _patCtx.phaseOff = phaseOff; _patCtx.vOff = vOff; _patCtx.freqBias = freqBias;
        _patCtx.lxf = lxf; _patCtx.lyf = lyf; _patCtx.lzf = lzf;
        _patCtx.lxp = lxp; _patCtx.lyp = lyp; _patCtx.lzp = lzp;

        // ── LOCAL pan / tilt in the laser's own reference frame ────────
        // localTilt > 0 = beam aims downward (into floor/crowd)
        // localPan  > 0 = beam swings left when viewed from behind the laser
        let localTilt = 0, localPan = 0, mirrored = false;
        if (choreo) mirrored = placeLaser(_patCtx, pat, ranks[i], count, Number.isFinite(wn) ? wn : 0.5, zone);

        const lay = layers ? layers.layer[i] : null;
        const layPose = !!lay && !globalStrobe && layerMoves(lay);
        if (!skipPattern) {
            if (layPose) {
                layeredPose(lay, pat, i, layers.rank[i], layers.size[i], _patCtx, _layOut, _layExtras);
                localPan = _layOut.pan;
                localTilt = _layOut.tilt;
            } else if (customDef) {
                const pose = patternPose(customDef, i, count, tAnim, { bass, mid, beatPos: customBeatPos });
                localPan = pose.pan;
                localTilt = choreo ? pose.tilt : tiltRad + pose.tilt;
                mirrored = false; // drawn by hand: played as it is
                appState.customPoseBuf[i * 3] = pose.gate;
            } else {
                laserPatternPose(pat, _patCtx, _patOut);
                localPan = mirrored ? -_patOut.pan : _patOut.pan;
                localTilt = _patOut.tilt;
            }

            if (lay) {
                if (lay.tilt) localTilt += lay.tilt;
                if (lay.pan) localPan += lay.pan;
                if (lay.aim) localTilt += aimOf(layers, i);
            }

            // ── Drum accents: kick dips the beams, snare kicks them apart,
            //    hi-hats add a tiny shimmer ─────────────────────────────
            if (CFG.laserDrumMoves !== false) {
                if (kickEnv > 0.01)  localTilt += kickEnv * 0.04 * sp;
                if (snareEnv > 0.01) localPan  += (choreo ? _patCtx.iPhase * (ranks[i] * 2 < count ? 1 : -1) : iPhase) * snareEnv * 0.06 * sp;
                if (hatEnv > 0.02 && !choreo) localPan  += Math.sin(i * 12.9898) * hatEnv * 0.012;
            }

            // Real shows keep the beams above the audience's heads (no
            // audience scanning): bend the aim before it comes down into the crowd.
            if (choreo) {
                const y = l.pos ? l.pos.y : 15;
                _pose.pan = localPan;
                _pose.tilt = fitTiltAt(move.height + heightTrim, localTilt - move.split * _patCtx.iPhase, y);
                _glide.apply(i, _look.id, lay, _pose, songT, glideSec);
                localPan = _pose.pan;
                localTilt = Math.min(_pose.tilt, maxDownTilt(y));
            } else if (realistic) localTilt = clampTiltAboveCrowd(localTilt, maxDownTilt(l.pos ? l.pos.y : 15));

            if (poseViaAttr) {
                appState.customPoseBuf[i * 3 + 1] = localPan;
                appState.customPoseBuf[i * 3 + 2] = localTilt;
            }

            // ── Peak-drop chaos overlay – adds controlled jitter at climax ──
            if (energyChaosBase > 0 && !realistic) {
                localPan  += Math.sin(tAnim * 45 + i * 2.1) * 0.8 * energyChaosBase * activity;
                localTilt += Math.cos(tAnim * 53 + i * 2.7) * 0.5 * energyChaosBase * activity;
            }

            // ── Convert local pan/tilt to world Euler (YXZ order) ──────────
            // baseYaw rotates the entire laser to face the dancefloor
            // (front = 0, side-left = +π/2, side-right = -π/2, corners = atan2)
            const yaw = (l.baseYaw || 0) + localPan;
            const pitchX = localTilt;   // tilt rotates the beam down toward the floor

            // Lerp speed: faster on beat, slower during silences
            let ls = 0.055
                   + (freqBias || 0) * 0.08
                   + (beatState.isBeat ? 0.18 : 0)
                   + (energy > 0.78 ? 0.2 * kick : 0);
            if (snappy) ls = Math.max(ls, 0.45); // beat patterns jump on the kick, don't blur them
            ls = Math.min(ls, 0.92);

            if (choreo) {
                // the beam as drawn: light on the crowd and DMX follow it without lag
                l.rot.x = pitchX; l.rot.y = yaw; l.rot.z = 0;
            } else if (section && section.type === 'buildup') {
                // Focus on DJ booth: (0, 1.2, -20)
                const targetX = 0;
                const targetY = 1.2;
                const targetZ = -20;
                const dx = targetX - l.pos.x;
                const dy = targetY - l.pos.y;
                const dz = targetZ - l.pos.z;
                const dXZ = Math.sqrt(dx * dx + dz * dz);
                
                let buildupYaw = Math.atan2(dx, dz);
                let buildupPitch = -Math.atan2(dy, dXZ);

                // Add dynamic organic vibration wobble
                const wobbleSpeed = tAnim * 4.0 + i * 0.1;
                buildupYaw += Math.sin(wobbleSpeed) * 0.03 * (0.2 + energy * 0.8);
                buildupPitch += Math.cos(wobbleSpeed * 1.3) * 0.02 * (0.2 + energy * 0.8);

                l.rot.x = THREE.MathUtils.lerp(l.rot.x, buildupPitch, 0.08);
                l.rot.y = THREE.MathUtils.lerp(l.rot.y, buildupYaw, 0.08);
                l.rot.z = 0;
            } else {
                l.rot.x = THREE.MathUtils.lerp(l.rot.x, pitchX, ls);
                l.rot.y = THREE.MathUtils.lerp(l.rot.y, yaw,    ls);
                l.rot.z = 0; // unused for zone-aware system
            }
        }

        // ── Opacity ─────────────────────────────────────────────────────
        let patternOpMod = 1.0;
        if (!skipPattern && !isSilent) {
            let layGate = null;
            if (layPose) {
                patternOpMod = _layOut.gate;
            } else if (customDef) {
                patternOpMod = appState.customPoseBuf[i * 3];
            } else {
                _patCtx.strobeOn = beatState.strobeOn;
                _patCtx.playing = appState.playing;
                patternOpMod = laserPatternOpacity(pat, _patCtx);
            }
            if (lay && !globalStrobe) layGate = gateOf(layers, i);
            if (layGate !== null) patternOpMod *= layGate;
            // calm parts use only every 2nd / 3rd laser, the drop all of them;
            // lasers a laser cue steers explicitly are left as the cue says
            else if (!layPose && CFG.laserCalmShare !== false && !laserInShare(i, look.share)) patternOpMod = 0;
        }

        if (jsOnlyPattern || (lay && poseViaAttr && !skipPattern)) appState.customPoseBuf[i * 3] = Math.max(0, Math.min(1, patternOpMod));
        let op = isSilent
            ? ((!appState.playing && isSilent) ? 0.3 : 0.0) // Keep minimum visibility of 0.3 if idle so the app doesn't look black
            : patternOpMod * (appState.playing ? opLevel : Math.min(1, 0.85 * activeIntensity));
        
        if (appState.currentMode === 'studio') op = Math.max(op, 0.5);
        // Blackout on the last beat before a drop, so the drop hits harder
        if (appState.preDropBlackoutAmt > 0) op *= 1 - appState.preDropBlackoutAmt * 0.95;

        // ── Matrices (always absolute – no accumulation) ─────────────────
        // Body: just sits at position, no rotation
        dummy.position.copy(l.pos);
        dummy.rotation.set(0, 0, 0);
        dummy.scale.setScalar(appState.laserBodyScale);
        dummy.updateMatrix();
        appState.laserBodyIM.setMatrixAt(i, dummy.matrix);
        dummy.scale.set(1, 1, 1);

        // Beam: position + YXZ euler (handled on GPU shader)
        dummy.rotation.set(0, 0, 0);
        dummy.updateMatrix();
        appState.laserCoreIM.setMatrixAt(i, dummy.matrix);
        appState.laserTubeIM.setMatrixAt(i, dummy.matrix);

        // ── Colour ──────────────────────────────────────────────────────
        const layHsl = lay ? hslOf(layers, i) : null;
        if (layHsl) {
            _col1.setHSL(layHsl[0], layHsl[1], layHsl[2] * (op * 0.9 + 0.04));
            _col2.copy(_col1).multiplyScalar(0.3);
        } else if (CFG.theme === 'dynamic') {
            const h = (sectionLaserHues[i] ?? (i * 360 / count)) % 360;
            _col1.setHSL(h / 360, 0.85, 0.5 * op + 0.02);
            _col2.copy(_col1).multiplyScalar(0.3);
        } else {
            const cols = CFG.themes[CFG.theme];
            _col1.set(cols[i % cols.length]);
            _col1.multiplyScalar(op * 0.9 + 0.02);
            _col2.copy(_col1).multiplyScalar(0.3);
        }
        appState.laserCoreIM.setColorAt(i, _col1);
        appState.laserTubeIM.setColorAt(i, _col2);
        colorDirty = true;
        if (CFG.dmx && CFG.dmx.enabled) {
            // Full-brightness colour + separate dimmer, the way DMX fixtures want it
            if (layHsl) {
                _dmxCol.setHSL(layHsl[0], layHsl[1], Math.min(0.5, layHsl[2]));
            } else if (CFG.theme === 'dynamic') {
                _dmxCol.setHSL(((sectionLaserHues[i] ?? (i * 360 / count)) % 360) / 360, 0.85, 0.5);
            } else {
                const cols = CFG.themes[CFG.theme];
                _dmxCol.set(cols[i % cols.length]);
            }
            l.dmxOp = Math.min(1, Math.max(0, op));
            l.dmxR = _dmxCol.r; l.dmxG = _dmxCol.g; l.dmxB = _dmxCol.b;
        }

        if (op > 0.05) {
            // the light the beam throws on crowd / rain follows the brightness slider too
            _beamCol.copy(_col1).multiplyScalar(laserUniforms.uBrightness.value);
            pushBeam(l.pos.x, l.pos.y, l.pos.z, l.rot.x, l.rot.y, _beamCol, true);
        }
    }

    if (!skipPattern) syncCustomPatternAttr(poseViaAttr ? count : 0);
    syncCueColorAttr(layers);

    appState.laserBodyIM.instanceMatrix.needsUpdate = true;
    appState.laserCoreIM.instanceMatrix.needsUpdate = true;
    appState.laserTubeIM.instanceMatrix.needsUpdate = true;
    if (colorDirty && appState.laserCoreIM.instanceColor) appState.laserCoreIM.instanceColor.needsUpdate = true;
    if (colorDirty && appState.laserTubeIM.instanceColor) appState.laserTubeIM.instanceColor.needsUpdate = true;
}

// ── Dynamic FPS LOD State ─────────────
let recentFPS = [];
export let currentLODLevel = 0; // 0 = High, 1 = Medium, 2 = Low
let lodCheckTimer = 0;
let lodShadowDwell = 0;              // seconds since the last shadow on/off switch
const LOD_SHADOW_DWELL_S = 6;        // minimum settle time before switching again

// Applies the chosen performance tier: shadows (via LOD level), render
// resolution, bloom, and for fixed tiers also lens flares and the crowd.
let appliedPixelRatio = 0;
export let appliedTier = '';
export function applyPerformanceTier(tierChanged) {
    const tier = CFG.performanceTier || 'auto';
    const st = tierSettings(tier, typeof devicePixelRatio !== 'undefined' ? devicePixelRatio : 1, currentLODLevel);
    if (st.fixed) currentLODLevel = st.lod;
    setShadowQuality(st.lod);
    if (renderer && renderer.getSize && Math.abs(st.pixelRatio - appliedPixelRatio) > 0.01) {
        appliedPixelRatio = st.pixelRatio;
        renderer.setPixelRatio(st.pixelRatio);
        const size = renderer.getSize(new THREE.Vector2());
        renderer.setSize(size.x, size.y, false);
        if (glComposer) {
            if (glComposer.setPixelRatio) glComposer.setPixelRatio(st.pixelRatio);
            glComposer.setSize(size.x, size.y);
        }
    }
    if (glBloomPass) glBloomPass.enabled = st.bloom;
    laserUniforms.uFogClouds.value = st.fogClouds ? 1 : 0;
    // Only touch the user's flare/crowd switches when they pick a fixed tier.
    if (tierChanged && st.fixed) {
        const setBox = (id, on) => {
            const el = document.getElementById(id);
            if (el && el.checked !== on) { el.checked = on; el.dispatchEvent(new Event('change')); }
        };
        setBox('param-fx-flare', st.flares);
        setBox('param-livecrowd', st.crowd);
    }
    appliedTier = tier;
}

/**
 * Video export: full quality however slow the computer is (the automatic tier
 * used to lower shadows and resolution in the middle of the file). Off: the
 * chosen tier again.
 */
export function exportQuality(on) {
    if (on) {
        setShadowQuality(0);
        if (glBloomPass) glBloomPass.enabled = true;
        laserUniforms.uFogClouds.value = 1;
        return;
    }
    recentFPS = [];
    lodCheckTimer = 0;
    appliedPixelRatio = 0;
    applyPerformanceTier(false);
}

export function updateDynamicLOD(dt) {
    if (!dt || dt === 0) return;
    const fps = 1 / dt;
    recentFPS.push(fps);
    if (recentFPS.length > 60) recentFPS.shift(); // 60 frames average

    lodShadowDwell += dt;
    lodCheckTimer += dt;
    if (lodCheckTimer > 1.0) { // Check every 1 second
        let avgFPS = recentFPS.reduce((a, b) => a + b, 0) / recentFPS.length;
        
        let newLOD = currentLODLevel;
        if (avgFPS < 35) {
            newLOD = Math.min(2, currentLODLevel + 1); // Downgrade
        } else if (avgFPS > 55) {
            newLOD = Math.max(0, currentLODLevel - 1); // Upgrade
        }
        
        // Turning shadows on or off invalidates every material's shader program,
        // so a level change that crosses that boundary has to settle before the
        // next one is allowed. Without this the renderer thrashes recompiles
        // right around the 35/55 fps thresholds.
        const crossesShadowBoundary =
            (SHADOW_MAP_SIZES[newLOD] > 0) !== (SHADOW_MAP_SIZES[currentLODLevel] > 0);
        if (crossesShadowBoundary && lodShadowDwell < LOD_SHADOW_DWELL_S) {
            newLOD = currentLODLevel;
        }

        if (newLOD !== currentLODLevel) {
            currentLODLevel = newLOD;
            if (crossesShadowBoundary) lodShadowDwell = 0;
            applyPerformanceTier(false);
        }
        lodCheckTimer = 0;
    }
}

export function setupLaserAnimation() {
    appState.frameDelta = FIXED_STEP; // seconds since the previous frame
}
