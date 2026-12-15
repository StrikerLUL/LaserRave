// ── Feature: LED-Wand mit Songtitel und Countdown ────────────────────────────
// The LED walls show the song name for a few seconds when a song starts and
// count the last 8 beats down before each drop („8 … 1 … DROP“).
// Switches in „Nebel & Leinwände“. Logic: src/ShowExtras.js

import { titleAlpha, dropCountdown } from '../ShowExtras.js';
import { extras, switchRow, gridOf, toggleList } from '../ExtrasUi.js';

export const id = 'led-wall-info';

function cleanName(name) {
    return String(name || '').replace(/\.[a-z0-9]{2,4}$/i, '').replace(/[_]+/g, ' ').trim();
}

/** Font size so `text` fits into `maxW` at most `size` px. */
function fit(ctx, text, size, maxW, weight = 800) {
    ctx.font = `${weight} ${size}px system-ui, sans-serif`;
    const w = ctx.measureText(text).width;
    if (w > maxW) {
        size = Math.max(10, Math.floor(size * maxW / w));
        ctx.font = `${weight} ${size}px system-ui, sans-serif`;
    }
    return size;
}

export function init(host) {
    const CFG = extras(host.CFG);
    const grid = gridOf('param-screen-bright');
    if (grid) {
        toggleList([
            switchRow(CFG, { id: 'param-led-title', key: 'ledTitle', label: 'Songtitel auf der LED-Wand', title: 'Zeigt am Anfang jedes Songs ein paar Sekunden den Songnamen.' }),
            switchRow(CFG, { id: 'param-led-countdown', key: 'ledCountdown', label: 'Countdown vor dem Drop', title: 'Zählt die letzten 8 Beats vor jedem Drop auf der LED-Wand runter.' }),
        ], { grid });
    }

    let holding = false;
    return {
        ledHold: () => holding,
        ledOverlay(ctx, w, h) {
            holding = false;
            if (!host.song.playing() || !host.song.map()) return;
            const t = host.song.syncTime();
            ctx.save();
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            if (CFG.ledTitle) {
                const a = titleAlpha(t);
                const name = cleanName(host.song.name()).toUpperCase();
                if (a > 0.01 && name) {
                    holding = a > 0.5;
                    ctx.globalAlpha = a;
                    ctx.fillStyle = 'rgba(0,0,0,0.55)';
                    ctx.fillRect(0, h * 0.3, w, h * 0.4);
                    fit(ctx, name, 52, w * 0.9);
                    ctx.shadowColor = '#fff';
                    ctx.shadowBlur = 14;
                    ctx.fillStyle = '#ffffff';
                    ctx.fillText(name, w / 2, h / 2);
                }
            }
            if (CFG.ledCountdown) {
                const cd = dropCountdown(t, host.song.dropTimes(), host.song.bpm(), 8);
                if (cd) {
                    holding = true;
                    ctx.globalAlpha = 1;
                    ctx.fillStyle = 'rgba(0,0,0,0.6)';
                    ctx.fillRect(0, 0, w, h);
                    ctx.shadowBlur = 20;
                    if (cd.n === 0) {
                        const on = Math.floor(cd.frac * 8) % 2 === 0;
                        ctx.fillStyle = on ? '#ffffff' : '#ff2050';
                        ctx.shadowColor = ctx.fillStyle;
                        fit(ctx, 'DROP', 150, w * 0.9, 900);
                        ctx.fillText('DROP', w / 2, h / 2);
                    } else {
                        const pulse = 1 + (1 - cd.frac) * 0.35;
                        ctx.fillStyle = cd.n <= 2 ? '#ff3060' : '#ffffff';
                        ctx.shadowColor = ctx.fillStyle;
                        ctx.font = `900 ${Math.round(150 * pulse)}px system-ui, sans-serif`;
                        ctx.fillText(String(cd.n), w / 2, h / 2 + 6);
                    }
                }
            }
            ctx.restore();
        },
    };
}
