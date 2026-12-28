// Offline video export (MP4 or WebM via Mediabunny). The show is rendered
// frame by frame at a fixed step, so the file is identical however fast the
// machine is. src/app/videoExportRun.js supplies the hooks that move the
// playhead and draw; this module knows sizes, clip ranges, codecs and the file.

import {
    Output, WebMOutputFormat, Mp4OutputFormat, StreamTarget, BufferTarget,
    CanvasSource, AudioBufferSource, canEncodeVideo, canEncodeAudio,
} from 'mediabunny';

export const VIDEO_CODECS = ['vp9', 'vp8', 'av1'];

/** Picture sizes on offer. */
export const EXPORT_SIZES = {
    uhd: { label: 'Quer 4K (YouTube)', width: 3840, height: 2160, bitrate: 40e6, name: '4k' },
    fhd: { label: 'Quer Full HD (schneller)', width: 1920, height: 1080, bitrate: 16e6, name: 'fullhd' },
    portrait: { label: 'Hochformat 9:16 (TikTok, Reels, Shorts)', width: 1080, height: 1920, bitrate: 16e6, name: 'hochformat' },
};
export const EXPORT_RANGES = { song: 'Ganzer Song', drop: 'Nur der Drop (30 Sekunden)', part: 'Der Songteil an der Abspielposition' };

/** Quick look before the long export: small picture, 30 fps, stays in the memory. */
export const PREVIEW = { wide: { width: 640, height: 360 }, tall: { width: 360, height: 640 }, bitrate: 2.2e6, fps: 30, label: 'Vorschau' };
export const EXPORT_FILES = { mp4: 'MP4 (läuft überall)', webm: 'WebM' };

/** What each container can hold, best first. */
const CONTAINERS = {
    mp4: { ext: 'mp4', mime: 'video/mp4', label: 'MP4-Video', video: ['avc'], audio: ['aac', 'opus'], make: clip => new Mp4OutputFormat(clip ? { fastStart: 'in-memory' } : {}) },
    webm: { ext: 'webm', mime: 'video/webm', label: 'WebM-Video', video: VIDEO_CODECS, audio: ['opus'], make: () => new WebMOutputFormat() },
};

export const CLIP_SECONDS = 30, CLIP_LEAD = 8;

/**
 * Start and end (s) of the exported part. "drop" starts a few seconds before
 * the strongest drop, so the build-up is in the clip.
 */
export function exportRange(range, duration, dropTime, { length = CLIP_SECONDS, lead = CLIP_LEAD, part = null } = {}) {
    if (range === 'part' && part && part.end > part.start) return { start: Math.max(0, part.start), end: Math.min(duration, part.end) };
    if (range !== 'drop' || !(duration > length)) return { start: 0, end: duration };
    const drop = Number.isFinite(dropTime) ? dropTime : 0;
    const start = Math.max(0, Math.min(drop - lead, duration - length));
    return { start, end: start + length };
}

/**
 * What the preview shows. A short range is shown whole; of a long one a few
 * seconds of every part, so a whole song is checked in about a minute.
 * @param {{start:number, end:number}} clip from exportRange
 * @param {Array<{start:number, end:number}>} parts song parts (seconds)
 * @returns {Array<{start:number, end:number}>}
 */
export function previewSegments(clip, parts, { whole = 32, each = 4, max = 10 } = {}) {
    if (clip.end - clip.start <= whole) return [{ ...clip }];
    let list = (parts || []).filter(p => p.end - p.start >= 2 && p.start < clip.end && p.end > clip.start);
    if (list.length < 3) { // no parts known: evenly spread
        const step = (clip.end - clip.start) / 8;
        list = Array.from({ length: 8 }, (_, i) => ({ start: clip.start + i * step, end: clip.start + (i + 1) * step }));
    }
    while (list.length > max) { // drop the shortest ones first
        const shortest = list.reduce((a, b) => (b.end - b.start < a.end - a.start ? b : a));
        list = list.filter(p => p !== shortest);
    }
    return list.map(p => ({ start: Math.max(clip.start, p.start), end: Math.min(clip.end, p.end, Math.max(clip.start, p.start) + each) }));
}

