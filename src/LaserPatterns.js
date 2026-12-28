// Per-laser aim for every built-in pattern, in the laser's own frame.
// Moved out of main.js unchanged: the formulas are the same ones the beam
// shader uses, and the result feeds DMX, the beam hit points and theme patterns.
//
// ctx is one reused object (no allocation per laser and frame); out gets
// { pan, tilt } in radians. localTilt > 0 aims down, localPan > 0 swings left.

const lerp = (a, b, t) => a + (b - a) * t;
const TAU = Math.PI * 2;

// ── Musical time ─────────────────────────────────────────────────────────────
// The patterns were written as sin(tAnim * c) with tAnim = beats * 2π / 8, so a
// sweep could take e.g. 29 beats and never lined up with a bar. Every speed c
// is now snapped to the nearest musical value (1/32 … 4 cycles per beat), so
// each movement lasts exactly 1/4, 1/2, 1, 2, 4 … beats and turns on the beat.
// mb = beat position (already scaled by the motion rate, warped so motion
// pushes on the beat, see warpBeat in LaserDynamics.js).

/** Nearest power of two (1/32 … 4), 0 for 0. */
export function snapCyclesPerBeat(x) {
    if (!(x > 0)) return 0;
    const e = Math.round(Math.log2(x));
    return Math.pow(2, Math.max(-5, Math.min(2, e)));
}
// Speed window and direction of the current song part (src/LaserChoreo.js),
// set from ctx at the start of a pose / gate call; without one: no limits.
let _lo = 0, _hi = Infinity, _dir = 1;
function setWindow(ctx) {
    _lo = ctx.cycLo > 0 ? ctx.cycLo : 0;
    _hi = ctx.cycHi > 0 ? ctx.cycHi : Infinity;
    _dir = ctx.dir === -1 ? -1 : 1;
}
/** Angle for an old "tAnim * c" term, snapped to the beat grid. */
function A(mb, c) { return _dir * TAU * mb * Math.max(_lo, Math.min(_hi, snapCyclesPerBeat(c / 8))); }
/** Linear position for an old "(tAnim * c) % 1" term, snapped to the beat grid. */
function L(mb, c) { return mb * Math.min(_hi * 2, snapCyclesPerBeat(c * TAU / 8)); }

/** Patterns that move on the beat grid (ctx.beat). They snap, so they need fast following. */
export const BEAT_PATTERNS = [
    'kick-snap', 'bounce', 'mirror-sweep', 'pingpong', 'spiral-out', 'cascade', 'crown', 'ladder',
    'figure8', 'shutter', 'rain', 'scissors', 'wave-gate', 'heartbeat', 'helix', 'random-hits',
];
/** Patterns whose beams should follow their target quickly (no smoothing blur on snaps). */
export const SNAPPY_PATTERNS = new Set(['kick-snap', 'pingpong', 'cascade', 'crown', 'ladder', 'scissors', 'heartbeat', 'random-hits', 'bounce', 'rain', 'spiral-out']);

const BEAT_SHAPES = [1, 0.35, 0.8, -0.6];
// fast start, soft landing: the jump happens right on the beat
const snapEase = f => { const x = Math.min(1, Math.max(0, f) * 3.5); return 1 - (1 - x) * (1 - x) * (1 - x); };
// quick attack over a tenth of a beat: opens fast, but as a sweep, not in one frame
const attack = f => { const x = Math.min(1, Math.max(0, f) * 10); return x * x * (3 - 2 * x); };
const smoothEase = f => { const x = Math.min(1, Math.max(0, f)); return x * x * (3 - 2 * x); };
// deterministic 0..1 noise from an integer
function hash(n) { const x = Math.sin(n * 127.1 + 311.7) * 43758.5453; return x - Math.floor(x); }

/** All pattern names this module knows (the switch below). */
export const LASER_PATTERNS = [
    'fan',
    'wave',
    'xcross',
    'salvo',
    'tunnel',
    'sidesweep',
    'vortex',
    'strobe',
    'scatter',
    'liquid',
    'dna',
    'cybertron-scan',
    'supernova',
    'quasar-spin',
    'radioactive',
    'ocean-wave',
    'aurora-flow',
    'toxic-spill',
    'sine',
    'chase',
    'chase-fast',
    'zigzag',
    'sparkle',
    'pulse',
    'starburst',
    'flame',
    'eclipse',
    'glacier',
    'hexagon',
    'blood-sweep',
    'starlight',
    // figures several lasers draw together
    'cone',
    'tube',
    'grid',
    'wave-carpet',
    // beat-locked (follow the beat grid directly)
    ...BEAT_PATTERNS,
];

