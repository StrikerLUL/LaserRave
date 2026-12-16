// Laser writer: a projector behind the crowd draws text (or an SVG logo) on the
// back wall above the stage. The whole text is visible at once, the way a real
// laser projector scans it many times per second, and new text is written on
// in time with the beat (styles in src/LaserText.js). Lines are drawn as soft
// glowing ribbons, so they stay readable and get picked up by the bloom.

import * as THREE from 'three';
import { appState } from './state.js';
import { scene } from './scene.js';
import { getBeatPhase } from './playback.js';
import {
    layoutText, layoutPaths, strokeProgress, beatsToWrite, isComplete, partialStroke,
    scrollOffset, clipSegment,
} from '../LaserText.js';

const WALL = { y: 27, z: -49, width: 44, height: 14 };
const PROJECTOR = new THREE.Vector3(0, 36, -10); // flown above the stage front, out of the text's way
const MAX_SEG = 6000;
const MAX_RAYS = 8;
const FADE_OUT = 0.25; // seconds an old text needs to fade when a new one comes

let ribbon = null, rays = null, head = null;
let lay = null, layKey = '', startPhase = 0, startT = 0;
let prev = null; // { lay, prog, alpha, offset }
let scanT = 0;
let lastSvg = null;
const _col = new THREE.Color();

const RIBBON_VS = `
attribute float aSide;
attribute vec3 aColor;
varying float vSide;
varying vec3 vColor;
void main() {
    vSide = aSide;
    vColor = aColor;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}`;
const RIBBON_FS = `
varying float vSide;
varying vec3 vColor;
void main() {
    float d = abs(vSide);
    float core = exp(-d * d * 70.0);
    float glow = exp(-d * d * 6.0) * 0.4;
    // keep the colour saturated: only a thin white-hot centre
    vec3 c = vColor * (core * 0.9 + glow) + vec3(exp(-d * d * 300.0) * 0.25) * min(1.5, length(vColor));
    gl_FragColor = vec4(c, 1.0);
}`;

function textLayout() {
    const scale = appState.laserWriterSize / 100;
    if (appState.laserWriterMode === 'svg' && appState.uploadedSVGPaths) {
        return layoutPaths(appState.uploadedSVGPaths, { height: WALL.height, scale });
    }
    const oneLine = appState.laserWriterStyle === 'scroll';
    return layoutText(appState.laserWriterText, { width: WALL.width, height: WALL.height, scale, oneLine, maxLetter: oneLine ? 5 : 4.2 });
}

function beatsNow() {
    let p = getBeatPhase();
    if (!Number.isFinite(p)) p = appState.t * 2;
    return p;
}

/** Rebuilds the text after the text, style, size or SVG changed. */
export function compileScannerPoints() {
    const key = [appState.laserWriterMode, appState.laserWriterText, appState.laserWriterStyle, appState.laserWriterSize].join('|');
    const svgChanged = appState.uploadedSVGPaths !== lastSvg;
    if (key === layKey && lay && !svgChanged) return;
    lastSvg = appState.uploadedSVGPaths;
    const textChanged = !lay || svgChanged || layKey.split('|')[1] !== appState.laserWriterText || layKey.split('|')[0] !== appState.laserWriterMode;
    if (lay && lay.strokes.length && textChanged && appState.laserWriterStyle !== 'scroll') {
        prev = { lay, prog: currentProgress(), alpha: 1, offset: 0 };
    }
    layKey = key;
    lay = textLayout();
    if (textChanged) { startPhase = beatsNow(); startT = appState.t; }
}

function currentProgress() {
    if (!lay) return new Float32Array(0);
    let beats = beatsNow() - startPhase;
    if (beats < -0.05) { startPhase = beatsNow() - 64; beats = 64; } // after a seek backwards
    const tempo = appState.laserWriterSpeed / 100;
    return strokeProgress(lay, appState.laserWriterStyle, {
        beats, beatsToWrite: beatsToWrite(lay, tempo), beatsPerWord: 1 / Math.max(0.25, tempo),
    });
}