/** Song time of every frame of the segments: [{ t, cut }] (cut = first frame after a jump). */
export function segmentFrames(segments, fps) {
    const out = [];
    for (const s of segments) {
        const n = Math.max(1, Math.round((s.end - s.start) * fps));
        for (let f = 0; f < n; f++) out.push({ t: s.start + f / fps, cut: f === 0 });
    }
    return out;
}

/** Plays the segments of an AudioBuffer one after the other. */
export function joinSegments(buffer, segments, makeBuffer) {
    const parts = segments.map(s => sliceAudio(buffer, s.start, s.end, makeBuffer));
    const out = makeBuffer(buffer.numberOfChannels, parts.reduce((a, p) => a + p.length, 0), buffer.sampleRate);
    for (let c = 0; c < buffer.numberOfChannels; c++) {
        const dst = out.getChannelData(c);
        let at = 0;
        for (const p of parts) { dst.set(p.getChannelData(c), at); at += p.length; }
    }
    return out;
}

/**
 * Vertical field of view for a picture that is narrower than the 16:9 view the
 * camera was set up for: opens up so a good part of the stage width stays in.
 */
export function exportFov(fov, aspect, keep = 0.62, max = 95) {
    const REF = 16 / 9;
    if (!(aspect > 0) || aspect >= REF * 0.99) return fov;
    const halfW = Math.tan(fov * Math.PI / 360) * REF * keep;
    const wide = Math.atan(halfW / aspect) * 360 / Math.PI;
    return Math.max(fov, Math.min(max, wide));
}

/** Copies seconds start..end of an AudioBuffer, with short fades so a clip does not click. */
export function sliceAudio(buffer, start, end, makeBuffer) {
    const sr = buffer.sampleRate;
    const a = Math.max(0, Math.round(start * sr)), b = Math.min(buffer.length, Math.round(end * sr));
    const n = Math.max(1, b - a);
    const out = makeBuffer(buffer.numberOfChannels, n, sr);
    const fadeIn = a > 0 ? Math.min(n, Math.round(0.03 * sr)) : 0;
    const fadeOut = b < buffer.length ? Math.min(n, Math.round(0.6 * sr)) : 0;
    for (let c = 0; c < buffer.numberOfChannels; c++) {
        const src = buffer.getChannelData(c), dst = out.getChannelData(c);
        for (let i = 0; i < n; i++) dst[i] = src[a + i];
        for (let i = 0; i < fadeIn; i++) dst[i] *= i / fadeIn;
        for (let i = 0; i < fadeOut; i++) dst[n - 1 - i] *= i / fadeOut;
    }
    return out;
}

/**
 * Turns loud peaks down (in place) so that song + effects never clip. Works in
 * short blocks: the volume glides down before a peak and back up after it.
 * @param {Float32Array[]} channels
 */
export function limitPeaks(channels, { ceiling = 0.98, block = 256, attackBlocks = 2, releaseBlocks = 60 } = {}) {
    const len = channels[0].length, n = Math.ceil(len / block);
    const gain = new Float32Array(n + 1).fill(1); // at the block borders
    for (let i = 0; i < n; i++) {
        let peak = 0;
        for (const ch of channels) for (let k = i * block, e = Math.min(len, k + block); k < e; k++) peak = Math.max(peak, Math.abs(ch[k]));
        const need = peak > ceiling ? ceiling / peak : 1;
        gain[i] = Math.min(gain[i], need); gain[i + 1] = Math.min(gain[i + 1], need);
    }
    for (let i = 1; i <= n; i++) gain[i] = Math.min(gain[i], gain[i - 1] + 1 / releaseBlocks);
    for (let i = n - 1; i >= 0; i--) gain[i] = Math.min(gain[i], gain[i + 1] + 1 / attackBlocks);
    for (let i = 0; i < n; i++) {
        const a = gain[i], b = gain[i + 1];
        if (a === 1 && b === 1) continue;
        for (const ch of channels) for (let k = i * block, e = Math.min(len, k + block); k < e; k++) ch[k] *= a + (b - a) * (k - i * block) / block;
    }
    return channels;
}

