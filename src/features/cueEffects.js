// ── Feature: Flammen, CO₂ und Konfetti zum Song ──────────────────────────────
// Plays the effect timelines of a song (src/EffectTimeline.js): programmed cues
// ("pyro", "co2") or, without them, short shots on the bars of every drop.
// Fires when the playhead passes a shot, live and in the video export. A drop
// by hand (MIDI, remote, live input) fires everything once.
// Fireworks: src/features/fireworks.js, LED wall: src/features/ledVisuals.js.

import { extras } from '../ExtrasUi.js';
import { pyroTimeline, co2Timeline, confettiTimeline, passed, parsePyroValue, timelineKey, withLyrics } from '../EffectTimeline.js';
import { songLyricEvents } from '../LyricTriggers.js';
import { createPyroSound } from '../PyroSound.js';

export const id = 'cue-effects';

export function init(host) {
    const CFG = extras(host.CFG);
    const sound = createPyroSound(host.audio.effectCtx);
    const offline = () => !!(host.offline && host.offline());
    const blocked = () => !!(host.effects.blocked && host.effects.blocked());

    let key = null, words = null, plan = { pyro: [], co2: [], confetti: [] };
    /** The timelines of the current song, made again when its cues, drops or grid change. */
    function timelines() {
        const map = host.song.map(), k = timelineKey(map), sung = songLyricEvents(map, CFG);
        if (k !== key || sung !== words) {
            key = k; words = sung;
            plan = {
                pyro: withLyrics(pyroTimeline(map), sung, 'pyro', parsePyroValue('1')),
                co2: withLyrics(co2Timeline(map), sung, 'co2', { big: true }),
                confetti: withLyrics(confettiTimeline(map), sung, 'confetti', {}),
            };
        }
        return plan;
    }

    function flames(shot, auto) {
        if (!host.pyro.fire(shot, { auto }) || offline()) return;
        sound.setVolume(CFG.pyroVolume);
        for (const s of host.pyro.soundOf(shot)) sound.shot(s);
    }

    function rest() { // pause, end, jump: what has not fired yet does not fire any more
        host.pyro.cancel();
        host.effects.clearJets();
        sound.silence();
    }

    let wasPlaying = false, prevT = 0, wasDrop = false;
    return {
        /** By hand: { pyro: seconds, co2: true, confetti: true } */
        fire({ pyro = 0, co2 = false, confetti = false } = {}) {
            if (blocked()) return;
            if (pyro) flames({ pattern: 'alle', dur: pyro, span: 0 }, false);
            if (co2) host.effects.co2(true);
            if (confetti) host.effects.confetti();
        },
        showFrame() {
            const playing = host.song.playing();
            if (!playing) {
                if (wasPlaying) rest();
                wasPlaying = wasDrop = false;
                return;
            }
            const t = host.song.syncTime();
            if (!wasPlaying) prevT = t - 1e-6;
            else if (t < prevT || t - prevT > 1) { rest(); prevT = t; }
            wasPlaying = true;
            const from = prevT;
            prevT = t;
            const drop = host.song.manualDrop(), byHand = drop && !wasDrop;
            wasDrop = drop;
            if (blocked()) return;

            const p = host.song.live() ? { pyro: [], co2: [], confetti: [] } : timelines();
            for (const s of passed(p.pyro, from, t)) flames(s, true);
            for (const s of passed(p.co2, from, t)) host.effects.co2(s.big);
            if (CFG.confettiDrop) for (const s of passed(p.confetti, from, t)) host.effects.confetti(s.amount);
            if (byHand && !offline()) {
                // a drop cue of the song is in the timelines already
                const near = list => list.some(s => Math.abs(s.t - t) < 1);
                if (!near(p.pyro)) flames({ pattern: 'alle', dur: 1, span: 0 }, true);
                if (!near(p.co2)) host.effects.co2(true);
                if (CFG.confettiDrop && !near(p.confetti)) host.effects.confetti();
            }
        },
        effectsStop: () => sound.silence(),
        crowdGlow(color) {
            const g = host.pyro.glow() * Math.min(1.5, CFG.pyroIntensity);
            color.r += 0.6 * g; color.g += 0.24 * g; color.b += 0.06 * g;
        },
        exportSound(ctx, { start, end }) {
            if (host.pyro.userOff()) return;
            const snd = createPyroSound(() => ctx);
            snd.setVolume(CFG.pyroVolume);
            for (const shot of timelines().pyro) {
                for (const s of host.pyro.soundOf(shot)) {
                    let delay = shot.t + s.delay - start, dur = s.dur;
                    if (delay < 0) { dur += delay; delay = 0; } // burns already when the clip starts
                    if (dur > 0.1 && delay < end - start) snd.shot({ ...s, delay, dur });
                }
            }
        },
    };
}
