// ── Feature: Effekt-Cues (Pyro, CO₂) ────────────────────────────────────────
// Cues of the kinds "pyro" and "co2" fire the flames / CO₂ jets when the
// playhead passes them (programmed by hand in the cue list or by
// „Show automatisch erstellen“). Fireworks cues: src/features/fireworks.js,
// LED-wall cues: src/features/ledVisuals.js.

export const id = 'cue-effects';

export function init(host) {
    return {
        cueFired(c) {
            if (!c) return;
            if (c.action === 'pyro' && host.pyro) {
                const sec = Math.max(0.5, Math.min(8, +c.value || 2));
                host.pyro.fire(sec, { auto: true }); // not when the pyro is switched off
            } else if (c.action === 'co2' && host.effects) {
                host.effects.co2(c.value === 'gross');
            }
        },
    };
}
