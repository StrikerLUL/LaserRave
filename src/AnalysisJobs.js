// Background jobs for a loaded song: the beat/drop analysis worker and the
// optional Whisper lyrics worker. Moved out of main.js; the UI parts come in
// as callbacks.

let analysisJobId = 0;

/**
 * Runs src/analysis-worker.js. Resolves with the song map, or null when the
 * worker is unavailable or fails (the caller then analyses on the main thread).
 * @param {(percent:number, message:string)=>void} [onProgress]
 */
export function runAnalysisWorker(mono, sampleRate, onProgress = null) {
    return new Promise((resolve) => {
        let worker;
        try {
            worker = new Worker(new URL('./analysis-worker.js', import.meta.url), { type: 'module' });
        } catch (e) {
            console.warn('[Audio Analysis] Worker unavailable, analysing on main thread:', e);
            resolve(null);
            return;
        }
        const id = ++analysisJobId;
        const finish = (val) => { try { worker.terminate(); } catch (_) {} resolve(val); };
        worker.onerror = (e) => { console.warn('[Audio Analysis] Worker failed, analysing on main thread:', e.message || e); finish(null); };
        worker.onmessage = (e) => {
            const d = e.data || {};
            if (d.id !== id) return;
            if (d.type === 'progress') { if (onProgress) onProgress(d.percent, d.message); }
            else if (d.type === 'done') finish(d.result);
            else if (d.type === 'error') { console.warn('[Audio Analysis] Worker error:', d.message); finish(null); }
        };
        const copy = mono.slice(); // keep the caller's samples for the fallback path
        worker.postMessage({ type: 'analyze', id, mono: copy, sampleRate }, [copy.buffer]);
    });
}

// Whisper needs time to download/load the model. The limit is a stall limit:
// it restarts with every progress message, so a slow but running download is
// never cut off; only a worker that stops reporting is ended.
export const LYRICS_LOAD_TIMEOUT_MS = 90000;
export const LYRICS_STALL_TIMEOUT_MS = 120000;

let lyricsUiHook = null;
/** Called as hook(map, lyrics) when lyrics for a song map are ready. */
export function setLyricsUiHook(fn) { lyricsUiHook = fn; }

const statusListeners = new Set();
let lyricsStatus = { state: 'idle', message: '', percent: 0, map: null };
/** fn(status) on every change; status = {state:'idle'|'loading'|'running'|'done'|'empty'|'error', message, percent, map}. Returns an unsubscribe function. */
export function onLyricsStatus(fn) { statusListeners.add(fn); fn(lyricsStatus); return () => statusListeners.delete(fn); }
export function getLyricsStatus() { return lyricsStatus; }
function setStatus(st) {
    lyricsStatus = st;
    for (const fn of statusListeners) { try { fn(st); } catch (e) { console.error(e); } }
}

// One worker for all songs, so the model is loaded once per session; jobs
// run one after another (the next playlist song is analysed while the
// current one plays and must not stop the current song's lyrics).
let worker = null;
let workerModel = null;
let running = null;
const queue = [];

function dropWorker() {
    if (worker) { try { worker.terminate(); } catch (_) {} }
    worker = null; workerModel = null;
}

/** Removes queued jobs and stops the running one. */
export function cancelLyricsTranscription() {
    queue.length = 0;
    if (running) { running.stop(); running = null; dropWorker(); }
    setStatus({ state: 'idle', message: '', percent: 0, map: null });
}

/** True while lyrics for this song map are queued or being made. */
export function lyricsPendingFor(map) {
    return (running && running.map === map) || queue.some(j => j.map === map);
}

/**
 * Transcribes `samples` (mono) with Whisper in a worker and stores the result
 * as targetMap.songLyrics. Jobs are queued; a second request for the same map
 * replaces the queued one.
 * @param {object} [opts] {onDone, language:'english'|'german'|…, model:'base'|'tiny'}
 */