export function initLaserWriter() {
    if (appState.laserWriterGroup) {
        scene.remove(appState.laserWriterGroup);
        appState.laserWriterGroup.traverse(o => { if (o.geometry) o.geometry.dispose(); if (o.material) o.material.dispose(); });
    }
    const group = new THREE.Group();
    appState.laserWriterGroup = group;
    scene.add(group);

    // 1. Glowing ribbons on the wall: one quad per line segment
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(MAX_SEG * 4 * 3), 3));
    geo.setAttribute('aSide', new THREE.BufferAttribute(new Float32Array(MAX_SEG * 4), 1));
    geo.setAttribute('aColor', new THREE.BufferAttribute(new Float32Array(MAX_SEG * 4 * 3), 3));
    const idx = new Uint32Array(MAX_SEG * 6);
    for (let i = 0; i < MAX_SEG; i++) idx.set([i * 4, i * 4 + 1, i * 4 + 2, i * 4 + 2, i * 4 + 1, i * 4 + 3], i * 6);
    geo.setIndex(new THREE.BufferAttribute(idx, 1));
    const sides = geo.getAttribute('aSide').array;
    for (let i = 0; i < MAX_SEG; i++) sides.set([-1, 1, -1, 1], i * 4);
    ribbon = new THREE.Mesh(geo, new THREE.ShaderMaterial({
        vertexShader: RIBBON_VS, fragmentShader: RIBBON_FS,
        transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
    }));
    ribbon.frustumCulled = false;
    group.add(ribbon);

    // 2. Beams from the projector through the haze to the wall
    const rGeo = new THREE.BufferGeometry();
    rGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(MAX_RAYS * 2 * 3), 3));
    rGeo.setAttribute('color', new THREE.BufferAttribute(new Float32Array(MAX_RAYS * 2 * 3), 3));
    rays = new THREE.LineSegments(rGeo, new THREE.LineBasicMaterial({
        vertexColors: true, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false,
    }));
    rays.frustumCulled = false;
    group.add(rays);

    // 3. Projector head
    const box = new THREE.Mesh(new THREE.BoxGeometry(1.5, 1.0, 1.5),
        new THREE.MeshStandardMaterial({ color: 0x222222, metalness: 0.8, roughness: 0.2 }));
    box.position.copy(PROJECTOR);
    const lens = new THREE.Mesh(new THREE.CylinderGeometry(0.3, 0.3, 0.4, 16), new THREE.MeshBasicMaterial({ color: 0x050505 }));
    lens.rotation.x = Math.PI / 2;
    lens.position.set(0, 0, -0.6);
    box.add(lens);
    group.add(box);
    head = box;

    layKey = '';
    lay = null;
    prev = null;
    compileScannerPoints();
}

function strokeColor(s, now) {
    if (appState.laserWriterColor === 'rainbow') return _col.setHSL(((s.letter * 32 + now * 50) % 360) / 360, 1, 0.55);
    return _col.set(appState.laserWriterColor);
}

/** Writes the ribbons for one layout; returns the new segment count. */
function emit(L, prog, n, { bright, offset, clip, now, width, jumps }) {
    const pos = ribbon.geometry.getAttribute('position').array;
    const col = ribbon.geometry.getAttribute('aColor').array;
    const put = (x1, y1, x2, y2, r, g, b) => {
        if (n >= MAX_SEG) return;
        if (clip) {
            const c = clipSegment(x1, y1, x2, y2, clip);
            if (!c) return;
            [x1, y1, x2, y2] = c;
        }
        const dx = x2 - x1, dy = y2 - y1;
        const len = Math.hypot(dx, dy) || 1e-6;
        const nx = -dy / len * width, ny = dx / len * width;
        const o = n * 12;
        pos[o] = x1 + nx; pos[o + 1] = WALL.y + y1 + ny; pos[o + 2] = WALL.z;
        pos[o + 3] = x1 - nx; pos[o + 4] = WALL.y + y1 - ny; pos[o + 5] = WALL.z;
        pos[o + 6] = x2 + nx; pos[o + 7] = WALL.y + y2 + ny; pos[o + 8] = WALL.z;
        pos[o + 9] = x2 - nx; pos[o + 10] = WALL.y + y2 - ny; pos[o + 11] = WALL.z;
        for (let k = 0; k < 4; k++) { col[o + k * 3] = r; col[o + k * 3 + 1] = g; col[o + k * 3 + 2] = b; }
        n++;
    };
    let last = null, tip = null;
    L.strokes.forEach((s, i) => {
        const pts = partialStroke(s.pts, s.len, prog[i]);
        if (pts.length < 2) return;
        const c = strokeColor(s, now);
        const r = c.r * bright, g = c.g * bright, b = c.b * bright;
        if (jumps && last) put(last[0] + offset, last[1], pts[0][0] + offset, pts[0][1], r * 0.18, g * 0.18, b * 0.18);
        for (let k = 1; k < pts.length; k++) put(pts[k - 1][0] + offset, pts[k - 1][1], pts[k][0] + offset, pts[k][1], r, g, b);
        last = pts[pts.length - 1];
        if (prog[i] < 1) tip = [last[0] + offset, last[1]];
    });
    return { n, tip };
}

