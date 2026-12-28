// Video export inside the app: options in "Aufnahme & Export", the picture
// size / quality the renderer needs while exporting, and one frame at a time.
// The file itself (codecs, clip range, audio) is made in src/VideoExport.js.

import * as THREE from 'three';
import { runPreviewExport, runVideoExport, exportFov, sliceAudio, limitPeaks, EXPORT_SIZES, EXPORT_RANGES, EXPORT_FILES } from '../VideoExport.js';
import { strongestDropTime } from '../ShowExtras.js';
import { appState } from './state.js';
import { camera, glBloomPass, glComposer, renderer } from './scene.js';
import { exportQuality } from './laserAnimation.js';
import { pyroSettled } from './pyro.js';
import { features } from './playback.js';
import { togglePlay } from './transport.js';
import { animate } from './renderLoop.js';

const STORE_KEY = 'laserrave.export.v1';

/** Switches renderer, camera and post effects to the size of the video. */
export function beginExportView({ width, height }) {
    renderer.setAnimationLoop(null); // the real-time loop would move the show on between two frames
    appState.isRecording = true;
    appState.isOfflineRendering = true;
    appState.exportClockMs = performance.now();
    appState.exportView = { width, height, before: renderer.getSize(new THREE.Vector2()) };
    appState.manualDropUntil = 0;
    exportQuality(true); // full shadows and bloom, no automatic lowering
    renderer.setPixelRatio(1);
    renderer.setSize(width, height, false);
    if (glComposer) {
        if (glComposer.setPixelRatio) glComposer.setPixelRatio(1);
        glComposer.setSize(width, height);
        if (glBloomPass && glBloomPass.resolution) glBloomPass.resolution.set(width, height);
    }
    camera.aspect = width / height;
    camera.updateProjectionMatrix();
}

/** Back to the window: size, camera and the quality tier. */
export function endExportView() {
    // small again before the tier sets its pixel ratio (4K × 2 would not fit in memory)
    const before = appState.exportView && appState.exportView.before;
    if (before) renderer.setSize(before.x, before.y, false);
    appState.exportView = null;
    appState.playing = false;
    appState.isRecording = false;
    appState.isOfflineRendering = false;
    appState.manualDropUntil = 0;
    appState.lastFrameTs = 0;
    exportQuality(false);
    window.dispatchEvent(new Event('resize')); // remoteSync.js sets canvas, camera and composer
    renderer.setAnimationLoop(animate);
}

/**
 * Draws the show at song time t. Waits for the flames of the frame before
 * first, never after drawing: the browser may clear the canvas as soon as the
 * code gives up control, and the encoder would get an empty picture.
 * @param {boolean} [stepOnly] move the show on by 1/60 s without a picture (preview)
 */
export async function renderExportFrame(t, stepOnly = false) {
    await pyroSettled();
    await features.wait('exportFrame', t);
    appState.playbackStartOffset = t;
    appState.playing = true; // simulate live playback
    appState.skipPicture = stepOnly;
    try { animate(); } finally { appState.skipPicture = false; }
}

/** Vertical field of view for the export picture (portrait opens up), or null. */
export function exportViewFov(fov) {
    const v = appState.exportView;
    return v ? exportFov(fov, v.width / v.height) : null;
}

const makeBuffer = (channels, length, rate) => new AudioBuffer({ numberOfChannels: channels, length, sampleRate: rate });

/** The song (or the clip) mixed with the sound of flames and fireworks, at the same places as in the picture. */
export async function mixEffectSound({ start, end }) {
    const song = sliceAudio(appState.audioBuffer, start, end, makeBuffer);
    const ctx = new OfflineAudioContext(2, song.length, song.sampleRate);
    const src = ctx.createBufferSource();
    src.buffer = song;
    src.connect(ctx.destination);
    src.start(0);
    features.call('exportSound', ctx, { start, end });
    const out = await ctx.startRendering();
    limitPeaks([0, 1].map(c => out.getChannelData(c)));
    return out;
}

function loadOptions() {
    try { return JSON.parse(localStorage.getItem(STORE_KEY) || '{}') || {}; } catch (_) { return {}; }
}

function fillSelect(id, options, value) {
    const el = document.getElementById(id);
    if (!el) return null;
    el.replaceChildren(...Object.entries(options).map(([k, v]) => new Option(typeof v === 'string' ? v : v.label, k)));
    el.value = value in options ? value : Object.keys(options)[0];
    return el;
}

