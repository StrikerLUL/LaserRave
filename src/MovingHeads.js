// Moving-head motion: spring-damped pan/tilt that follows the music, plus the
// brightness envelope. Pure (no three.js, no DOM): main.js turns the head
// state into instance matrices and colours. Moved out of main.js unchanged.

/** Per-frame values shared by all heads. */
export function headFrameParams({ tAnim, energy, vocals, drums, buildUp, isPeakDrop, mhSpeed = 1 }) {
    const pTimeSpeedMult = isPeakDrop ? 2.8 : 1.0;
    return {
        spring: 0.07 + energy * 0.07,
        damp: 0.80,
        pTime: tAnim * mhSpeed * pTimeSpeedMult,
        sweepAmp: 1.1 + energy * 0.9 + (buildUp > 0.5 ? 0.6 : 0) + (isPeakDrop ? 1.8 : 0),
        tiltBase: Math.PI * 0.38,
        tiltAmp: 0.25 + vocals * 0.35 + drums * 0.2,
        tiltBuildUpMod: buildUp * 0.3 + (isPeakDrop ? 0.25 : 0),
    };
}

/** Head brightness scale for the current song section. */
export function headSectionIntensity(section, base) {
    if (section && section.type === 'intro') return 0.01;
    if (section && section.type === 'outro') return 0.05;
    if (section && section.type === 'drop') return Math.max(base, 1.5);
    return base;
}

/**
 * Advances one head's springs and envelope. hs = { pan, panVel, tilt, tiltVel, adsrState } (mutated).
 * Positive tilt aims the beam down.
 */
export function stepHead(hs, i, p, kick, energy, isTransient) {
    const panStagger = (i * 0.41 + (i % 7) * 0.27);
    const panTarget = Math.sin(p.pTime * 0.55 + panStagger) * Math.PI * 0.7 * p.sweepAmp;
    const panAcc = (panTarget - hs.pan) * p.spring;
    hs.panVel = (hs.panVel + panAcc) * p.damp;
    hs.pan += hs.panVel;

    const tiltOsc = Math.cos(p.pTime * 0.75 + i * 0.6 + panStagger * 0.5);
    let tiltTarget = p.tiltBase + tiltOsc * p.tiltAmp - p.tiltBuildUpMod;
    // 0.05 rad (near-horizontal, toward the audience) … 1.2 rad (steeply down)
    tiltTarget = Math.max(0.05, Math.min(1.2, tiltTarget + kick * 0.15));
    const tiltAcc = (tiltTarget - hs.tilt) * p.spring;
    hs.tiltVel = (hs.tiltVel + tiltAcc) * p.damp;
    hs.tilt += hs.tiltVel;

    if (isTransient) hs.adsrState = 1.0;
    else hs.adsrState = Math.max(energy * 0.18, hs.adsrState * 0.87);
    return hs;
}

/** Head brightness 0..1 (times the section intensity). */
export function headOpacity(hs, { playing, isSilent, vocals, drums, flashDecay, intensity, studio }) {
    let op;
    if (!playing || isSilent) op = 0.60 * intensity;
    else op = Math.min(1.0, vocals * 1.1 + drums * 0.45 + flashDecay * 0.45 + hs.adsrState * 0.6) * intensity;
    if (studio) op = Math.max(op, 0.60);
    return op;
}

/** Hue (0..360) of head i in the dynamic theme. */
export function headHue(i, t, kick, sectionHues) {
    const hBase = sectionHues[i % Math.max(sectionHues.length, 1)] || (200 + i * 40 + t * 12) % 360;
    return (hBase + i * 3 + kick * 25) % 360;
}