export function laserPatternPose(pat, ctx, out) {
    const {
        i, wn, norm2, iPhase, phaseOff, vOff, freqBias,
        lxf, lyf, lzf, lxp, lyp, lzp,
        tAnim, sp, tiltRad, buConverge,
        bass, mid, high, kick, energy, buildUp, isPeakDrop,
        salvoX, salvoZ, tunnelOmega, laserCount,
    } = ctx;
    setWindow(ctx);
    const beat = Number.isFinite(ctx.beat) ? ctx.beat : tAnim;
    // musical time: every speed below snaps to 1/32 … 4 cycles per beat (see A / L)
    const mb = Number.isFinite(ctx.mb) ? ctx.mb : tAnim * 8 / TAU;
    let localTilt = 0, localPan = 0;

    switch (pat) {
        // ─── FAN: classic horizontal fan ordered by truss position ───
        case 'fan': {
            // Primary spread: pan across zone width, staggered by position
            const fanSpeed = A(mb, lxf * 0.55);
            localPan  = norm2 * 0.7 * sp * (1 - buConverge * 0.6)
                       + Math.sin(fanSpeed + lxp) * 0.18 * sp * (1 - buConverge)
                       + mid * 0.25 * iPhase;
            // Tilt: gently nod up/down following bass beats
            localTilt = tiltRad + 0.12 * sp
                       + Math.sin(A(mb, lyf * 0.4) + lyp) * 0.15 * sp
                       + bass * 0.22 * (1 + buildUp);
            break;
        }
        // ─── WAVE: travelling left→right ripple ─────────────────────
        case 'wave': {
            const travelPhase = A(mb, lxf * 0.9) - wn * Math.PI * 3.5;
            localPan  = Math.sin(travelPhase) * 0.75 * sp
                       + mid * 0.2 * norm2;
            localTilt = tiltRad
                       + Math.cos(A(mb, lyf * 0.5) + lyp) * 0.22 * sp
                       + high * 0.18;
            break;
        }
        // ─── XCROSS: pairs converge & cross, forming X ──────────────
        case 'xcross': {
            // Odd lasers sweep one way, even sweeps other, they cross at centre
            const xSpeed = A(mb, lxf * 0.65);
            localPan  = iPhase * Math.abs(Math.sin(xSpeed + lxp)) * 0.9 * sp * (1 - buConverge * 0.7)
                       + kick * norm2 * 0.6;
            localTilt = tiltRad + 0.1
                       + Math.cos(A(mb, lyf * 0.3) + lyp) * 0.12 * sp;
            break;
        }
        // ─── SALVO: all lock on one point, then burst outward ────────
        case 'salvo': {
            // During build-up: converge strongly
            // After drop: burst outward (norm2 * fan)
            const converge = Math.max(buConverge, 0.35 + energy * 0.4);
            localTilt = lerp(
                tiltRad + norm2 * 0.4 * sp,  // burst
                tiltRad + salvoX,             // converge
                converge
            );
            localPan  = lerp(
                norm2 * 0.8 * sp,             // burst fan
                salvoZ,                        // converge
                converge
            );
            break;
        }
        // ─── TUNNEL: circular sweep — looks like flying into a tunnel ─
        case 'tunnel': {
            const angle = tunnelOmega + wn * Math.PI * 2;
            const radius = 0.4 * sp * (1 - buConverge * 0.5);
            localPan  = Math.sin(angle) * radius;
            localTilt = tiltRad + (1 - Math.cos(angle)) * radius * 0.5 + 0.1;
            break;
        }
        // ─── SIDESWEEP: slow scan across dance floor ─────────────────
        case 'sidesweep': {
            const sweep = Math.sin(A(mb, lzf * 0.5) + lzp + wn * 0.8) * 0.85 * sp;
            localPan  = sweep + bass * iPhase * 0.35;
            localTilt = tiltRad + Math.sin(A(mb, lyf * 0.25) + lyp) * 0.15 * sp;
            break;
        }
        // ─── VORTEX: Spinning motion for synthwave theme / spiral effect ─
        case 'vortex': {
            const vortexSpeed = A(mb, 2.0);
            const radius = 0.5 * sp;
            // Creates a spinning circle that spirals slightly with frequency
            localPan  = Math.sin(vortexSpeed + phaseOff) * radius * (1 + bass * 0.5) + norm2 * 0.3;
            localTilt = tiltRad + Math.cos(vortexSpeed + phaseOff) * radius * (1 + mid * 0.5);
            // Add subtle energy-reactive shake
            if (energy > 0.6 && !ctx.realistic) {
                localPan += (Math.random() - 0.5) * energy * 0.1;
                localTilt += (Math.random() - 0.5) * energy * 0.1;
            }
            break;
        }
        // ─── STROBE: static positions with hard flicker ──────────────
        case 'strobe': {
            const strobeVar = isPeakDrop ? Math.floor(L(mb, 8)) : 0;
            localPan  = Math.sin(lxp + vOff + strobeVar * 2.1) * norm2 * (isPeakDrop ? 1.3 : 0.6) * sp;
            localTilt = tiltRad + Math.cos(lzp + wn * Math.PI + vOff + strobeVar * 1.7) * (isPeakDrop ? 0.7 : 0.35) * sp;
            break;
        }
        // ─── SCATTER: chaos – used during peak drops ─────────────────
        case 'scatter': {
            const scatterSpeed = isPeakDrop ? 4.5 : 1.4;
            const scatterWarp = isPeakDrop ? 2.5 : 1.0;
            localPan  = Math.sin(A(mb, lxf * scatterSpeed) + lxp) * 1.2 * sp * scatterWarp
                       + Math.cos(A(mb, lyf * scatterSpeed * 0.8) + lyp) * 0.6 * sp * scatterWarp
                       + freqBias * 0.6 * iPhase;
            localTilt = tiltRad
                       + Math.sin(A(mb, lzf * scatterSpeed * 0.9) + lzp) * 0.9 * sp * scatterWarp;
            break;
        }
        // ─── LIQUID: Fluid, overlapping sine waves for Ocean theme ───
        case 'liquid': {
            const liquidSpeed = A(mb, 0.8);
            const wave1 = Math.sin(liquidSpeed + wn * Math.PI * 2.0);
            const wave2 = Math.cos(liquidSpeed + phaseOff * 0.5);
            localPan = (wave1 * 0.6 + wave2 * 0.4) * sp;
            localTilt = tiltRad + (Math.sin(liquidSpeed * 0.5 + phaseOff) * 0.3) * sp + (mid * 0.1);
            break;
        }
        // ─── DNA: Double Helix for neoncity theme ────────────────────
        case 'dna': {
            const strand = i % 2 === 0 ? 1 : -1;
            const dnaPhase = A(mb, lxf * 1.5) + wn * Math.PI * 6.0;
            localPan  = Math.sin(dnaPhase) * 0.6 * sp * strand + mid * 0.1;
            localTilt = tiltRad + Math.cos(dnaPhase) * 0.4 * sp * strand + bass * 0.2;
            break;
        }
        // ─── CYBERTRON-SCAN: Grid scanning effect for cybertron theme ───
        case 'cybertron-scan': {
            const scanSpeed = A(mb, 2.0);
            const scanWidth = 0.6 * sp;
            const sweep = Math.sin(scanSpeed + wn * Math.PI) * scanWidth;
            localPan = sweep;
            localTilt = tiltRad + Math.cos(scanSpeed * 2 + wn * Math.PI) * 0.2 * sp * (1 + bass * 0.4);
            break;
        }
        // ─── SUPERNOVA: Cosmic expanding/contracting effect ──────────
        case 'supernova': {
            const novaSpeed = A(mb, 2.5);
            const expandRadius = 0.3 + Math.sin(novaSpeed * 0.5) * 0.7; // Breathing expansion
            const angle = novaSpeed + (i / laserCount) * Math.PI * 8; // Bursting angles
            localPan = Math.cos(angle) * expandRadius * sp * (1 + buildUp * 0.5);
            localTilt = tiltRad + Math.sin(angle) * expandRadius * sp * (1 + buildUp * 0.5);

            if (energy > 0.8 && !ctx.realistic) {
                localPan += (Math.random() - 0.5) * 0.1;
                localTilt += (Math.random() - 0.5) * 0.1;
            }
            break;
        }
        // ─── QUASAR-SPIN: Fast expanding/contracting spin for quasar theme ──
        case 'quasar-spin': {
            const spinSpeed = A(mb, 3.5);
            const expandRadius = 0.3 * sp + bass * 0.8 * sp;
            const angle = spinSpeed + (i / laserCount) * Math.PI * 8.0;
            // real scanners don't shake at random: the kick only widens the spin (ctx.realistic)
            const kj = ctx.realistic ? 0 : kick;
            localPan = Math.cos(angle) * (expandRadius + (ctx.realistic ? kick * 0.08 * sp : 0)) + (kj * (Math.random() - 0.5) * 0.5);
            localTilt = tiltRad + Math.sin(angle) * expandRadius + (kj * (Math.random() - 0.5) * 0.5);
            break;
        }
        // ─── RADIOACTIVE: Jittery, oozing motion for toxic theme ─────────
        case 'radioactive': {
            const oozeSpeed = A(mb, 1.5);
            const jitterX = energy > 0.6 && !ctx.realistic ? (Math.random() - 0.5) * 0.1 * sp : 0;
            const jitterY = energy > 0.6 && !ctx.realistic ? (Math.random() - 0.5) * 0.1 * sp : 0;
            localPan = norm2 * 0.7 * sp + Math.sin(oozeSpeed + phaseOff * 2.0) * 0.3 * sp + jitterX;
            localTilt = tiltRad + Math.cos(oozeSpeed + norm2 * Math.PI) * 0.3 * sp + jitterY + bass * 0.2;
            break;
        }
        // ─── OCEAN-WAVE: Gentle rolling wave for ocean theme ─────────
        case 'ocean-wave': {
            const waveSpeed = A(mb, 1.5);
            const waveAmplitude = 0.8 * sp;
            // Creates a rolling wave effect across the lasers
            localPan = norm2 * 0.8 * sp + Math.sin(waveSpeed + phaseOff * 0.5) * waveAmplitude * 0.3;
            localTilt = tiltRad + Math.sin(waveSpeed + norm2 * Math.PI) * waveAmplitude * (1 + bass * 0.3);
            break;
        }
        // ─── AURORA-FLOW: Ethereal flowing pattern for aurora theme ─────────
        case 'aurora-flow': {
            const flowSpeed = A(mb, 0.5);
            // Creates a smooth, sweeping vertical/horizontal ribbon effect
            localPan = norm2 * sp + Math.sin(flowSpeed + lxf * 2.0) * 0.6 * sp;
            localTilt = tiltRad + (Math.sin(flowSpeed + lyf * Math.PI) * 0.4 + Math.cos(flowSpeed + lzf * 2.0) * 0.3) * sp * (1 + energy * 0.2);
            break;
        }
        // ─── TOXIC-SPILL: Oozing, irregular bubbling movement ────────
        case 'toxic-spill': {
            const spillSpeed = A(mb, 0.6);
            // Chaotic oozing effect combining multiple frequencies
            const bubble = Math.sin(spillSpeed * 2 + phaseOff * 3.0) * 0.2 * bass;
            localPan = norm2 * 0.7 * sp + Math.sin(spillSpeed + phaseOff) * 0.4 * sp + bubble;
            localTilt = tiltRad + Math.cos(spillSpeed * 0.5 + wn * Math.PI) * 0.3 * sp + bubble;
            break;
        }
        // ─── SINE: Smooth mathematical sine wave ───────────────────
        case 'sine': {
            const waveT = A(mb, lxf * 1.2) + wn * Math.PI * 4.0;
            localPan = Math.sin(waveT) * 0.6 * sp;
            localTilt = tiltRad + Math.cos(waveT) * 0.2 * sp;
            break;
        }
        // ─── CHASE etc. movements ──────────────────────────────
        case 'chase':
        case 'chase-fast': {
            localPan = norm2 * 0.6 * sp;
            localTilt = tiltRad + Math.sin(A(mb, lyf * 0.5) + wn * Math.PI * 2) * 0.15 * sp;
            break;
        }
        // ─── ZIGZAG: sharp alternating tilts ─────────────────────
        case 'zigzag': {
            localPan = norm2 * 0.8 * sp + iPhase * Math.sin(A(mb, 2.5)) * 0.2 * sp;
            localTilt = tiltRad + iPhase * 0.25 * sp;
            break;
        }
        // ─── SPARKLE / PULSE ─────────────────────────────────────
        case 'sparkle':
        case 'pulse': {
            localPan = Math.sin(lxp + vOff + A(mb, 0.1)) * norm2 * 0.7 * sp;
            localTilt = tiltRad + Math.cos(lzp + wn * Math.PI) * 0.3 * sp;
            break;
        }
        // ─── STARBURST ───────────────────────────────────────────
        case 'starburst': {
            localPan = Math.sin(A(mb, lxf * 3.0) + lxp) * 1.5 * sp * (isPeakDrop ? 2.0 : 1.0);
            localTilt = tiltRad + Math.cos(A(mb, lyf * 3.0) + lyp) * 0.8 * sp;
            break;
        }
        // ─── FLAME: Fire-like movement for Inferno theme ─────────────
        case 'flame': {
            const flameSpeed = A(mb, 2.0);
            localPan = norm2 * 0.5 * sp + Math.sin(flameSpeed + wn * 10.0) * 0.1 * sp;
            localTilt = tiltRad + (Math.sin(flameSpeed * 2 + wn * 5.0) * 0.5 + 0.5) * 0.3 * sp;
            break;
        }
        case 'eclipse': {
            const eclipseSpeed = A(mb, 1.5);
            const eclipseRadius = 0.4 * sp;
            localPan = Math.sin(eclipseSpeed + i * 0.5) * eclipseRadius + norm2 * 0.5 * sp;
            localTilt = tiltRad + Math.cos(eclipseSpeed + i * 0.5) * eclipseRadius;
            break;
        }
        case 'glacier': {
            const iceSpeed = A(mb, 0.4);
            const freezeRadius = 0.5 * sp;
            localPan = Math.sin(iceSpeed + i * 0.2) * freezeRadius + norm2 * 0.3 * sp;
            localTilt = tiltRad + Math.cos(iceSpeed + lyp) * freezeRadius * 0.5 + 0.1 * sp;
            break;
        }
        case 'hexagon': {
            const hexSpeed = A(mb, 1.5);
            const radius = 0.4 * sp * (1.0 + kick * 0.5);
            const angle = hexSpeed + Math.floor(wn * 6.0) * (Math.PI / 3.0);
            localPan = Math.cos(angle) * radius + norm2 * 0.2 * sp;
            localTilt = tiltRad + Math.sin(angle) * radius;
            break;
        }
        case 'blood-sweep': {
            const sweep = Math.sin(A(mb, 2.0) + norm2 * Math.PI);
            localPan = sweep * sp * 1.5;
            localTilt = tiltRad + Math.cos(A(mb, 4.0)) * 0.2 + bass * 0.3;
            break;
        }
        case 'starlight': {
            const driftX = A(mb, lxf * 0.1);
            const driftY = A(mb, lyf * 0.15);
            localPan = norm2 * 0.9 * sp + Math.sin(driftX + lxp) * 0.2 * sp;
            localTilt = tiltRad + Math.cos(driftY + lyp) * 0.15 * sp - 0.1;
            break;
        }
        // ════ Figures several lasers draw together ══════════════════════
        case 'cone': {
            // eight neighbours open into a turning cone, all cones breathe together
            const a = A(mb, 2.0) + (i % 8) / 8 * TAU;
            const r = (0.2 + 0.1 * Math.sin(A(mb, 0.5))) * sp;
            localPan  = norm2 * 0.45 * sp + Math.sin(a) * r;
            localTilt = tiltRad + Math.cos(a) * r;
            break;
        }
        case 'tube': {
            // all beams lie on the wall of one big tube over the crowd: the
            // outer lasers aim inwards, so the circle is the same for everyone
            const a = A(mb, 1.0) + wn * TAU;
            const r = 0.42 * sp * (1 + kick * 0.15);
            localPan  = Math.sin(a) * r - norm2 * 0.22;
            localTilt = tiltRad - Math.cos(a) * r * 0.75;
            break;
        }
        case 'grid': {
            // two sets of parallel beams on two heights cross to a net that opens and closes
            const open = 0.42 + 0.2 * Math.sin(A(mb, 0.8));
            const row = (i >> 1) & 1 ? 1 : -1;
            localPan  = iPhase * open * sp;
            localTilt = tiltRad + row * 0.13 * sp + Math.sin(A(mb, 0.4)) * 0.06 * sp;
            break;
        }
        case 'wave-carpet': {
            // flat sheet of light over the crowd ("liquid sky") with a swell rolling through it
            const swell = A(mb, 1.5) - wn * TAU * 1.5;
            localPan  = norm2 * 0.6 * sp + Math.cos(swell) * 0.05 * sp;
            localTilt = tiltRad + 0.12 * sp + Math.sin(swell) * 0.17 * sp * (1 + bass * 0.3);
            break;
        }
        // ════ Beat-locked patterns (Dec 2026) ═══════════════════════════
        // These follow the beat grid directly (ctx.beat = beat phase, 1 per
        // beat), so the movement hits on the kick instead of drifting.
        case 'kick-snap': {
            // jump to a new fan shape on every beat, then hold
            const k = Math.floor(beat);
            const e = snapEase(beat - k);
            const a = BEAT_SHAPES[k & 3], b = BEAT_SHAPES[(k + 3) & 3];
            localPan  = norm2 * sp * lerp(b, a, e) * 0.75;
            localTilt = tiltRad + lerp(k & 1 ? -0.05 : 0.18, k & 1 ? 0.18 : -0.05, e) * sp + bass * 0.15;
            break;
        }
        case 'bounce': {
            // beams jump up on the beat and fall back like a ball
            const f = beat - Math.floor(beat);
            const h = 4 * f * (1 - f);
            localPan  = norm2 * 0.6 * sp;
            localTilt = tiltRad + 0.25 * sp - (1 - h) * 0.35 * sp * (0.6 + kick * 0.6);
            break;
        }
        case 'mirror-sweep': {
            // both halves sweep towards each other, crossing once per bar
            const s = Math.sin(beat * Math.PI * 0.5);
            const side = norm2 < 0 ? -1 : 1;
            localPan  = side * (0.15 + Math.abs(norm2) * 0.35) * sp + s * side * -0.55 * sp;
            localTilt = tiltRad + 0.1 + Math.cos(beat * Math.PI * 0.5) * 0.12 * sp;
            break;
        }
        case 'pingpong': {
            // all beams parallel, sweep left→right on one beat, back on the next
            const k = Math.floor(beat);
            const e = smoothEase(beat - k);
            const pos = (k & 1) ? 1 - e : e;
            localPan  = (pos * 2 - 1) * 0.8 * sp + norm2 * 0.12;
            localTilt = tiltRad + 0.12 + high * 0.15;
            break;
        }
        case 'spiral-out': {
            // spiral that opens over a bar and snaps closed on the "1"
            const bp = beat / 4 - Math.floor(beat / 4);
            const ang = beat * Math.PI + phaseOff;
            // closes within the first tenth of a beat instead of jumping
            const r = (0.12 + (beat >= 4 && bp < 0.025 ? 1 - attack(bp * 4) : bp) * 0.55) * sp;
            localPan  = Math.sin(ang) * r;
            localTilt = tiltRad + 0.15 + Math.cos(ang) * r * 0.6;
            break;
        }
        case 'cascade': {
            // domino: each beam snaps a bit later than its neighbour
            const d = beat - wn * 0.75;
            const k = Math.floor(d);
            const e = snapEase(d - k);
            const dir = (k & 1) ? -1 : 1;
            localPan  = norm2 * 0.45 * sp + dir * lerp(-0.25, 0.25, e) * sp;
            localTilt = tiltRad + 0.1 + (1 - e) * attack(d - k) * 0.2 * sp;
            break;
        }
        case 'crown': {
            // V shape that opens wide on the beat and closes in between
            const f = beat - Math.floor(beat);
            // (opens in the last tenth of the beat before, so it is wide exactly on the beat)
            const open = 0.4 + 0.6 * Math.max(1 - snapEase(f), attack((f - 0.9)));
            localPan  = norm2 * sp * (0.25 + 0.7 * open);
            localTilt = tiltRad + Math.abs(norm2) * 0.3 * sp * open - 0.05 + bass * 0.1;
            break;
        }
        case 'ladder': {
            // tilt steps through four levels, one per beat of the bar
            const k = Math.floor(beat);
            const at = n => ((n + (iPhase > 0 ? 0 : 2)) & 3) / 3;
            const step = lerp(at(k - 1), at(k), snapEase(beat - k));
            localPan  = norm2 * 0.55 * sp;
            localTilt = tiltRad - 0.15 + step * 0.45 * sp;
            break;
        }
        case 'figure8': {
            // figure eight, one loop per bar
            const a = beat * Math.PI * 0.5 + wn * 0.6;
            localPan  = Math.sin(a) * 0.55 * sp + norm2 * 0.2;
            localTilt = tiltRad + 0.12 + Math.sin(a * 2) * 0.22 * sp;
            break;
        }
        case 'shutter': {
            // fixed wide fan, odd/even beams blink in turn (gate below)
            localPan  = norm2 * 0.8 * sp;
            localTilt = tiltRad + 0.08 + kick * 0.1;
            break;
        }
        case 'rain': {
            // steep beams over the crowd that flicker per beat (gate below)
            const k = Math.floor(beat * 2);
            localPan  = norm2 * 0.9 * sp + (hash(i * 7 + k) - 0.5) * 0.25 * sp;
            localTilt = tiltRad + 0.45 * sp + (hash(i * 13 + k) - 0.5) * 0.15;
            break;
        }
        case 'scissors': {
            // two groups cross each other on every beat
            const f = beat - Math.floor(beat);
            const k = Math.floor(beat);
            const e = smoothEase(f);
            const side = ((k & 1) ? 1 - e : e) * 2 - 1;
            localPan  = iPhase * side * 0.6 * sp + norm2 * 0.15;
            localTilt = tiltRad + 0.1 + iPhase * side * 0.08 * sp;
            break;
        }
        case 'wave-gate': {
            // calm fan; a light wave runs through it with the beat (gate below)
            localPan  = norm2 * 0.7 * sp + Math.sin(beat * Math.PI * 0.5 + wn * 3) * 0.08 * sp;
            localTilt = tiltRad + 0.1 + Math.sin(beat * Math.PI - wn * 6) * 0.08 * sp;
            break;
        }
        case 'heartbeat': {
            // "lub-dub": two quick spreads per beat
            const f = beat - Math.floor(beat);
            const p = Math.exp(-f * 14) + 0.7 * Math.exp(-Math.max(0, f - 0.22) * 14) * (f > 0.22 ? 1 : 0);
            localPan  = norm2 * sp * (0.3 + 0.45 * Math.min(1, p));
            localTilt = tiltRad + 0.1 - Math.min(1, p) * 0.12 * sp;
            break;
        }
        case 'helix': {
            // two interwoven strands, one turn per bar
            const a = beat * Math.PI * 0.5 + wn * Math.PI * 2;
            localPan  = norm2 * 0.6 * sp + Math.sin(a) * 0.12 * sp * iPhase;
            localTilt = tiltRad + 0.1 + Math.cos(a) * 0.25 * sp * iPhase;
            break;
        }
        case 'random-hits': {
            // every beam jumps to a new random spot on every beat
            const k = Math.floor(beat);
            const e = snapEase(beat - k);
            const p0 = hash(i * 31 + k - 1), p1 = hash(i * 31 + k);
            const t0 = hash(i * 17 + k - 1), t1 = hash(i * 17 + k);
            localPan  = (lerp(p0, p1, e) * 2 - 1) * 0.85 * sp;
            localTilt = tiltRad + (lerp(t0, t1, e) - 0.3) * 0.4 * sp;
            break;
        }
        default: {
            localTilt = tiltRad;
            localPan  = norm2 * 0.5;
        }
    }

    out.pan = localPan;
    out.tilt = localTilt;
    return out;
}

