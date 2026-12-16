// Pyro UI, timeline interaction, projection mapping, 4K offline render and photo mode.
// Split out of main.js (same code). main.js calls the setup function at the end of this
// file at the spot where this code used to run. Values that several modules change live in ./state.js.

import { CFG } from '../config.js';
import { runVideoExport } from '../VideoExport.js';
import { generatePhotoFilename, applyPhotoFilter } from '../PhotoMode.js';
import { appState } from './state.js';
import { timelineData } from '../main.js';
import {
    camera, glComposer, photoModeManager, renderer, scene
} from './scene.js';
import { firePyro } from './pyro.js';
import { getPlaybackTime } from './playback.js';
import { togglePlay } from './transport.js';
import { getInterpolatedValue, updateTimeline } from './timeline.js';
import { animate } from './renderLoop.js';
import { builderCamera, stageBuilder } from './controllers.js';

let draggingKf = null;
export function startDrag(kf, e) {
    draggingKf = kf;
    appState.selectedKeyframe = kf;
    updateTimeline();
}

export function saveScreenshot() {
  try {
    if (!renderer || !renderer.domElement || typeof renderer.domElement.toBlob !== 'function') {
        console.warn("Screenshot feature is not supported without a valid canvas domElement.");
        return;
    }
    renderer.domElement.toBlob((blob) => {
      if (!blob) return;
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.style.display = 'none';
      a.href = url;
      a.download = `lasershow_screenshot_${Date.now()}.png`;
      document.body.appendChild(a);
      a.click();
      setTimeout(() => {
        document.body.removeChild(a);
        URL.revokeObjectURL(url);
      }, 100);
    }, 'image/png');
  } catch (err) {
    console.error("Failed to capture screenshot:", err);
  }
}
// ─── Photo Mode Event Wiring & Snapshot Processing (R5) ──────
let elBtnPhotoMode; // set in setupStudioTools()
let elPhotoOverlay; // set in setupStudioTools()
let elPhotoCanvas; // set in setupStudioTools()
let elPhotoClose; // set in setupStudioTools()
let elPhotoResume; // set in setupStudioTools()
let elPhotoSave; // set in setupStudioTools()
let elPhotoFovSlider; // set in setupStudioTools()
let elPhotoFovVal; // set in setupStudioTools()
let elPhotoRollSlider; // set in setupStudioTools()
let elPhotoRollVal; // set in setupStudioTools()
let filterBtns; // set in setupStudioTools()

function renderPhotoSnapshot() {
    if (!renderer || !renderer.domElement) return;

    // Apply freecam FOV and Roll
    const prevFov = camera.fov;
    const prevRoll = camera.rotation.z;

    camera.fov = photoModeManager.freecam.fov;
    camera.rotation.z = (photoModeManager.freecam.rollDeg * Math.PI) / 180;
    camera.updateProjectionMatrix();

    // Render clean frame
    const activeCam = stageBuilder.active ? builderCamera : camera;
    renderer.render(scene, activeCam);

    // Copy to snapshot canvas
    if (!appState.rawSnapshotCanvas) {
        appState.rawSnapshotCanvas = document.createElement('canvas');
    }
    appState.rawSnapshotCanvas.width = renderer.domElement.width || 1280;
    appState.rawSnapshotCanvas.height = renderer.domElement.height || 720;
    const rawCtx = appState.rawSnapshotCanvas.getContext('2d');
    if (rawCtx) {
        rawCtx.drawImage(renderer.domElement, 0, 0);
    }

    // Apply currently selected filter to preview canvas
    if (elPhotoCanvas) {
        applyPhotoFilter(appState.rawSnapshotCanvas, photoModeManager.currentFilter, { destinationCanvas: elPhotoCanvas });
    }

    // Restore camera state for live rendering
    camera.fov = prevFov;
    camera.rotation.z = prevRoll;
    camera.updateProjectionMatrix();
}

