// ── Feature: Songtext löst Effekte aus ───────────────────────────────────────
// „Bei ‚Fire‘ kommen Flammen“: words of the recognised lyrics fire flames,
// fireworks, CO₂, confetti, strobe or a blackout. Switch and editable word list
// under the KI-Songtext box. Logic: src/LyricTriggers.js; the shots are played
// by features/cueEffects.js, features/fireworks.js and app/liveShow.js.

import { extras, setExtra, switchRow, button } from '../ExtrasUi.js';
import { DEFAULT_LYRIC_RULES, LYRIC_EFFECTS, parseRules, songLyricEvents } from '../LyricTriggers.js';
import { formatCueTime } from '../Cues.js';

export const id = 'lyric-effects';

export function init(host) {
    const CFG = extras(host.CFG);
    const anchor = document.getElementById('param-lyric-sync-enable')?.closest('label');
    if (!anchor) return {};

    const box = document.createElement('div');
    box.id = 'group-lyric-effects';
    const more = document.createElement('details');
    more.className = 'more';
    const sum = document.createElement('summary');
    sum.textContent = 'Wörter und Effekte';
    const rows = document.createElement('div');
    rows.className = 'lyric-rules';
    const status = document.createElement('div');
    status.className = 'hint';
    status.id = 'lyric-effects-status';
    status.setAttribute('aria-live', 'polite');

    let rules = parseRules(CFG.lyricRules);
    const store = () => { setExtra(CFG, 'lyricRules', JSON.stringify(rules)); shown = null; };

    function render() {
        rows.replaceChildren(...rules.map((r, i) => {
            const row = document.createElement('div');
            row.className = 'lyric-rule';
            const words = document.createElement('input');
            Object.assign(words, { type: 'text', value: r.words, placeholder: 'Wörter, mit Komma getrennt', title: 'Wörter, mit Komma getrennt. Endungen zählen mit: „burn“ trifft auch „burning“.' });
            words.setAttribute('aria-label', `Wörter der Regel ${i + 1}`);
            words.addEventListener('change', () => { r.words = words.value; store(); });
            const sel = document.createElement('select');
            sel.setAttribute('aria-label', `Effekt der Regel ${i + 1}`);
            for (const [v, label] of Object.entries(LYRIC_EFFECTS)) sel.append(new Option(label, v));
            sel.value = r.effect;
            sel.addEventListener('change', () => { r.effect = sel.value; store(); });
            row.append(words, sel, button('✕', { title: 'Regel löschen', onClick: () => { rules.splice(i, 1); store(); render(); } }));
            return row;
        }));
    }
    const btns = document.createElement('div');
    btns.className = 'btn-row';
    btns.append(
        button('+ Regel', { id: 'btn-lyric-rule-add', onClick: () => { rules.push({ words: '', effect: 'pyro' }); store(); render(); rows.lastElementChild?.querySelector('input')?.focus(); } }),
        button('Standard', { title: 'Die mitgelieferten Regeln wiederherstellen', onClick: () => { rules = DEFAULT_LYRIC_RULES.map(r => ({ ...r })); store(); render(); } }),
    );
    more.append(sum, rows, btns);
    box.append(switchRow(CFG, {
        id: 'param-lyric-effects', key: 'lyricEffects', label: 'Songtext löst Effekte aus',
        title: 'Wird im Song zum Beispiel „Fire“ gesungen, kommen Flammen. Braucht einen erkannten Songtext.',
        onChange: () => { shown = null; },
    }), status, more);
    (document.getElementById('group-ai-lyrics') || anchor).after(box);
    render();

    let shown = null;
    return {
        frame() {
            const map = host.song.map(), events = songLyricEvents(map, CFG);
            const key = CFG.lyricEffects ? (map && map.songLyrics && map.songLyrics.length ? events : 'none') : 'off';
            if (key === shown) return;
            shown = key;
            more.hidden = key === 'off';
            if (key === 'off') status.textContent = '';
            else if (key === 'none') status.textContent = 'Dieser Song hat noch keinen Songtext. Oben auf „Songtext erkennen (KI)“ klicken.';
            else if (!events.length) status.textContent = 'Keins der Wörter kommt im Songtext vor.';
            else status.textContent = `${events.length} Treffer: ` + events.slice(0, 4).map(e => `${formatCueTime(e.t, 0)} „${e.word}“ ${LYRIC_EFFECTS[e.effect]}`).join(', ') + (events.length > 4 ? ' …' : '');
        },
    };
}
