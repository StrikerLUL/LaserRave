// Runs the song analysis off the main thread so the UI and the show keep
// running while a long track is analysed.
import { analyzeAudioData } from './MusicAnalysis.js';

self.onmessage = (e) => {
    const { type, id, mono, sampleRate } = e.data || {};
    if (type !== 'analyze') return;
    try {
        const result = analyzeAudioData(mono, sampleRate, {
            onProgress: (percent, message) => self.postMessage({ type: 'progress', id, percent, message }),
        });
        const transfer = [];
        for (const v of Object.values(result)) if (v instanceof Float32Array) transfer.push(v.buffer);
        self.postMessage({ type: 'done', id, result }, transfer);
    } catch (err) {
        self.postMessage({ type: 'error', id, message: String(err && err.message || err) });
    }
};