/** First codec the browser can encode at this size, or null. */
export async function pickVideoCodec(canEncode, { width, height, fps, bitrate = 40e6 }, codecs = VIDEO_CODECS) {
    for (const c of codecs) {
        try {
            if (await canEncode(c, { width, height, frameRate: fps, bitrate })) return c;
        } catch (e) { /* try the next one */ }
    }
    return null;
}

/**
 * Container + video codec for the wanted file type; falls back to the other
 * one when the browser cannot encode it (e.g. no H.264 at 4K).
 * @returns {Promise<{type:string, codec:string}|null>}
 */
export async function pickContainer(canEncode, wanted, size) {
    const order = wanted === 'webm' ? ['webm', 'mp4'] : ['mp4', 'webm'];
    for (const type of order) {
        const codec = await pickVideoCodec(canEncode, size, CONTAINERS[type].video);
        if (codec) return { type, codec };
    }
    return null;
}

/** File name without characters Windows does not allow. */
export function exportFileName(song, { size = 'uhd', range = 'song', ext = 'mp4' } = {}) {
    const base = String(song || '').replace(/\.[a-z0-9]{2,4}$/i, '').replace(/[\\/:*?"<>|\u0000-\u001f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80);
    return `${base || 'LaserRave'} - Lasershow${range === 'drop' ? ' Drop' : range === 'part' ? ' Teil' : ''} ${(EXPORT_SIZES[size] || EXPORT_SIZES.uhd).name}.${ext}`;
}

/** Text for the progress line, e.g. "Rendern: 300 / 3600 Bilder · noch ca. 2:05". */
export function progressText(frame, total, elapsedSec) {
    const tpf = elapsedSec / Math.max(1, frame + 1);
    const left = Math.max(0, Math.round((total - frame) * tpf));
    const mm = Math.floor(left / 60), ss = String(left % 60).padStart(2, '0');
    return { status: `Rendern: ${frame} / ${total} Bilder`, eta: `noch ca. ${mm}:${ss}` };
}

async function pickAudioCodec(codecs, buffer) {
    for (const c of codecs) {
        try {
            if (await canEncodeAudio(c, { numberOfChannels: buffer.numberOfChannels, sampleRate: buffer.sampleRate, bitrate: 192e3 })) return c;
        } catch (e) { /* try the next one */ }
    }
    return null;
}

/**
 * @param {object} o
 *   audioBuffer, canvas, fps, silent, songName,
 *   size: key of EXPORT_SIZES, file: 'mp4' | 'webm', range: 'song' | 'drop' | 'part', dropTime,
 *   part: {start, end} for range 'part',
 *   makeBuffer(channels, length, sampleRate) → AudioBuffer,
 *   mixAudio({start, end}) → AudioBuffer: sound track with the effects (optional, may return null),
 *   ui: { overlay, progress, status, eta, title },
 *   begin({width, height}), renderFrame(songTime) (may return a promise), end(),
 *   cancelled() → true to stop
 * @returns {Promise<{ok:boolean, notes:string[], fileName?:string}>}
 */
export async function runVideoExport(o) {
    const { audioBuffer, canvas, fps, ui } = o;
    const size = EXPORT_SIZES[o.size] || EXPORT_SIZES.uhd;
    const { width, height, bitrate } = size;
    const clip = exportRange(o.range, audioBuffer.duration, o.dropTime, { part: o.part });
    const isClip = clip.end - clip.start < audioBuffer.duration - 0.01;
    const totalFrames = Math.floor((clip.end - clip.start) * fps);
    const notes = [];
    const show = (v) => { if (ui.overlay) ui.overlay.style.display = v ? 'flex' : 'none'; };
    const say = (txt) => { if (ui.status) ui.status.innerText = txt; };
    if (ui.title) ui.title.innerText = `Video wird erstellt (${size.label})`;
    if (ui.progress) ui.progress.style.width = '0%';
    if (ui.eta) ui.eta.innerText = '';
    show(true);
    say(`Export wird vorbereitet … [0 / ${totalFrames} Bilder]`);

    const picked = await pickContainer(canEncodeVideo, o.file, { width, height, fps, bitrate });
    if (!picked) {
        alert('Dieser Browser kann in dieser Größe kein Video erstellen. Nimm Chrome oder Edge, oder eine kleinere Größe.');
        show(false);
        return { ok: false, notes };
    }
    const box = CONTAINERS[picked.type];
    if (picked.type !== (o.file === 'webm' ? 'webm' : 'mp4')) notes.push(`${o.file === 'webm' ? 'WebM' : 'MP4'} geht in dieser Größe auf diesem Gerät nicht, das Video ist ${box.label}.`);
    const fileName = exportFileName(o.songName, { size: o.size, range: isClip ? o.range : 'song', ext: box.ext });

    let writableStream = null;
    try {
        if (window.showSaveFilePicker) {
            const fileHandle = await window.showSaveFilePicker({
                suggestedName: fileName,
                types: [{ description: box.label, accept: { [box.mime]: ['.' + box.ext] } }],
            });
            writableStream = await fileHandle.createWritable();
        } else if (!isClip) {
            alert('Hinweis: Dieser Browser kann das Video nicht direkt auf die Festplatte schreiben, es wird im Arbeitsspeicher gehalten. Lange Videos können den Speicher sprengen. Chrome oder Edge wird empfohlen.');
        }
    } catch (e) {
        console.warn('Save dialog cancelled', e);
        show(false);
        return { ok: false, notes };
    }

    const target = writableStream ? new StreamTarget(writableStream, { chunked: true }) : new BufferTarget();
    const output = new Output({ format: box.make(isClip), target });
    const canvasSource = new CanvasSource(canvas, { codec: picked.codec, bitrate });
    output.addVideoTrack(canvasSource, { frameRate: fps });

    let audioSource = null, track = null;
    if (!o.silent && typeof AudioBuffer !== 'undefined' && audioBuffer instanceof AudioBuffer) {
        if (o.mixAudio) {
            say('Ton wird gemischt …');
            try { track = await o.mixAudio(clip); } catch (e) {
                console.error('[Video-Export] effect sound failed', e);
                notes.push('Der Ton von Flammen und Feuerwerk hat nicht geklappt, im Video ist nur der Song.');
            }
        }
        if (!track) track = isClip ? sliceAudio(audioBuffer, clip.start, clip.end, o.makeBuffer) : audioBuffer;
        try {
            const codec = await pickAudioCodec(box.audio, track);
            if (codec) {
                audioSource = new AudioBufferSource({ codec, bitrate: 192e3 });
                output.addAudioTrack(audioSource);
                if (picked.type === 'mp4' && codec !== 'aac') notes.push('Der Browser kann kein AAC, der Ton liegt als Opus in der MP4. Manche Apps spielen das ohne Ton ab.');
            } else notes.push('Der Browser kann keinen Ton speichern, das Video ist stumm.');
        } catch (e) { console.warn('[Video-Export] audio track skipped', e); }
    }

    let ok = false, stopped = false;
    o.begin({ width, height });
    try {
        // run in: fades, flames and haze settle before the first saved frame
        const warm = Math.min(90, Math.floor(clip.start * fps));
        for (let f = warm; f > 0; f--) await o.renderFrame(clip.start - f / fps, true);
        if (!warm) for (let f = 0; f < 5; f++) await o.renderFrame(0, true);

        await output.start();
        if (audioSource) {
            await audioSource.add(track);
            audioSource.close();
        }
        const startRealTime = performance.now();
        for (let f = 0; f < totalFrames; f++) {
            if (o.cancelled && o.cancelled()) { stopped = true; break; }
            await o.renderFrame(clip.start + f / fps, false);
            // Encodes the canvas; awaiting respects the encoder's backpressure
            await canvasSource.add(f / fps, 1 / fps, { keyFrame: f % (fps * 2) === 0 });
            if (f % 5 === 0) {
                if (ui.progress) ui.progress.style.width = (f / totalFrames) * 100 + '%';
                const p = progressText(f, totalFrames, (performance.now() - startRealTime) / 1000);
                say(p.status);
                if (ui.eta) ui.eta.innerText = p.eta;
                await new Promise(r => setTimeout(r, 0)); // let the UI update
            }
        }
        if (stopped) {
            await output.cancel();
        } else {
            say('Videodatei wird abgeschlossen …');
            canvasSource.close();
            await output.finalize(); // also closes the file stream
            ok = true;
        }
    } catch (e) {
        console.error('Video export failed:', e);
        try { await output.cancel(); } catch (_) {}
        alert('Der Export ist fehlgeschlagen. Probier eine kleinere Größe oder Chrome / Edge.');
    }

    if (ok && !writableStream && target.buffer) {
        const url = URL.createObjectURL(new Blob([target.buffer], { type: box.mime }));
        const a = document.createElement('a');
        a.href = url;
        a.download = fileName;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        setTimeout(() => URL.revokeObjectURL(url), 10000);
    }
    show(false);
    o.end();
    return { ok, notes, fileName };
}

/**
 * Small preview of the export, kept in memory. Same hooks as runVideoExport,
 * plus `parts` (song parts in seconds).
 * @returns {Promise<{ok:boolean, blob?:Blob, segments?:Array, width?:number, height?:number}>}
 */
export async function runPreviewExport(o) {
    const { audioBuffer, canvas, ui } = o;
    const full = EXPORT_SIZES[o.size] || EXPORT_SIZES.uhd;
    const { width, height } = full.height > full.width ? PREVIEW.tall : PREVIEW.wide;
    const { fps, bitrate } = PREVIEW;
    const segments = previewSegments(exportRange(o.range, audioBuffer.duration, o.dropTime, { part: o.part }), o.parts);
    const frames = segmentFrames(segments, fps);
    const show = v => { if (ui.overlay) ui.overlay.style.display = v ? 'flex' : 'none'; };
    if (ui.title) ui.title.innerText = 'Vorschau wird erstellt';
    if (ui.progress) ui.progress.style.width = '0%';
    if (ui.status) ui.status.innerText = 'Wird vorbereitet …';
    if (ui.eta) ui.eta.innerText = '';
    const picked = await pickContainer(canEncodeVideo, 'webm', { width, height, fps, bitrate });
    if (!picked) {
        alert('Dieser Browser kann keine Videos erstellen. Nimm Chrome oder Edge.');
        return { ok: false };
    }
    show(true);
    const box = CONTAINERS[picked.type];
    const target = new BufferTarget();
    const output = new Output({ format: box.make(true), target });
    const video = new CanvasSource(canvas, { codec: picked.codec, bitrate });
    output.addVideoTrack(video, { frameRate: fps });
    let audio = null, track = null;
    if (!o.silent && typeof AudioBuffer !== 'undefined' && audioBuffer instanceof AudioBuffer) {
        try {
            track = joinSegments(audioBuffer, segments, o.makeBuffer);
            const codec = await pickAudioCodec(box.audio, track);
            if (codec) { audio = new AudioBufferSource({ codec, bitrate: 128e3 }); output.addAudioTrack(audio); }
        } catch (e) { console.warn('[Vorschau] ohne Ton', e); audio = null; }
    }
    let ok = false;
    o.begin({ width, height });
    try {
        await output.start();
        if (audio) { await audio.add(track); audio.close(); }
        const began = performance.now();
        for (let f = 0; f < frames.length; f++) {
            if (o.cancelled && o.cancelled()) break;
            const { t, cut } = frames[f];
            // the show moves in steps of 1/60 s: two steps per picture, and a short run-in after a jump
            for (let k = cut ? 30 : 1; k > 0; k--) await o.renderFrame(Math.max(0, t - k / 60), true);
            await o.renderFrame(t, false);
            await video.add(f / fps, 1 / fps, { keyFrame: cut });
            if (f % 5 === 0) {
                if (ui.progress) ui.progress.style.width = (f / frames.length) * 100 + '%';
                const p = progressText(f, frames.length, (performance.now() - began) / 1000);
                if (ui.status) ui.status.innerText = p.status;
                if (ui.eta) ui.eta.innerText = p.eta;
                await new Promise(r => setTimeout(r, 0));
            }
            if (f === frames.length - 1) ok = true;
        }
        if (ok) { video.close(); await output.finalize(); } else await output.cancel();
    } catch (e) {
        console.error('Preview failed:', e);
        ok = false;
        try { await output.cancel(); } catch (_) {}
        alert('Die Vorschau ist fehlgeschlagen.');
    }
    show(false);
    o.end();
    return ok ? { ok, blob: new Blob([target.buffer], { type: box.mime }), segments, width, height } : { ok: false };
}