function openPhotoMode() {
    photoModeManager.enter(appState.audioCtx);
    if (elPhotoOverlay) elPhotoOverlay.style.display = 'flex';

    // Initialize sliders from current camera
    photoModeManager.setFreecamParameters({
        fov: camera.fov || 60,
        rollDeg: 0
    });
    if (elPhotoFovSlider) elPhotoFovSlider.value = camera.fov || 60;
    if (elPhotoFovVal) elPhotoFovVal.textContent = `${Math.round(camera.fov || 60)}°`;
    if (elPhotoRollSlider) elPhotoRollSlider.value = 0;
    if (elPhotoRollVal) elPhotoRollVal.textContent = '0°';

    renderPhotoSnapshot();
}

function closePhotoMode() {
    photoModeManager.exit(appState.audioCtx);
    if (elPhotoOverlay) elPhotoOverlay.style.display = 'none';
}

export function setupStudioTools() {
    // ─────────────────────────────────────────────
    //  PYRO UI LISTENERS
    // ─────────────────────────────────────────────
    CFG.pyroIntensity = 1.0;
    CFG.windX = 0;
    CFG.windY = 0;
    document.getElementById('param-pyro').addEventListener('change', e => {
        appState.pyroEnabled = e.target.checked;
        if (!appState.pyroEnabled) appState.pyroSystems.forEach(ps => { ps.points.visible = false; });
        else firePyro(1.0); // short test shot, so you see right away that it works
    });
    document.getElementById('param-pyro-flame').addEventListener('change', e => { appState.pyroFlameEnabled = e.target.checked; });
    document.getElementById('param-pyro-spark').addEventListener('change', e => { appState.pyroSparkEnabled = e.target.checked; });
    document.getElementById('param-pyro-intensity').addEventListener('input', e => {
        CFG.pyroIntensity = +e.target.value / 100;
        document.getElementById('val-pyro-intensity').textContent = e.target.value + '%';
    });
    document.getElementById('param-wind-x').addEventListener('input', e => {
        CFG.windX = +e.target.value;
        document.getElementById('val-wind-x').textContent = e.target.value;
    });
    document.getElementById('param-wind-y').addEventListener('input', e => {
        CFG.windY = +e.target.value;
        document.getElementById('val-wind-y').textContent = e.target.value;
    });
    // ─────────────────────────────────────────────
    //  TIMELINE INTERACTION LOGIC
    // ─────────────────────────────────────────────
    document.querySelectorAll('.track-label').forEach(el => {
        el.addEventListener('click', (e) => {
            document.querySelectorAll('.track-label').forEach(l => l.classList.remove('active'));
            el.classList.add('active');
            appState.activeTrack = el.dataset.track;
            appState.selectedKeyframe = null;
            updateTimeline(); // force redraw
        });
    });
    document.getElementById('timeline-svg').addEventListener('mousedown', (e) => {
        if (!appState.audioBuffer) return;
        const rect = e.target.getBoundingClientRect();
        const x = e.clientX - rect.left;
        const y = e.clientY - rect.top;
        
        if (!draggingKf) {
            // Scrub playhead
            if (appState.playing) togglePlay(); 
            const dur = appState.audioBuffer.duration;
            appState.playbackStartOffset = (x / rect.width) * dur;
            appState.playbackStartCtxTime = appState.audioCtx.currentTime;
            updateTimeline();
        }
    });
    document.addEventListener('mousemove', (e) => {
        if (draggingKf && appState.audioBuffer) {
            const svg = document.getElementById('timeline-svg');
            const rect = svg.getBoundingClientRect();
            const x = Math.max(0, Math.min(rect.width, e.clientX - rect.left));
            const y = Math.max(0, Math.min(rect.height, e.clientY - rect.top));
            
            draggingKf.time = (x / rect.width) * appState.audioBuffer.duration;
            const maxV = (appState.activeTrack === 'pan' || appState.activeTrack === 'tilt') ? 4 : 2;
            draggingKf.value = (1 - (y / rect.height)) * maxV;
            
            timelineData[appState.activeTrack].sort((a,b) => a.time - b.time);
            updateTimeline();
        }
    });
    document.addEventListener('mouseup', () => {
        draggingKf = null;
    });
    document.getElementById('btn-add-kf').addEventListener('click', () => {
        if (!appState.audioBuffer) return;
        const t = getPlaybackTime();
        const currV = getInterpolatedValue(appState.activeTrack, t);
        const kf = { time: t, value: currV, type: 'linear' };
        timelineData[appState.activeTrack].push(kf);
        timelineData[appState.activeTrack].sort((a,b) => a.time - b.time);
        appState.selectedKeyframe = kf;
        updateTimeline();
    });
    document.getElementById('btn-del-kf').addEventListener('click', () => {
        if (appState.selectedKeyframe) {
            timelineData[appState.activeTrack] = timelineData[appState.activeTrack].filter(k => k !== appState.selectedKeyframe);
            appState.selectedKeyframe = null;
            updateTimeline();
        }
    });
    document.getElementById('timeline-resizer').addEventListener('mousedown', (e) => {
        const th = document.getElementById('song-timeline');
        const startY = e.clientY;
        const startH = th.clientHeight;
        
        function doDrag(e) {
            const h = startH - (e.clientY - startY);
            th.style.height = Math.max(100, Math.min(h, window.innerHeight*0.8)) + 'px';
            appState.tlSkip = 0; updateTimeline();
        }
        function stopDrag() {
            document.removeEventListener('mousemove', doDrag);
            document.removeEventListener('mouseup', stopDrag);
        }
        document.addEventListener('mousemove', doDrag);
        document.addEventListener('mouseup', stopDrag);
    });
    // ─────────────────────────────────────────────
    //  PROJECTION MAPPING (SVG/PNG PARSING)
    // ─────────────────────────────────────────────
    document.getElementById('svg-upload').addEventListener('change', async (e) => {
        const file = e.target.files[0];
        if (!file) return;
        
        appState.projectedPoints = []; // reset
        const url = URL.createObjectURL(file);
        
        if (file.name.endsWith('.svg')) {
            const svgText = await file.text();
            const parser = new DOMParser();
            const doc = parser.parseFromString(svgText, "image/svg+xml");
            const paths = doc.querySelectorAll('path');
            paths.forEach(p => {
                 const len = p.getTotalLength();
                 const steps = 100;
                 for (let i=0; i<=steps; i++) {
                     const pt = p.getPointAtLength((i/steps)*len);
                     appState.projectedPoints.push({x: pt.x, y: pt.y});
                 }
            });
        } else {
            // PNG Trace pseudo-logic: generate a box for now or image boundary
            const img = new Image();
            img.src = url;
            await new Promise(r => img.onload = r);
            const asp = img.width / img.height;
            appState.projectedPoints = [
                {x: -1*asp, y: -1}, {x: 1*asp, y: -1}, {x: 1*asp, y: 1}, {x: -1*asp, y: 1}, {x: -1*asp, y: -1}
            ];
        }
        
        // Normalize points to -1 to 1 based on bounding box
        if (appState.projectedPoints.length > 0) {
            let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
            appState.projectedPoints.forEach(p => {
                minX = Math.min(minX, p.x); maxX = Math.max(maxX, p.x);
                minY = Math.min(minY, p.y); maxY = Math.max(maxY, p.y);
            });
            const cx = (minX + maxX)/2, cy = (minY + maxY)/2;
            const scale = Math.max(maxX - minX, maxY - minY) / 2;
            appState.projectedPoints = appState.projectedPoints.map(p => ({
                x: (p.x - cx) / scale,
                y: -(p.y - cy) / scale // invert Y for standard math
            }));
            appState.isMappingMode = true;
            console.log("Mapped shape points:", appState.projectedPoints.length);
            const clearBtn = document.getElementById('btn-clear-projection');
            if (clearBtn) clearBtn.style.display = '';
        }
        e.target.value = ''; // allow re-loading the same file
    });
    // There was no way back from projection mode short of reloading the page.
    document.getElementById('btn-clear-projection')?.addEventListener('click', (e) => {
        appState.isMappingMode = false;
        appState.projectedPoints = [];
        e.currentTarget.style.display = 'none';
    });
    document.getElementById('btn-screenshot').addEventListener('click', () => {
      appState.needsScreenshot = true;
    });
    elBtnPhotoMode = document.getElementById('btn-photo-mode');
    elPhotoOverlay = document.getElementById('photo-mode-overlay');
    elPhotoCanvas = document.getElementById('photo-preview-canvas');
    elPhotoClose = document.getElementById('btn-photo-close');
    elPhotoResume = document.getElementById('btn-photo-resume');
    elPhotoSave = document.getElementById('btn-photo-save');
    elPhotoFovSlider = document.getElementById('photo-fov-slider');
    elPhotoFovVal = document.getElementById('photo-fov-val');
    elPhotoRollSlider = document.getElementById('photo-roll-slider');
    elPhotoRollVal = document.getElementById('photo-roll-val');
    filterBtns = document.querySelectorAll('.photo-filter-btn');
    if (elBtnPhotoMode) {
        elBtnPhotoMode.addEventListener('click', openPhotoMode);
    }
    if (elPhotoClose) elPhotoClose.addEventListener('click', closePhotoMode);
    if (elPhotoResume) elPhotoResume.addEventListener('click', closePhotoMode);
    window.addEventListener('keydown', e => {
        if (e.key === 'Escape' && photoModeManager.isActive) {
            closePhotoMode();
        }
    });
    filterBtns.forEach(btn => {
        btn.addEventListener('click', () => {
            filterBtns.forEach(b => b.classList.remove('active'));
            btn.classList.add('active');
            const filter = btn.dataset.filter;
            photoModeManager.setFilter(filter);
            if (appState.rawSnapshotCanvas && elPhotoCanvas) {
                applyPhotoFilter(appState.rawSnapshotCanvas, photoModeManager.currentFilter, { destinationCanvas: elPhotoCanvas });
            }
        });
    });
    if (elPhotoFovSlider) {
        elPhotoFovSlider.addEventListener('input', e => {
            const val = parseFloat(e.target.value);
            photoModeManager.setFreecamParameters({ fov: val });
            if (elPhotoFovVal) elPhotoFovVal.textContent = `${val}°`;
            renderPhotoSnapshot();
        });
    }
    if (elPhotoRollSlider) {
        elPhotoRollSlider.addEventListener('input', e => {
            const val = parseFloat(e.target.value);
            photoModeManager.setFreecamParameters({ rollDeg: val });
            if (elPhotoRollVal) elPhotoRollVal.textContent = `${val}°`;
            renderPhotoSnapshot();
        });
    }
    if (elPhotoSave) {
        elPhotoSave.addEventListener('click', () => {
            if (!elPhotoCanvas) return;
            if (typeof elPhotoCanvas.toBlob === 'function') {
                elPhotoCanvas.toBlob(blob => {
                    if (!blob) return;
                    const url = URL.createObjectURL(blob);
                    const a = document.createElement('a');
                    a.style.display = 'none';
                    a.href = url;
                    a.download = generatePhotoFilename();
                    document.body.appendChild(a);
                    a.click();
                    setTimeout(() => {
                        document.body.removeChild(a);
                        URL.revokeObjectURL(url);
                    }, 100);
                }, 'image/png');
            }
        });
    }
    // 4K video export (src/VideoExport.js). The exporter drives the show frame by
    // frame through these hooks, so it can live outside main.js.
    document.getElementById('btn-render').addEventListener('click', async () => {
        if (!appState.audioBuffer) return;
        if (appState.playing) togglePlay();
        await runVideoExport({
            audioBuffer: appState.audioBuffer,
            canvas: renderer.domElement,
            width: 3840, height: 2160, fps: 60,
            silent: !!document.getElementById('param-tiktok-silent')?.checked,
            ui: {
                overlay: document.getElementById('render-overlay'),
                progress: document.getElementById('render-progress-fill'),
                status: document.getElementById('render-status-text'),
                eta: document.getElementById('render-eta'),
            },
            begin() {
                appState.isRecording = true;
                appState.isOfflineRendering = true;
                renderer.setSize(3840, 2160);
            },
            renderFrame(frameTime) {
                appState.playbackStartCtxTime = appState.audioCtx.currentTime;
                appState.playbackStartOffset = frameTime;
                appState.playing = true; // simulate live playback
                animate();
            },
            end() {
                renderer.setSize(window.innerWidth, window.innerHeight);
                if (glComposer) glComposer.setSize(window.innerWidth, window.innerHeight);
                appState.playing = false;
                appState.isRecording = false;
                appState.isOfflineRendering = false;
                animate(); // restart the real-time loop
            },
        });
    });
}
