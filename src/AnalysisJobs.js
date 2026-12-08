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

// Whisper needs time to download/load the model; a short limit ended the
// worker before it was ever ready. Loading may take a minute on first use
// (cached afterwards); transcription gets time relative to the song length.
export const LYRICS_LOAD_TIMEOUT_MS = 90000;

let lyricsUiHook = null;
/** Called as hook(map, lyrics) when lyrics for a song map are ready. */
export function setLyricsUiHook(fn) { lyricsUiHook = fn; }

export function startLyricsTranscription(targetMap, samples, sampleRate, onDone = null) {
    let worker;
    try {
        worker = new Worker(new URL('./ai-worker.js', import.meta.url), { type: 'module' });
    } catch (e) {
        console.warn('[AI Lyrics] Worker unavailable:', e);
        return;
    }
    const songSec = samples.length / sampleRate;
    let timer = setTimeout(() => { console.warn('[AI Lyrics] Model load timed out'); worker.terminate(); }, LYRICS_LOAD_TIMEOUT_MS);
    worker.onerror = () => { clearTimeout(timer); worker.terminate(); };
    worker.onmessage = (e) => {
        const d = e.data || {};
        if (d.type === 'ready') {
            clearTimeout(timer);
            timer = setTimeout(() => { console.warn('[AI Lyrics] Transcription timed out'); worker.terminate(); },
                Math.max(60000, songSec * 3000));
            worker.postMessage({ type: 'process', audioData: samples, sampleRate }, [samples.buffer]);
        } else if (d.type === 'done') {
            clearTimeout(timer);
            worker.terminate();
            const lyrics = d.stems?.lyrics || [];
            if (!lyrics.length) return;
            targetMap.songLyrics = lyrics;
            if (onDone) onDone();
            if (lyricsUiHook) lyricsUiHook(targetMap, lyrics);
            console.log(`[AI Lyrics] ${lyrics.length} lyric lines ready`);
        }
    };
    worker.postMessage({ type: 'init' });
}
