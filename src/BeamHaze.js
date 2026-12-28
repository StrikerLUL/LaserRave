// ═══════════════════════════════════════════════════════════════════════
//  Haze and laser beams
//
//  A laser beam in the air is only visible because haze scatters its light.
//  More haze: brighter beams with a wider, softer glow. No haze: only a trace
//  of the beam and the dots on the walls stay (the spots do not depend on it).
//
//  The numbers are set so that HAZE_REF gives the brightness the beams always
//  had. Until December 2026 the slider "Nebel" did not reach the beams at all:
//  it wrote material.opacity, which the beam shader does not read.
// ═══════════════════════════════════════════════════════════════════════

/** The haze level the look was calibrated at. */
export const HAZE_REF = 0.5;
const CORE_REF = 0.8, HALO_REF = 0.475;
const CORE_MIN = 0.07;

const clamp01 = v => Math.min(1, Math.max(0, Number.isFinite(v) ? v : HAZE_REF));

/** Brightness of the bright core of a beam (before BEAM_HDR_SCALE). */
export function coreLevel(haze) {
    return Math.max(CORE_MIN, CORE_REF * Math.pow(clamp01(haze) / HAZE_REF, 0.75));
}

/** Brightness of the glow around it. */
export function haloLevel(haze) {
    return HALO_REF * Math.pow(clamp01(haze) / HAZE_REF, 1.1);
}

/** Slider "Strahldicke" as a radius factor. */
export function beamThickness(v) {
    return Number.isFinite(v) ? Math.min(5, Math.max(0.3, v)) : 1;
}