function setRays(targets, color, bright) {
    const pos = rays.geometry.getAttribute('position').array;
    const col = rays.geometry.getAttribute('color').array;
    let n = 0;
    for (const [x, y, w] of targets) {
        if (n >= MAX_RAYS) break;
        pos.set([PROJECTOR.x, PROJECTOR.y, PROJECTOR.z - 0.8, x, WALL.y + y, WALL.z], n * 6);
        const k = bright * w;
        col.set([color.r * k, color.g * k, color.b * k, color.r * k * 0.5, color.g * k * 0.5, color.b * k * 0.5], n * 6);
        n++;
    }
    rays.geometry.setDrawRange(0, n * 2);
    rays.geometry.getAttribute('position').needsUpdate = true;
    rays.geometry.getAttribute('color').needsUpdate = true;
}

/** Point at fraction f of the whole drawn path (for the scanning beams). */
function pointAlong(L, f) {
    let d = f * L.total;
    for (const s of L.strokes) {
        if (d <= s.len) { const p = partialStroke(s.pts, s.len, s.len ? d / s.len : 1); return p[p.length - 1] || s.pts[0]; }
        d -= s.len;
    }
    const s = L.strokes[L.strokes.length - 1];
    return s ? s.pts[s.pts.length - 1] : [0, 0];
}

export function updateLaserWriter(dt) {
    const group = appState.laserWriterGroup;
    if (!appState.laserWriterEnabled || !ribbon) {
        if (group && group.visible) group.visible = false;
        return;
    }
    if (group && !group.visible) group.visible = true;
    if (!lay) compileScannerPoints();

    const now = appState.t;
    let bright = appState.laserWriterIntensity;
    if (appState.laserWriterPulse && appState.playing) {
        const p = beatsNow();
        bright *= 0.85 + 0.45 * Math.exp(-(p - Math.floor(p)) * 5);
    }
    const width = Math.max(0.28, lay.letterHeight * 0.085);
    const scroll = appState.laserWriterStyle === 'scroll' && appState.laserWriterMode === 'text';
    const offset = scroll ? scrollOffset(lay, WALL.width, now - startT, 9 * appState.laserWriterSpeed / 100) : 0;
    const clip = scroll ? WALL.width / 2 : 0;
    const jumps = !appState.laserWriterBlanking;

    let n = 0;
    if (prev) {
        prev.alpha -= dt / FADE_OUT;
        if (prev.alpha <= 0) prev = null;
        else n = emit(prev.lay, prev.prog, n, { bright: bright * prev.alpha, offset: 0, clip: 0, now, width, jumps }).n;
    }
    const prog = currentProgress();
    const res = emit(lay, prog, n, { bright, offset, clip, now, width, jumps });
    n = res.n;
    ribbon.geometry.setDrawRange(0, n * 6);
    ribbon.geometry.getAttribute('position').needsUpdate = true;
    ribbon.geometry.getAttribute('aColor').needsUpdate = true;

    // Beams: while writing one bright beam follows the pen; afterwards a fan
    // of faint beams shows the projector scanning the finished text.
    const c = _col.set(appState.laserWriterColor === 'rainbow' ? '#ffffff' : appState.laserWriterColor);
    const rayColor = { r: c.r, g: c.g, b: c.b };
    scanT += dt;
    if (!lay.strokes.length) setRays([], rayColor, 0);
    else if (res.tip && !isComplete(prog)) setRays([[res.tip[0], res.tip[1], 1]], rayColor, Math.min(1.4, bright));
    else if (!scroll) {
        const t = [];
        for (let k = 0; k < 5; k++) { const p = pointAlong(lay, ((scanT * 0.9) + k / 5) % 1); t.push([p[0], p[1], 0.35]); }
        setRays(t, rayColor, Math.min(1.2, bright));
    } else setRays([], rayColor, 0);
    if (head) head.visible = true;
}

