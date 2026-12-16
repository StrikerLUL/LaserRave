// ── Feature: KI-Songtext ─────────────────────────────────────────────────────
// Controls in "Laser-Schreiben" for the Whisper lyrics: a button that
// recognises the lyrics of the current song, language and model choice,
// "automatically for every song", and a status line with progress and errors
// (before, a failed or running recognition was invisible).
// The worker side is src/ai-worker.js + src/AnalysisJobs.js, the text
// clean-up src/LyricsText.js.

import { startLyricsTranscription, onLyricsStatus, lyricsPendingFor } from '../AnalysisJobs.js';
import { LYRICS_LANGUAGES, LYRICS_MODELS, loadLyricsSettings, saveLyricsSettings } from '../LyricsText.js';

export const id = 'ai-lyrics';

export function init(host) {
    const doc = document;
    const store = typeof localStorage !== 'undefined' ? localStorage : null;
    const settings = loadLyricsSettings(store);
    const anchor = doc.getElementById('param-lyric-sync-enable');
    const group = anchor && anchor.closest('.control-group');
    if (!group) return {};

    const opts = (obj, sel) => Object.entries(obj).map(([k, v]) =>
        `<option value="${k}"${k === sel ? ' selected' : ''}>${typeof v === 'string' ? v : v.label}</option>`).join('');
    const box = doc.createElement('div');
    box.id = 'group-ai-lyrics';
    box.className = 'ai-lyrics';
    box.innerHTML = `
      <button type="button" class="btn btn-glow" id="btn-lyrics-detect" title="Erkennt den Gesang des aktuellen Songs mit KI (Whisper) und schreibt ihn im Takt mit dem Laser.">🎤 Songtext erkennen (KI)</button>
      <div class="hint" id="lyrics-status" aria-live="polite"></div>
      <progress id="lyrics-progress" max="100" value="0" hidden></progress>
      <div class="field-row">
        <label for="param-lyrics-language">Sprache</label>
        <select id="param-lyrics-language" title="In welcher Sprache gesungen wird. Die KI rät sie nicht selbst.">${opts(LYRICS_LANGUAGES, settings.language)}</select>
      </div>
      <div class="field-row">
        <label for="param-lyrics-model">KI-Modell</label>
        <select id="param-lyrics-model" title="Das Modell wird beim ersten Mal geladen und dann im Browser gespeichert.">${opts(LYRICS_MODELS, settings.model)}</select>
      </div>
      <label class="toggle" title="Erkennt den Songtext bei jedem neu geladenen Song im Hintergrund.">
        <input type="checkbox" id="param-lyrics-auto"${settings.auto ? ' checked' : ''}> Bei jedem Song automatisch erkennen
      </label>`;
    anchor.closest('label').after(box);

    const $ = id => doc.getElementById(id);
    const statusEl = $('lyrics-status');
    const bar = $('lyrics-progress');
    const btn = $('btn-lyrics-detect');

    const save = () => {
        settings.language = $('param-lyrics-language').value;
        settings.model = $('param-lyrics-model').value;
        settings.auto = $('param-lyrics-auto').checked;
        saveLyricsSettings(store, settings);
    };
    for (const id of ['param-lyrics-language', 'param-lyrics-model', 'param-lyrics-auto']) $(id).addEventListener('change', save);

    let last = { state: 'idle', map: null };
    function render() {
        const map = host.song.map();
        const st = last;
        const mine = st.map && st.map === map;
        const busy = mine && (st.state === 'loading' || st.state === 'running');
        bar.hidden = !busy;
        if (busy) bar.value = st.percent || 0;
        const analysing = !!(map && map.isPlaceholder && host.song.buffer());
        btn.disabled = !!busy || analysing;
        const projOn = $('param-laserwriter-enable') && $('param-laserwriter-enable').checked;
        let text;
        if (mine && st.state !== 'idle') {
            text = st.message + (busy && st.percent ? ` ${Math.round(st.percent)} %` : '');
            if (st.state === 'done' && !projOn) text += ' Tipp: „Projektion aktiv“ einschalten, dann schreibt der Laser den Text.';
        } else if (map && Array.isArray(map.songLyrics) && map.songLyrics.length) {
            text = `Songtext da (${map.songLyrics.length} Zeilen).` + (projOn ? '' : ' „Projektion aktiv“ einschalten, damit der Laser ihn schreibt.');
        } else if (map && lyricsPendingFor(map)) {
            text = 'Wartet, bis der vorige Song fertig ist …';
        } else if (analysing) {
            text = 'Song wird noch analysiert …';
        } else if (!map || map.isPlaceholder) {
            text = 'Erst einen Song laden.';
        } else {
            text = 'Noch kein Songtext. Beim ersten Mal lädt die KI einmalig ihr Modell (Internet nötig).';
        }
        statusEl.textContent = text;
        statusEl.classList.toggle('is-error', mine && st.state === 'error');
    }
    onLyricsStatus(st => { last = st; render(); });
    $('param-laserwriter-enable')?.addEventListener('change', render);

    btn.addEventListener('click', () => {
        const map = host.song.map();
        const buf = host.song.buffer();
        if (!map || !buf || map.isPlaceholder) { render(); return; }
        save();
        const n = buf.length, ch = buf.numberOfChannels;
        const mono = new Float32Array(n);
        for (let c = 0; c < ch; c++) {
            const d = buf.getChannelData(c);
            for (let i = 0; i < n; i++) mono[i] += d[i] / ch;
        }
        startLyricsTranscription(map, mono, buf.sampleRate, {
            language: settings.language,
            model: settings.model,
            onDone: () => host.song.cacheMap && host.song.cacheMap(),
        });
    });

    render();
    // the song can change in many ways (playlist, drop-in, show file): notice it
    let shownMap = null;
    return {
        songPrepared: () => render(),
        frame: () => {
            const m = host.song.map();
            if (m === shownMap) return;
            shownMap = m;
            // show the new song's lyrics (also after the analysis swapped the map in)
            const ta = doc.getElementById('param-lyrics-json');
            if (ta) ta.value = m && Array.isArray(m.songLyrics) && m.songLyrics.length ? JSON.stringify(m.songLyrics, null, 2) : '';
            render();
        },
    };
}
