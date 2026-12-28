// Performance tiers: one setting that decides render resolution, bloom, shadows,
// lens flares and the crowd. "auto" keeps the existing FPS-driven level of detail.

export const PERFORMANCE_TIERS = {
    auto: 'Automatisch (nach FPS)',
    ultra: 'Ultra',
    high: 'Hoch',
    medium: 'Mittel',
    low: 'Niedrig (schwache Laptops)',
};

/**
 * @param {string} tier
 * @param {number} dpr      window.devicePixelRatio
 * @param {number} autoLod  current FPS-driven level (0 high, 1 medium, 2 low, 3 very slow machine), used for 'auto'
 * @returns {{lod:number, pixelRatio:number, bloom:boolean, flares:boolean, crowd:boolean, halos:boolean, fogClouds:boolean, fixed:boolean}}
 */
export function tierSettings(tier, dpr = 1, autoLod = 0) {
    const d = Math.max(0.5, dpr || 1);
    switch (tier) {
        case 'ultra': return { lod: 0, pixelRatio: Math.min(d, 2), bloom: true, flares: true, crowd: true, halos: true, fogClouds: true, fixed: true };
        case 'high': return { lod: 0, pixelRatio: Math.min(d, 1.5), bloom: true, flares: true, crowd: true, halos: true, fogClouds: true, fixed: true };
        case 'medium': return { lod: 1, pixelRatio: Math.min(d, 1), bloom: true, flares: false, crowd: true, halos: true, fogClouds: true, fixed: true };
        case 'low': return { lod: 2, pixelRatio: Math.min(d, 0.75), bloom: false, flares: false, crowd: false, halos: false, fogClouds: false, fixed: true };
        default: {
            const lod = Math.max(0, Math.min(3, autoLod | 0));
            return {
                lod: Math.min(2, lod),
                // Under heavy load, also drop the resolution: on high-DPI laptops
                // that is the single biggest saving.
                pixelRatio: lod === 3 ? Math.min(d, 0.75) : lod === 2 ? Math.min(d, 1) : Math.min(d, 2),
                bloom: lod < 3,
                flares: lod === 0,
                crowd: lod < 2,
                halos: lod < 3,
                fogClouds: lod < 2,
                fixed: false,
            };
        }
    }
}

/** Next FPS-driven level: below 35 fps one step down, above 55 one step up; the last step only when it really stutters. */
export function nextAutoLod(lod, fps) {
    if (fps < (lod >= 2 ? 24 : 35)) return Math.min(3, lod + 1);
    if (fps > 55) return Math.max(0, lod - 1);
    return lod;
}