export function startLyricsTranscription(targetMap, samples, sampleRate, opts = {}) {
    if (typeof opts === 'function') opts = { onDone: opts };
    const { onDone = null, language = 'english', model = 'base' } = opts || {};
    if (typeof Worker === 'undefined') {
        setStatus({ state: 'error', message: 'Dein Browser kann die KI nicht starten (keine Web-Worker).', percent: 0, map: targetMap });
        return false;
    }
    const job = { map: targetMap, samples, sampleRate, onDone, language, model };
    const q = queue.findIndex(j => j.map === targetMap);
    if (q >= 0) queue.splice(q, 1, job);
    else if (running && running.map === targetMap) return true; // already on it
    else queue.push(job);
    if (!running) runNext();
    else setStatus({ state: 'loading', message: 'Wartet, bis der vorige Song fertig ist …', percent: 0, map: targetMap });
    return true;
}

function runNext() {
    const job = queue.shift();
    if (!job) return;
    const { map } = job;
    let timer = null;
    let finished = false;
    const stop = () => { finished = true; clearTimeout(timer); };
    running = { map, stop };
    const end = () => { stop(); if (running && running.map === map) running = null; setTimeout(runNext, 0); };
    const fail = (message) => {
        if (finished) return;
        dropWorker();
        console.warn('[AI Lyrics]', message);
        setStatus({ state: 'error', message, percent: 0, map });
        end();
    };
    const arm = (ms) => { clearTimeout(timer); timer = setTimeout(() => fail('Die KI antwortet nicht mehr (Zeitlimit). Bitte nochmal versuchen.'), ms); };

    if (worker && workerModel !== job.model) dropWorker();
    if (!worker) {
        try {
            worker = new Worker(new URL('./ai-worker.js', import.meta.url), { type: 'module' });
            workerModel = job.model;
        } catch (e) {
            fail('Dein Browser kann die KI nicht starten (keine Web-Worker).');
            return;
        }
    }
    arm(LYRICS_LOAD_TIMEOUT_MS);
    worker.onerror = (e) => fail(`KI-Fehler: ${(e && e.message) || 'Worker abgestürzt'}`);
    worker.onmessage = (e) => {
        if (finished) return;
        const d = e.data || {};
        if (d.type === 'progress') {
            arm(LYRICS_STALL_TIMEOUT_MS);
            setStatus({ state: d.stage === 'download' ? 'loading' : 'running', message: d.message || '', percent: d.percent || 0, map });
        } else if (d.type === 'ready') {
            arm(LYRICS_STALL_TIMEOUT_MS);
            setStatus({ state: 'running', message: 'Songtext wird erkannt …', percent: 0, map });
            const samples = job.samples;
            job.samples = null;
            worker.postMessage({ type: 'process', audioData: samples, sampleRate: job.sampleRate, language: job.language }, [samples.buffer]);
        } else if (d.type === 'error') {
            const net = /fetch|network|load|404|403|offline/i.test(d.message || '');
            fail(d.stage === 'download'
                ? (net ? 'Das KI-Modell konnte nicht geladen werden. Bist du online? (huggingface.co und cdn.jsdelivr.net müssen erreichbar sein)'
                       : `Das KI-Modell startet nicht: ${d.message || 'unbekannter Fehler'}`)
                : `Erkennung fehlgeschlagen: ${d.message || 'unbekannter Fehler'}`);
        } else if (d.type === 'done') {
            const lyrics = d.lyrics || [];
            if (!lyrics.length) {
                setStatus({ state: 'empty', message: 'Kein Gesang erkannt.', percent: 100, map });
            } else {
                map.songLyrics = lyrics;
                if (job.onDone) { try { job.onDone(lyrics); } catch (err) { console.error(err); } }
                if (lyricsUiHook) lyricsUiHook(map, lyrics);
                setStatus({ state: 'done', message: `${lyrics.length} Zeilen erkannt.`, percent: 100, map });
                console.log(`[AI Lyrics] ${lyrics.length} lyric lines ready`);
            }
            end();
        }
    };
    setStatus({ state: 'loading', message: 'KI wird gestartet …', percent: 0, map });
    worker.postMessage({ type: 'init', model: job.model });
}
