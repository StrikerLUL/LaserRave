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
 * @param {number} autoLod  current FPS-driven level (0 high, 1 medium, 2 low), used for 'auto'
 * @returns {{lod:number, pixelRatio:number, bloom:boolean, flares:boolean, crowd:boolean, fogClouds:boolean, fixed:boolean}}
 */
export function tierSettings(tier, dpr = 1, autoLod = 0) {
    const d = Math.max(0.5, dpr || 1);
    switch (tier) {
        case 'ultra': return { lod: 0, pixelRatio: Math.min(d, 2), bloom: true, flares: true, crowd: true, fogClouds: true, fixed: true };
        case 'high': return { lod: 0, pixelRatio: Math.min(d, 1.5), bloom: true, flares: true, crowd: true, fogClouds: true, fixed: true };
        case 'medium': return { lod: 1, pixelRatio: Math.min(d, 1), bloom: true, flares: false, crowd: true, fogClouds: true, fixed: true };
        case 'low': return { lod: 2, pixelRatio: Math.min(d, 0.75), bloom: false, flares: false, crowd: false, fogClouds: false, fixed: true };
        default: {
            const lod = Math.max(0, Math.min(2, autoLod | 0));
            return {
                lod,
                // Under heavy load, also drop the resolution: on high-DPI laptops
                // that is the single biggest saving.
                pixelRatio: lod === 2 ? Math.min(d, 1) : Math.min(d, 2),
                bloom: true,
                flares: lod === 0,
                crowd: lod < 2,
                fogClouds: lod < 2,
                fixed: false,
            };
        }
    }
}
