// ── Fireworks sound (Web Audio, no sample files) ─────────────────────────────
// Rocket whoosh / whistle at launch, a deep boom with a long open-air echo at
// the burst, and crackling for glitter shells. Everything is synthesised from
// noise and oscillators, so nothing has to be downloaded.
// Goes straight to the speakers (not into the music analysis), or into the offline
// context of the video export.

export function createFireworksSound(getCtx) {
    let ctx = null, master = null, verb = null, noise = null, volume = 0.8;

    function setup() {
        const c = getCtx();
        if (!c) return null;
        if (c === ctx) return ctx;
        ctx = c;
        const comp = ctx.createDynamicsCompressor();
        comp.threshold.value = -10; comp.ratio.value = 4; comp.attack.value = 0.003; comp.release.value = 0.25;
        comp.connect(ctx.destination);
        master = ctx.createGain();
        master.gain.value = volume * 1.4;
        master.connect(comp);
        // open-air echo: a decaying noise impulse response
        verb = ctx.createConvolver();
        const len = Math.floor(ctx.sampleRate * 3.2);
        const ir = ctx.createBuffer(2, len, ctx.sampleRate);
        for (let ch = 0; ch < 2; ch++) {
            const d = ir.getChannelData(ch);
            for (let i = 0; i < len; i++) {
                const t = i / ctx.sampleRate;
                // a few slap-back echoes from buildings, then a long tail
                const slap = (Math.abs(t - 0.32) < 0.01 || Math.abs(t - 0.71) < 0.012) ? 2.2 : 1;
                d[i] = (Math.random() * 2 - 1) * Math.exp(-t * 1.6) * slap;
            }
        }
        verb.buffer = ir;
        const wet = ctx.createGain();
        wet.gain.value = 0.35;
        verb.connect(wet).connect(master);
        noise = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
        const nd = noise.getChannelData(0);
        for (let i = 0; i < nd.length; i++) nd[i] = Math.random() * 2 - 1;
        return ctx;
    }

    function out(pan, wet = 0.6) {
        const p = ctx.createStereoPanner ? ctx.createStereoPanner() : ctx.createGain();
        if (p.pan) p.pan.value = Math.max(-1, Math.min(1, pan));
        p.connect(master);
        if (wet > 0) {
            const s = ctx.createGain();
            s.gain.value = wet;
            p.connect(s).connect(verb);
        }
        return p;
    }

    function noiseSrc(at, dur) {
        const s = ctx.createBufferSource();
        s.buffer = noise;
        s.loop = true;
        s.start(at, Math.random() * 1.5);
        s.stop(at + dur);
        return s;
    }

    const env = (g, at, peak, attack, decay) => {
        g.gain.setValueAtTime(0.0001, at);
        g.gain.exponentialRampToValueAtTime(peak, at + attack);
        g.gain.exponentialRampToValueAtTime(0.0001, at + attack + decay);
    };

    return {
        setVolume(v) {
            volume = Math.max(0, v);
            if (master) master.gain.value = volume * 1.4;
        },
        /** Everything quiet at once (NOT-AUS, pause); later rockets sound again. */
        silence() {
            if (!master) return;
            const old = master;
            old.gain.setTargetAtTime(0, ctx.currentTime, 0.04);
            setTimeout(() => { try { old.disconnect(); } catch (_) { /* gone already */ } }, 500);
            ctx = null; master = null; // built again with the next rocket
        },
        /** Launch at `delay` s: rising whoosh (and sometimes a whistle) lasting `rise` s. */
        launch(pan, rise, delay = 0, whistle = false) {
            if (volume <= 0 || !setup()) return;
            const at = ctx.currentTime + delay;
            const bp = ctx.createBiquadFilter();
            bp.type = 'bandpass'; bp.Q.value = 2.5;
            bp.frequency.setValueAtTime(500, at);
            bp.frequency.exponentialRampToValueAtTime(2600, at + rise);
            const g = ctx.createGain();
            g.gain.setValueAtTime(0.0001, at);
            g.gain.exponentialRampToValueAtTime(0.35, at + 0.08);
            g.gain.exponentialRampToValueAtTime(0.06, at + rise * 0.8);
            g.gain.exponentialRampToValueAtTime(0.0001, at + rise);
            noiseSrc(at, rise + 0.05).connect(bp).connect(g).connect(out(pan, 0.2));
            if (whistle) {
                const o = ctx.createOscillator();
                o.type = 'sine';
                o.frequency.setValueAtTime(900, at);
                o.frequency.exponentialRampToValueAtTime(2400, at + rise * 0.95);
                const wg = ctx.createGain();
                wg.gain.setValueAtTime(0.0001, at);
                wg.gain.exponentialRampToValueAtTime(0.12, at + 0.15);
                wg.gain.setValueAtTime(0.12, at + rise * 0.85);
                wg.gain.exponentialRampToValueAtTime(0.0001, at + rise);
                o.connect(wg).connect(out(pan, 0.3));
                o.start(at); o.stop(at + rise + 0.05);
            }
        },
        /** Burst at `delay` s: deep thump + noise crack + echo. size 0.5..2. */
        boom(pan, size = 1, delay = 0) {
            if (volume <= 0 || !setup()) return;
            const at = ctx.currentTime + delay;
            const loud = Math.min(1.4, 0.6 + size * 0.4);
            // low thump you feel
            const o = ctx.createOscillator();
            o.type = 'sine';
            o.frequency.setValueAtTime(110, at);
            o.frequency.exponentialRampToValueAtTime(38, at + 0.35);
            const og = ctx.createGain();
            env(og, at, 0.9 * loud, 0.005, 0.9);
            o.connect(og).connect(out(pan, 0.5));
            o.start(at); o.stop(at + 1);
            // the crack
            const lp = ctx.createBiquadFilter();
            lp.type = 'lowpass';
            lp.frequency.setValueAtTime(3500, at);
            lp.frequency.exponentialRampToValueAtTime(220, at + 1.2);
            const ng = ctx.createGain();
            env(ng, at, 0.8 * loud, 0.003, 1.4);
            noiseSrc(at, 1.5).connect(lp).connect(ng).connect(out(pan, 0.9));
        },
        /** Glitter crackle: many tiny pops over `dur` s, starting after `delay` s. */
        crackle(pan, delay = 0, dur = 0.9, pops = 40) {
            if (volume <= 0 || !setup()) return;
            const hp = ctx.createBiquadFilter();
            hp.type = 'highpass'; hp.frequency.value = 1800;
            hp.connect(out(pan, 0.4));
            for (let i = 0; i < pops; i++) {
                const at = ctx.currentTime + delay + Math.random() * dur;
                const g = ctx.createGain();
                env(g, at, 0.12 + Math.random() * 0.25, 0.001, 0.025 + Math.random() * 0.03);
                noiseSrc(at, 0.07).connect(g).connect(hp);
            }
        },
    };
}