export function parseSVGToPaths(svgString) {
    const parser = new DOMParser();
    const doc = parser.parseFromString(svgString, 'image/svg+xml');
    const paths = [];
    
    // 1. Process standard polyline/polygon/line
    const polylines = doc.querySelectorAll('polyline, polygon');
    polylines.forEach(el => {
        const ptsStr = el.getAttribute('points') || '';
        const pairs = ptsStr.trim().split(/[\s,]+/);
        const path = [];
        for (let i = 0; i < pairs.length; i += 2) {
            if (pairs[i] && pairs[i+1]) {
                path.push([parseFloat(pairs[i]), -parseFloat(pairs[i+1])]); // invert Y to standard cartesian
            }
        }
        if (path.length > 0) {
            if (el.tagName.toLowerCase() === 'polygon') {
                path.push([path[0][0], path[0][1]]); // close polygon
            }
            paths.push(path);
        }
    });
    
    const lines = doc.querySelectorAll('line');
    lines.forEach(el => {
        const x1 = parseFloat(el.getAttribute('x1') || 0);
        const y1 = parseFloat(el.getAttribute('y1') || 0);
        const x2 = parseFloat(el.getAttribute('x2') || 0);
        const y2 = parseFloat(el.getAttribute('y2') || 0);
        paths.push([[x1, -y1], [x2, -y2]]);
    });

    // 2. Process path elements
    const pathElements = doc.querySelectorAll('path');
    pathElements.forEach(el => {
        const d = el.getAttribute('d') || '';
        // Simple tokenizer for SVG path commands
        const commands = d.match(/[a-df-z]/gi) || [];
        const data = d.split(/[a-df-z]/gi) || [];
        if (data[0] === '') data.shift();
        
        let currentPath = [];
        let cx = 0, cy = 0;
        
        for (let idx = 0; idx < commands.length; idx++) {
            const cmd = commands[idx];
            const coords = (data[idx] || '').trim().split(/[\s,]+/).map(parseFloat).filter(v => !isNaN(v));
            
            if (cmd === 'M' || cmd === 'm') {
                if (currentPath.length > 0) {
                    paths.push(currentPath);
                    currentPath = [];
                }
                for (let c = 0; c < coords.length; c += 2) {
                    if (cmd === 'm' && c > 0) {
                        cx += coords[c];
                        cy += coords[c+1];
                    } else {
                        cx = cmd === 'm' ? cx + coords[c] : coords[c];
                        cy = cmd === 'm' ? cy + coords[c+1] : coords[c+1];
                    }
                    currentPath.push([cx, -cy]);
                }
            } else if (cmd === 'L' || cmd === 'l') {
                for (let c = 0; c < coords.length; c += 2) {
                    cx = cmd === 'l' ? cx + coords[c] : coords[c];
                    cy = cmd === 'l' ? cy + coords[c+1] : coords[c+1];
                    currentPath.push([cx, -cy]);
                }
            } else if (cmd === 'H' || cmd === 'h') {
                for (let c = 0; c < coords.length; c++) {
                    cx = cmd === 'h' ? cx + coords[c] : coords[c];
                    currentPath.push([cx, -cy]);
                }
            } else if (cmd === 'V' || cmd === 'v') {
                for (let c = 0; c < coords.length; c++) {
                    cy = cmd === 'v' ? cy + coords[c] : coords[c];
                    currentPath.push([cx, -cy]);
                }
            } else if (cmd === 'C' || cmd === 'c') {
                // Linear interpolation of Cubic Bezier curves in 6 steps
                for (let c = 0; c < coords.length; c += 6) {
                    const x1 = cmd === 'c' ? cx + coords[c] : coords[c];
                    const y1 = cmd === 'c' ? cy + coords[c+1] : coords[c+1];
                    const x2 = cmd === 'c' ? cx + coords[c+2] : coords[c+2];
                    const y2 = cmd === 'c' ? cy + coords[c+3] : coords[c+3];
                    const x3 = cmd === 'c' ? cx + coords[c+4] : coords[c+4];
                    const y3 = cmd === 'c' ? cy + coords[c+5] : coords[c+5];
                    
                    const steps = 6;
                    for (let tStep = 1; tStep <= steps; tStep++) {
                        const t = tStep / steps;
                        const mt = 1 - t;
                        const bx = mt*mt*mt*cx + 3*mt*mt*t*x1 + 3*mt*t*t*x2 + t*t*t*x3;
                        const by = mt*mt*mt*cy + 3*mt*mt*t*y1 + 3*mt*t*t*y2 + t*t*t*y3;
                        currentPath.push([bx, -by]);
                    }
                    cx = x3;
                    cy = y3;
                }
            } else if (cmd === 'Z' || cmd === 'z') {
                if (currentPath.length > 0) {
                    currentPath.push([currentPath[0][0], currentPath[0][1]]); // close
                    paths.push(currentPath);
                    currentPath = [];
                }
            }
        }
        if (currentPath.length > 0) {
            paths.push(currentPath);
        }
    });
    
    // Normalize and center the SVG paths
    if (paths.length > 0) {
        let minX = Infinity, maxX = -Infinity;
        let minY = Infinity, maxY = -Infinity;
        paths.forEach(p => {
            p.forEach(pt => {
                if (pt[0] < minX) minX = pt[0];
                if (pt[0] > maxX) maxX = pt[0];
                if (pt[1] < minY) minY = pt[1];
                if (pt[1] > maxY) maxY = pt[1];
            });
        });
        
        const dx = maxX - minX;
        const dy = maxY - minY;
        const cx = minX + dx / 2;
        const cy = minY + dy / 2;
        const scale = Math.max(dx, dy) || 1.0;
        
        paths.forEach(p => {
            p.forEach(pt => {
                pt[0] = (pt[0] - cx) / scale;
                pt[1] = (pt[1] - cy) / scale;
            });
        });
    }
    return paths;
}

