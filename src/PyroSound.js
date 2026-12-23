// ── Flame sound (Web Audio, no sample files) ─────────────────────────────────
// A dull "whoomp" when the gas lights and a roar while the flame burns.
// Works in the live audio context and in the offline one of the video export.

export function createPyroSound(getCtx) {
    let ctx = null, bus = null, noise = null, volume = 0.6;

    function setup() {
        const c = getCtx();
        if (!c) return null;
        if (c === ctx) return ctx;
        ctx = c;
        bus = ctx.createGain();
        bus.gain.value = volume;
        const comp = ctx.createDynamicsCompressor();
        comp.threshold.value = -14; comp.ratio.value = 5; comp.attack.value = 0.003; comp.release.value = 0.2;
        bus.connect(comp).connect(ctx.destination);
        noise = ctx.createBuffer(1, Math.floor(ctx.sampleRate * 2), ctx.sampleRate);
        const d = noise.getChannelData(0);
        for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
        return ctx;
    }

    return {
        setVolume(v) { volume = Math.max(0, v); if (bus) bus.gain.value = volume; },
        /** One flame: burns `dur` s, starting in `delay` s. loud 0..1, pan -1..1. */
        shot({ delay = 0, dur = 0.5, pan = 0, loud = 1 } = {}) {
            if (volume <= 0 || loud <= 0 || !setup()) return;
            const at = ctx.currentTime + Math.max(0, delay), end = at + dur;
            const p = ctx.createStereoPanner ? ctx.createStereoPanner() : ctx.createGain();
            if (p.pan) p.pan.value = Math.max(-1, Math.min(1, pan));
            p.connect(bus);
            // roar: noise that opens up with the flame
            const src = ctx.createBufferSource();
            src.buffer = noise; src.loop = true;
            const lp = ctx.createBiquadFilter();
            lp.type = 'lowpass'; lp.Q.value = 0.4;
            lp.frequency.setValueAtTime(350, at);
            lp.frequency.exponentialRampToValueAtTime(1900, at + 0.09);
            lp.frequency.setTargetAtTime(260, end, 0.12);
            const g = ctx.createGain();
            g.gain.setValueAtTime(0.0001, at);
            g.gain.exponentialRampToValueAtTime(0.55 * loud, at + 0.05);
            g.gain.setTargetAtTime(0, end, 0.11);
            src.connect(lp).connect(g).connect(p);
            src.start(at, Math.random() * 1.8);
            src.stop(end + 0.7);
            // whoomp
            const o = ctx.createOscillator();
            o.type = 'sine';
            o.frequency.setValueAtTime(115, at);
            o.frequency.exponentialRampToValueAtTime(42, at + 0.16);
            const og = ctx.createGain();
            og.gain.setValueAtTime(0.0001, at);
            og.gain.exponentialRampToValueAtTime(0.6 * loud, at + 0.012);
            og.gain.exponentialRampToValueAtTime(0.0001, at + 0.28);
            o.connect(og).connect(p);
            o.start(at); o.stop(at + 0.3);
        },
        /** Everything quiet at once (NOT-AUS, pause); later shots sound again. */
        silence() {
            if (!bus) return;
            const old = bus;
            old.gain.setTargetAtTime(0, ctx.currentTime, 0.03);
            setTimeout(() => { try { old.disconnect(); } catch (_) { /* gone already */ } }, 400);
            ctx = null; bus = null; // built again with the next shot
        },
    };
}
