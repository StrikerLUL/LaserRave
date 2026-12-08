// Per-laser aim for every built-in pattern, in the laser's own frame.
// Moved out of main.js unchanged: the formulas are the same ones the beam
// shader uses, and the result feeds DMX, the beam hit points and theme patterns.
//
// ctx is one reused object (no allocation per laser and frame); out gets
// { pan, tilt } in radians. localTilt > 0 aims down, localPan > 0 swings left.

const lerp = (a, b, t) => a + (b - a) * t;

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
];

export function laserPatternPose(pat, ctx, out) {
    const {
        i, wn, norm2, iPhase, phaseOff, vOff, freqBias,
        lxf, lyf, lzf, lxp, lyp, lzp,
        tAnim, sp, tiltRad, buConverge,
        bass, mid, high, kick, energy, buildUp, isPeakDrop,
        salvoX, salvoZ, tunnelOmega, laserCount,
    } = ctx;
    let localTilt = 0, localPan = 0;

    switch (pat) {
        // ─── FAN: classic horizontal fan ordered by truss position ───
        case 'fan': {
            // Primary spread: pan across zone width, staggered by position
            const fanSpeed = tAnim * lxf * 0.55;
            localPan  = norm2 * 0.7 * sp * (1 - buConverge * 0.6)
                       + Math.sin(fanSpeed + lxp) * 0.18 * sp * (1 - buConverge)
                       + mid * 0.25 * iPhase;
            // Tilt: gently nod up/down following bass beats
            localTilt = tiltRad + 0.12 * sp
                       + Math.sin(tAnim * lyf * 0.4 + lyp) * 0.15 * sp
                       + bass * 0.22 * (1 + buildUp);
            break;
        }
        // ─── WAVE: travelling left→right ripple ─────────────────────
        case 'wave': {
            const travelPhase = tAnim * lxf * 0.9 - wn * Math.PI * 3.5;
            localPan  = Math.sin(travelPhase) * 0.75 * sp
                       + mid * 0.2 * norm2;
            localTilt = tiltRad
                       + Math.cos(tAnim * lyf * 0.5 + lyp) * 0.22 * sp
                       + high * 0.18;
            break;
        }
        // ─── XCROSS: pairs converge & cross, forming X ──────────────
        case 'xcross': {
            // Odd lasers sweep one way, even sweeps other, they cross at centre
            const xSpeed = tAnim * lxf * 0.65;
            localPan  = iPhase * Math.abs(Math.sin(xSpeed + lxp)) * 0.9 * sp * (1 - buConverge * 0.7)
                       + kick * norm2 * 0.6;
            localTilt = tiltRad + 0.1
                       + Math.cos(tAnim * lyf * 0.3 + lyp) * 0.12 * sp;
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
            const sweep = Math.sin(tAnim * lzf * 0.5 + lzp + wn * 0.8) * 0.85 * sp;
            localPan  = sweep + bass * iPhase * 0.35;
            localTilt = tiltRad + Math.sin(tAnim * lyf * 0.25 + lyp) * 0.15 * sp;
            break;
        }
        // ─── VORTEX: Spinning motion for synthwave theme / spiral effect ─
        case 'vortex': {
            const vortexSpeed = tAnim * 2.0;
            const radius = 0.5 * sp;
            // Creates a spinning circle that spirals slightly with frequency
            localPan  = Math.sin(vortexSpeed + phaseOff) * radius * (1 + bass * 0.5) + norm2 * 0.3;
            localTilt = tiltRad + Math.cos(vortexSpeed + phaseOff) * radius * (1 + mid * 0.5);
            // Add subtle energy-reactive shake
            if (energy > 0.6) {
                localPan += (Math.random() - 0.5) * energy * 0.1;
                localTilt += (Math.random() - 0.5) * energy * 0.1;
            }
            break;
        }
        // ─── STROBE: static positions with hard flicker ──────────────
        case 'strobe': {
            const strobeVar = isPeakDrop ? Math.floor(tAnim * 8) : 0;
            localPan  = Math.sin(lxp + vOff + strobeVar * 2.1) * norm2 * (isPeakDrop ? 1.3 : 0.6) * sp;
            localTilt = tiltRad + Math.cos(lzp + wn * Math.PI + vOff + strobeVar * 1.7) * (isPeakDrop ? 0.7 : 0.35) * sp;
            break;
        }
        // ─── SCATTER: chaos – used during peak drops ─────────────────
        case 'scatter': {
            const scatterSpeed = isPeakDrop ? 4.5 : 1.4;
            const scatterWarp = isPeakDrop ? 2.5 : 1.0;
            localPan  = Math.sin(tAnim * lxf * scatterSpeed + lxp) * 1.2 * sp * scatterWarp
                       + Math.cos(tAnim * lyf * scatterSpeed * 0.8 + lyp) * 0.6 * sp * scatterWarp
                       + freqBias * 0.6 * iPhase;
            localTilt = tiltRad
                       + Math.sin(tAnim * lzf * scatterSpeed * 0.9 + lzp) * 0.9 * sp * scatterWarp;
            break;
        }
        // ─── LIQUID: Fluid, overlapping sine waves for Ocean theme ───
        case 'liquid': {
            const liquidSpeed = tAnim * 0.8;
            const wave1 = Math.sin(liquidSpeed + wn * Math.PI * 2.0);
            const wave2 = Math.cos(liquidSpeed * 1.3 + phaseOff * 0.5);
            localPan = (wave1 * 0.6 + wave2 * 0.4) * sp;
            localTilt = tiltRad + (Math.sin(liquidSpeed * 0.7 + phaseOff) * 0.3) * sp + (mid * 0.1);
            break;
        }
        // ─── DNA: Double Helix for neoncity theme ────────────────────
        case 'dna': {
            const strand = i % 2 === 0 ? 1 : -1;
            const dnaPhase = tAnim * lxf * 1.5 + wn * Math.PI * 6.0;
            localPan  = Math.sin(dnaPhase) * 0.6 * sp * strand + mid * 0.1;
            localTilt = tiltRad + Math.cos(dnaPhase) * 0.4 * sp * strand + bass * 0.2;
            break;
        }
        // ─── CYBERTRON-SCAN: Grid scanning effect for cybertron theme ───
        case 'cybertron-scan': {
            const scanSpeed = tAnim * 2.0;
            const scanWidth = 0.6 * sp;
            const sweep = Math.sin(scanSpeed + wn * Math.PI) * scanWidth;
            localPan = sweep;
            localTilt = tiltRad + Math.cos(scanSpeed * 1.5 + wn * Math.PI) * 0.2 * sp * (1 + bass * 0.4);
            break;
        }
        // ─── SUPERNOVA: Cosmic expanding/contracting effect ──────────
        case 'supernova': {
            const novaSpeed = tAnim * 2.5;
            const expandRadius = 0.3 + Math.sin(novaSpeed * 0.5) * 0.7; // Breathing expansion
            const angle = novaSpeed + (i / laserCount) * Math.PI * 8; // Bursting angles
            localPan = Math.cos(angle) * expandRadius * sp * (1 + buildUp * 0.5);
            localTilt = tiltRad + Math.sin(angle) * expandRadius * sp * (1 + buildUp * 0.5);

            if (energy > 0.8) {
                localPan += (Math.random() - 0.5) * 0.1;
                localTilt += (Math.random() - 0.5) * 0.1;
            }
            break;
        }
        // ─── QUASAR-SPIN: Fast expanding/contracting spin for quasar theme ──
        case 'quasar-spin': {
            const spinSpeed = tAnim * 3.5;
            const expandRadius = 0.3 * sp + bass * 0.8 * sp;
            const angle = spinSpeed + (i / laserCount) * Math.PI * 8.0;
            localPan = Math.cos(angle) * expandRadius + (kick * (Math.random() - 0.5) * 0.5);
            localTilt = tiltRad + Math.sin(angle) * expandRadius + (kick * (Math.random() - 0.5) * 0.5);
            break;
        }
        // ─── RADIOACTIVE: Jittery, oozing motion for toxic theme ─────────
        case 'radioactive': {
            const oozeSpeed = tAnim * 1.5;
            const jitterX = energy > 0.6 ? (Math.random() - 0.5) * 0.1 * sp : 0;
            const jitterY = energy > 0.6 ? (Math.random() - 0.5) * 0.1 * sp : 0;
            localPan = norm2 * 0.7 * sp + Math.sin(oozeSpeed + phaseOff * 2.0) * 0.3 * sp + jitterX;
            localTilt = tiltRad + Math.cos(oozeSpeed * 0.8 + norm2 * Math.PI) * 0.3 * sp + jitterY + bass * 0.2;
            break;
        }
        // ─── OCEAN-WAVE: Gentle rolling wave for ocean theme ─────────
        case 'ocean-wave': {
            const waveSpeed = tAnim * 1.5;
            const waveAmplitude = 0.8 * sp;
            // Creates a rolling wave effect across the lasers
            localPan = norm2 * 0.8 * sp + Math.sin(waveSpeed + phaseOff * 0.5) * waveAmplitude * 0.3;
            localTilt = tiltRad + Math.sin(waveSpeed * 0.8 + norm2 * Math.PI) * waveAmplitude * (1 + bass * 0.3);
            break;
        }
        // ─── AURORA-FLOW: Ethereal flowing pattern for aurora theme ─────────
        case 'aurora-flow': {
            const flowSpeed = tAnim * 0.5;
            // Creates a smooth, sweeping vertical/horizontal ribbon effect
            localPan = norm2 * sp + Math.sin(flowSpeed + lxf * 2.0) * 0.6 * sp;
            localTilt = tiltRad + (Math.sin(flowSpeed * 1.2 + lyf * Math.PI) * 0.4 + Math.cos(flowSpeed * 0.8 + lzf * 2.0) * 0.3) * sp * (1 + energy * 0.2);
            break;
        }
        // ─── TOXIC-SPILL: Oozing, irregular bubbling movement ────────
        case 'toxic-spill': {
            const spillSpeed = tAnim * 0.6;
            // Chaotic oozing effect combining multiple frequencies
            const bubble = Math.sin(spillSpeed * 2.5 + phaseOff * 3.0) * 0.2 * bass;
            localPan = norm2 * 0.7 * sp + Math.sin(spillSpeed + phaseOff) * 0.4 * sp + bubble;
            localTilt = tiltRad + Math.cos(spillSpeed * 0.7 + wn * Math.PI) * 0.3 * sp + bubble;
            break;
        }
        // ─── SINE: Smooth mathematical sine wave ───────────────────
        case 'sine': {
            const waveT = tAnim * lxf * 1.2 + wn * Math.PI * 4.0;
            localPan = Math.sin(waveT) * 0.6 * sp;
            localTilt = tiltRad + Math.cos(waveT * 0.8) * 0.2 * sp;
            break;
        }
        // ─── CHASE etc. movements ──────────────────────────────
        case 'chase':
        case 'chase-fast': {
            localPan = norm2 * 0.6 * sp;
            localTilt = tiltRad + Math.sin(tAnim * lyf * 0.5 + wn * Math.PI * 2) * 0.15 * sp;
            break;
        }
        // ─── ZIGZAG: sharp alternating tilts ─────────────────────
        case 'zigzag': {
            localPan = norm2 * 0.8 * sp + iPhase * Math.sin(tAnim * 2.5) * 0.2 * sp;
            localTilt = tiltRad + iPhase * 0.25 * sp;
            break;
        }
        // ─── SPARKLE / PULSE ─────────────────────────────────────
        case 'sparkle':
        case 'pulse': {
            localPan = Math.sin(lxp + vOff + tAnim * 0.1) * norm2 * 0.7 * sp;
            localTilt = tiltRad + Math.cos(lzp + wn * Math.PI) * 0.3 * sp;
            break;
        }
        // ─── STARBURST ───────────────────────────────────────────
        case 'starburst': {
            localPan = Math.sin(tAnim * lxf * 3.0 + lxp) * 1.5 * sp * (isPeakDrop ? 2.0 : 1.0);
            localTilt = tiltRad + Math.cos(tAnim * lyf * 3.0 + lyp) * 0.8 * sp;
            break;
        }
        // ─── FLAME: Fire-like movement for Inferno theme ─────────────
        case 'flame': {
            const flameSpeed = tAnim * 2.0;
            localPan = norm2 * 0.5 * sp + Math.sin(flameSpeed + wn * 10.0) * 0.1 * sp;
            localTilt = tiltRad + (Math.sin(flameSpeed * 2.5 + wn * 5.0) * 0.5 + 0.5) * 0.3 * sp;
            break;
        }
        case 'eclipse': {
            const eclipseSpeed = tAnim * 1.5;
            const eclipseRadius = 0.4 * sp;
            localPan = Math.sin(eclipseSpeed + i * 0.5) * eclipseRadius + norm2 * 0.5 * sp;
            localTilt = tiltRad + Math.cos(eclipseSpeed + i * 0.5) * eclipseRadius;
            break;
        }
        case 'glacier': {
            const iceSpeed = tAnim * 0.4;
            const freezeRadius = 0.5 * sp;
            localPan = Math.sin(iceSpeed + i * 0.2) * freezeRadius + norm2 * 0.3 * sp;
            localTilt = tiltRad + Math.cos(iceSpeed * 0.8 + lyp) * freezeRadius * 0.5 + 0.1 * sp;
            break;
        }
        case 'hexagon': {
            const hexSpeed = tAnim * 1.5;
            const radius = 0.4 * sp * (1.0 + kick * 0.5);
            const angle = hexSpeed + Math.floor(wn * 6.0) * (Math.PI / 3.0);
            localPan = Math.cos(angle) * radius + norm2 * 0.2 * sp;
            localTilt = tiltRad + Math.sin(angle) * radius;
            break;
        }
        case 'blood-sweep': {
            const sweep = Math.sin(tAnim * 2.0 + norm2 * Math.PI);
            localPan = sweep * sp * 1.5;
            localTilt = tiltRad + Math.cos(tAnim * 4.0) * 0.2 + bass * 0.3;
            break;
        }
        case 'starlight': {
            const driftX = tAnim * lxf * 0.1;
            const driftY = tAnim * lyf * 0.15;
            localPan = norm2 * 0.9 * sp + Math.sin(driftX + lxp) * 0.2 * sp;
            localTilt = tiltRad + Math.cos(driftY + lyp) * 0.15 * sp - 0.1;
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
    let patternOpMod = 1.0;
    if (pat === 'chase') {
        // Moderate chase based on spatial arrangement
        const chasePos = (tAnim * 0.45) % 1.0;
        patternOpMod = Math.abs(wn - chasePos) < 0.15 ? 1.0 : 0.0;
    } else if (pat === 'chase-fast') {
        // Extremely fast chase
        const chasePos = (tAnim * 1.8) % 1.0;
        patternOpMod = Math.abs(wn - chasePos) < 0.25 ? 1.0 : 0.0;
    } else if (pat === 'sparkle') {
        // Random sparkle per laser
        patternOpMod = (Math.sin(tAnim * 17.3 + i * 21.1) > 0.85) ? 1.0 : 0.0;
    } else if (pat === 'pulse') {
        // Alternate breathing
        patternOpMod = 0.5 + Math.sin(tAnim * 2.0 + iPhase * Math.PI) * 0.5;
    } else if (pat === 'starburst') {
        patternOpMod = (Math.sin(tAnim * 12.0 + i * 5.0) > 0.5) ? 1.0 : 0.2;
    } else if (pat === 'strobe' && !strobeOn && playing) {
        patternOpMod = 0.0;
    } else if (pat === 'liquid') {
        // Smooth undulating opacity
        patternOpMod = 0.6 + Math.sin(tAnim * 1.5 + phaseOff) * 0.4;
    } else if (pat === 'starlight') {
        patternOpMod = 0.4 + (Math.sin(tAnim * 3.0 + i * 11.0) * Math.sin(tAnim * 1.5 + i * 3.7)) * 0.6;
    } else if (pat === 'cybertron-scan') {
        const scanPos = (tAnim * 1.5) - Math.floor(tAnim * 1.5);
        patternOpMod = Math.abs(wn - scanPos) < 0.15 ? 1.0 : 0.2;
    }
    return patternOpMod;
}
