// ── Feature: LED-Wand-Visuals ────────────────────────────────────────────────
// Moving pictures on the LED walls that follow the music: tunnel, waves,
// rays, tiles and plasma, in the lasers' colours, in time with the beat.
// „Automatisch“ picks one per song part (calm in the intro, a tunnel that
// speeds up in the build-up, rays and tiles in the drop) and changes every
// 8 bars. „Klassisch“ keeps the old bars and ring. An uploaded video still
// wins over all of them. Select in „Nebel & Leinwände“; „LED-Wand“ cues of
// the show switch the picture at their time. Logic: src/LedVisuals.js

import { VISUALS, pickVisual, partAt, makePalette, hitEnvelope, drawVisual } from '../LedVisuals.js';
import { extras, selectRow } from '../ExtrasUi.js';
import { ledCueAt } from '../Cues.js';

export const id = 'led-visuals';

export function init(host) {
    const CFG = extras(host.CFG);
    if (!VISUALS[CFG.ledVisual]) CFG.ledVisual = 'auto';

    const anchor = document.getElementById('param-screen-bright')?.closest('.control-group');
    if (anchor) {
        anchor.after(selectRow(CFG, {
            id: 'param-led-visual', key: 'ledVisual', label: 'LED-Wand-Bild', options: VISUALS,
            title: 'Was die LED-Wände zeigen. „Automatisch“ wechselt das Bild passend zum Songteil (Intro, Build-up, Drop …).',
        }));
    }

    const scratch = typeof document !== 'undefined' ? document.createElement('canvas') : null;
    let ownColors = false;

    return {
        ledOwnColors: () => ownColors,
        ledPicture(ctx, w, h, info) {
            const playing = host.song.playing();
            const map = host.song.map();
            const t = playing ? host.song.syncTime() : performance.now() / 1000;
            const beat = host.song.beatPhase();
            const part = playing && map ? partAt(map.sections, t) : { type: 'intro', index: 0, progress: 0 };
            // a "led" cue of the show wins over the menu until the next one (or "auto")
            const fromCue = playing && map ? ledCueAt(map.cues, t) : null;
            const name = pickVisual(fromCue || CFG.ledVisual, { part: part.type, beat, partIndex: part.index });
            if (name === 'klassisch') { ownColors = false; return false; }
            const theme = CFG.themes && CFG.theme !== 'dynamic' ? CFG.themes[CFG.theme] : null;
            const drew = drawVisual(ctx, w, h, name, {
                t, dt: info.dt, beat,
                energy: info.energy, bass: info.bass, mid: info.mid, high: info.high,
                hit: playing ? hitEnvelope(beat) : 0.3,
                drop: !!info.isPeakDrop || part.type === 'drop',
                part: part.type, progress: part.progress,
                palette: makePalette(theme, info.hues),
                media: name === 'eigene' && host.ledMedia ? host.ledMedia() : null,
            }, scratch);
            ownColors = drew;
            return drew;
        },
    };
}
