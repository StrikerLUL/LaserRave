// Offline video export (4K WebM via Mediabunny). The show is rendered frame
// by frame at a fixed step, so the file is identical however fast the
// machine is. main.js supplies the hooks that move the playhead and draw.

import {
    Output, WebMOutputFormat, StreamTarget, BufferTarget,
    CanvasSource, AudioBufferSource, canEncodeVideo, canEncodeAudio,
} from 'mediabunny';

export const VIDEO_CODECS = ['vp9', 'vp8', 'av1'];

/** First codec the browser can encode at this size, or null. */
export async function pickVideoCodec(canEncode, { width, height, fps, bitrate = 40e6 }, codecs = VIDEO_CODECS) {
    for (const c of codecs) {
        try {
            if (await canEncode(c, { width, height, frameRate: fps, bitrate })) return c;
        } catch (e) { /* try the next one */ }
    }
    return null;
}

/** Text for the progress line, e.g. "Rendern: 300 / 3600 Bilder · noch ca. 2:05". */
export function progressText(frame, total, elapsedSec) {
    const tpf = elapsedSec / Math.max(1, frame + 1);
    const left = Math.max(0, Math.round((total - frame) * tpf));
    const mm = Math.floor(left / 60), ss = String(left % 60).padStart(2, '0');
    return { status: `Rendern: ${frame} / ${total} Bilder`, eta: `noch ca. ${mm}:${ss}` };
}

/**
 * @param {object} o
 *   audioBuffer, canvas, width, height, fps, silent,
 *   ui: { overlay, progress, status, eta },
 *   begin(), renderFrame(frameTime), end(),
 *   fileName (optional), onFrame(frameTime) (optional, e.g. camera path)
 */
export async function runVideoExport(o) {
    const { audioBuffer, canvas, width, height, fps, ui } = o;
    const totalFrames = Math.floor(audioBuffer.duration * fps);
    const fileName = o.fileName || 'lasershow_4k_export.webm';
    const show = (v) => { if (ui.overlay) ui.overlay.style.display = v ? 'flex' : 'none'; };
    const say = (txt) => { if (ui.status) ui.status.innerText = txt; };
    show(true);
    say(`4K-Export wird vorbereitet … [0 / ${totalFrames} Bilder]`);

    const videoCodec = await pickVideoCodec(canEncodeVideo, { width, height, fps });
    if (!videoCodec) {
        alert('4K-Export (WebCodecs) wird von diesem Browser nicht unterstützt.');
        show(false);
        return false;
    }

    let writableStream = null;
    try {
        if (window.showSaveFilePicker) {
            const fileHandle = await window.showSaveFilePicker({
                suggestedName: fileName,
                types: [{ description: 'WebM-Video', accept: { 'video/webm': ['.webm'] } }],
            });
            writableStream = await fileHandle.createWritable();
        } else {
            alert('Hinweis: Dieser Browser kann die Aufnahme nicht direkt auf die Festplatte schreiben, sie wird im Arbeitsspeicher gehalten. Lange Videos können den Speicher sprengen. Chrome oder Edge wird empfohlen.');
        }
    } catch (e) {
        console.warn('Save dialog cancelled', e);
        show(false);
        return false;
    }

    o.begin();
    const target = writableStream ? new StreamTarget(writableStream, { chunked: true }) : new BufferTarget();
    const output = new Output({ format: new WebMOutputFormat(), target });
    const canvasSource = new CanvasSource(canvas, { codec: videoCodec, bitrate: 40e6 });
    output.addVideoTrack(canvasSource, { frameRate: fps });

    let audioSource = null;
    if (!o.silent && typeof AudioBuffer !== 'undefined' && audioBuffer instanceof AudioBuffer) {
        try {
            if (await canEncodeAudio('opus', { numberOfChannels: audioBuffer.numberOfChannels, sampleRate: audioBuffer.sampleRate, bitrate: 192e3 })) {
                audioSource = new AudioBufferSource({ codec: 'opus', bitrate: 192e3 });
                output.addAudioTrack(audioSource);
            }
        } catch (e) { console.warn('[4K Export] audio track skipped', e); }
    }

    const startRealTime = performance.now();
    let ok = false;
    try {
        await output.start();
        if (audioSource) {
            await audioSource.add(audioBuffer);
            audioSource.close();
        }
        for (let f = 0; f < totalFrames; f++) {
            const frameTime = f / fps;
            if (o.onFrame) o.onFrame(frameTime);
            o.renderFrame(frameTime);
            // Encodes the canvas; awaiting respects the encoder's backpressure
            await canvasSource.add(frameTime, 1 / fps, { keyFrame: f % (fps * 2) === 0 });
            if (f % 5 === 0) {
                if (ui.progress) ui.progress.style.width = (f / totalFrames) * 100 + '%';
                const p = progressText(f, totalFrames, (performance.now() - startRealTime) / 1000);
                say(p.status);
                if (ui.eta) ui.eta.innerText = p.eta;
                await new Promise(r => setTimeout(r, 0)); // let the UI update
            }
        }
        say('Videodatei wird abgeschlossen …');
        canvasSource.close();
        await output.finalize(); // also closes the file stream
        ok = true;
    } catch (e) {
        console.error('4K render loop failed:', e);
        try { await output.cancel(); } catch (_) {}
        alert('Rendern fehlgeschlagen. Dieser Browser unterstützt WebCodecs oder Canvas-Export nicht vollständig.');
    }

    if (ok && !writableStream && target.buffer) {
        const url = URL.createObjectURL(new Blob([target.buffer], { type: 'video/webm' }));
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
    return ok;
}