/**
 * Brightness gate of the pattern for laser i (chase, sparkle, pulse, …), 0..1.
 * ctx needs i, wn, iPhase, phaseOff, tAnim, strobeOn, playing.
 */
export function laserPatternOpacity(pat, ctx) {
    const { i, wn, iPhase, phaseOff, tAnim, strobeOn, playing } = ctx;
    setWindow(ctx);
    const beat = Number.isFinite(ctx.beat) ? ctx.beat : tAnim;
    const mb = Number.isFinite(ctx.mb) ? ctx.mb : tAnim * 8 / TAU;
    let patternOpMod = 1.0;
    if (pat === 'chase') {
        // Moderate chase based on spatial arrangement
        const chasePos = L(mb, 0.45) % 1.0;
        patternOpMod = Math.abs(wn - chasePos) < 0.15 ? 1.0 : 0.0;
    } else if (pat === 'chase-fast') {
        // Extremely fast chase
        const chasePos = L(mb, 1.8) % 1.0;
        patternOpMod = Math.abs(wn - chasePos) < 0.25 ? 1.0 : 0.0;
    } else if (pat === 'sparkle') {
        // Random sparkle per laser
        patternOpMod = (Math.sin(A(mb, 17.3) + i * 21.1) > 0.85) ? 1.0 : 0.0;
    } else if (pat === 'pulse') {
        // Alternate breathing
        patternOpMod = 0.5 + Math.sin(A(mb, 2.0) + iPhase * Math.PI) * 0.5;
    } else if (pat === 'starburst') {
        patternOpMod = (Math.sin(A(mb, 12.0) + i * 5.0) > 0.5) ? 1.0 : 0.2;
    } else if (pat === 'strobe' && !strobeOn && playing) {
        patternOpMod = 0.0;
    } else if (pat === 'liquid') {
        // Smooth undulating opacity
        patternOpMod = 0.6 + Math.sin(A(mb, 1.5) + phaseOff) * 0.4;
    } else if (pat === 'wave-carpet') {
        // the crest of the swell is brighter
        patternOpMod = 0.72 + 0.28 * Math.sin(A(mb, 1.5) - wn * TAU * 1.5);
    } else if (pat === 'starlight') {
        patternOpMod = 0.4 + (Math.sin(A(mb, 3.0) + i * 11.0) * Math.sin(A(mb, 1.5) + i * 3.7)) * 0.6;
    } else if (pat === 'shutter') {
        // odd and even beams take turns, one group per beat
        patternOpMod = ((Math.floor(beat) + i) & 1) ? 0.08 : 1.0;
    } else if (pat === 'rain') {
        patternOpMod = hash(i * 5 + Math.floor(beat * 2)) > 0.45 ? 1.0 : 0.0;
    } else if (pat === 'wave-gate') {
        const w = (beat * 0.5 - Math.floor(beat * 0.5));
        const dist = Math.abs(wn - w);
        patternOpMod = 0.15 + 0.85 * Math.max(0, 1 - Math.min(dist, 1 - dist) * 5);
    } else if (pat === 'cascade') {
        const d = beat - wn * 0.75;
        patternOpMod = 0.35 + 0.65 * Math.exp(-(d - Math.floor(d)) * 5);
    } else if (pat === 'heartbeat') {
        const f = beat - Math.floor(beat);
        patternOpMod = 0.3 + 0.7 * Math.min(1, Math.exp(-f * 10) + (f > 0.22 ? 0.7 * Math.exp(-(f - 0.22) * 10) : 0));
    } else if (pat === 'cybertron-scan') {
        const scanPos = L(mb, 1.5) - Math.floor(L(mb, 1.5));
        patternOpMod = Math.abs(wn - scanPos) < 0.15 ? 1.0 : 0.2;
    }
    return patternOpMod;
}

/** Pattern ids of the laser shader (uPattern). */
export const SHADER_PATTERN_IDS = {
    'fan': 0, 'wave': 1, 'xcross': 2, 'salvo': 3, 'tunnel': 4,
    'sidesweep': 5, 'vortex': 6, 'strobe': 7, 'scatter': 8, 'sine': 9,
    'chase': 10, 'chase-fast': 11, 'zigzag': 12, 'sparkle': 13, 'pulse': 14,
    'starburst': 15, 'flame': 16, 'supernova': 17, 'phantom': 18, 'eclipse': 19,
    'glacier': 20, 'hexagon': 21, 'blood-sweep': 22, 'starlight': 23
};
/** Every pattern name a cue may use: shader patterns plus the JS-only ones. */
export const ALL_PATTERN_NAMES = [...new Set([...Object.keys(SHADER_PATTERN_IDS), ...LASER_PATTERNS])];