export function setupVideoExport() {
    const saved = loadOptions();
    const sel = {
        size: fillSelect('param-export-size', EXPORT_SIZES, saved.size),
        range: fillSelect('param-export-range', EXPORT_RANGES, saved.range),
        file: fillSelect('param-export-file', EXPORT_FILES, saved.file),
    };
    const fx = document.getElementById('param-export-fx');
    if (fx) fx.checked = saved.effectSound !== false;
    const options = () => ({ size: sel.size?.value || 'uhd', range: sel.range?.value || 'song', file: sel.file?.value || 'mp4', effectSound: !fx || fx.checked });
    for (const el of [...Object.values(sel), fx]) {
        if (el) el.addEventListener('change', () => { try { localStorage.setItem(STORE_KEY, JSON.stringify(options())); } catch (_) {} });
    }

    let cancel = false, busy = false;
    document.getElementById('btn-render-cancel')?.addEventListener('click', () => { cancel = true; });
    const note = document.getElementById('export-note');

    /** What both the export and its preview need. */
    function job() {
        const map = appState.songMap;
        const at = appState.playbackStartOffset;
        const parts = (map && map.sections || []).map(p => ({ start: p.startTime ?? p.start ?? 0, end: p.endTime ?? p.end ?? 0 }));
        return {
            ...options(),
            audioBuffer: appState.audioBuffer,
            canvas: renderer.domElement,
            songName: (appState.playlist[appState.playlistIndex] && appState.playlist[appState.playlistIndex].name) || (map && map.fileName) || '',
            dropTime: map ? strongestDropTime(map.sections) : null,
            parts,
            part: parts.find(p => at >= p.start && at < p.end) || null,
            makeBuffer,
            silent: !!document.getElementById('param-tiktok-silent')?.checked,
            ui: {
                overlay: document.getElementById('render-overlay'),
                title: document.getElementById('render-title'),
                progress: document.getElementById('render-progress-fill'),
                status: document.getElementById('render-status-text'),
                eta: document.getElementById('render-eta'),
            },
            begin: beginExportView,
            renderFrame: renderExportFrame,
            end: endExportView,
            cancelled: () => cancel,
        };
    }

    async function run(fn) {
        if (!appState.audioBuffer || busy) return;
        busy = true; cancel = false;
        let back = appState.playbackStartOffset;
        try {
            if (appState.playing) await togglePlay();
            back = appState.playbackStartOffset;
            await fn(job());
        } finally {
            appState.playbackStartOffset = back;
            busy = false;
        }
    }

    const startExport = () => run(async j => {
        const res = await runVideoExport({ ...j, fps: 60, mixAudio: j.effectSound ? mixEffectSound : null });
        if (note) {
            const lines = res.ok ? [`Fertig: ${res.fileName}`, ...res.notes] : cancel ? ['Export abgebrochen.'] : [];
            note.textContent = lines.join(' ');
            note.hidden = !lines.length;
        }
    });
    document.getElementById('btn-render').addEventListener('click', startExport);
    document.getElementById('btn-render-preview')?.addEventListener('click', () => run(async j => {
        const res = await runPreviewExport(j);
        if (res.ok) showPreview(res, j, startExport);
    }));
}

/** Plays the preview; from here the real export starts. */
function showPreview({ blob, segments, width, height }, job, startExport) {
    const box = document.createElement('dialog');
    box.id = 'export-preview';
    const url = URL.createObjectURL(blob);
    const title = document.createElement('h3');
    title.textContent = 'Vorschau';
    const video = document.createElement('video');
    Object.assign(video, { src: url, controls: true, autoplay: true, loop: true, playsInline: true, width, height });
    const text = document.createElement('p');
    text.className = 'hint';
    text.textContent = (segments.length > 1 ? `Je ein paar Sekunden aus ${segments.length} Songteilen, klein und mit 30 Bildern pro Sekunde. ` : 'Klein und mit 30 Bildern pro Sekunde. ')
        + 'Kamera, Licht und Effekte sind wie im fertigen Video, nur der Ton von Flammen und Feuerwerk fehlt.';
    const row = document.createElement('div');
    row.className = 'export-preview-row';
    const button = (label, cls, fn) => {
        const b = document.createElement('button');
        b.type = 'button'; b.className = cls; b.textContent = label;
        b.addEventListener('click', fn);
        return b;
    };
    row.append(
        button('Schließen', 'tl-btn', () => box.close()),
        button(`Passt, als ${EXPORT_SIZES[job.size].label} exportieren`, 'tl-btn is-main', () => { box.close(); startExport(); }),
    );
    box.append(title, video, text, row);
    box.addEventListener('close', () => { video.pause(); URL.revokeObjectURL(url); box.remove(); });
    document.body.append(box);
    box.showModal();
}
