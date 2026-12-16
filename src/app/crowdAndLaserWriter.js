// Crowd, crowd lighting, uplights and the laser writer (vector projection scanner).
// Split out of main.js (same code). main.js calls the setup function at the end of this
// file at the spot where this code used to run. Values that several modules change live in ./state.js.

import { CFG } from '../config.js';
import * as THREE from 'three';
import { FloorLightRig } from '../FloorLightRig.js';
import { CrowdInstances, createCrowdLayout, makeCrowdMember, CROWD_AMBIENT } from '../Crowd.js';
import { STAGE_PRESETS } from '../StagePresets.js';
import { getFloorRigLayout } from '../StageLayouts.js';
import { appState } from './state.js';
import {
    LASER_FONT, galvoHistory, galvoPos, galvoVel, maxGalvoHistory, scene
} from './scene.js';
import { activeBeams, crowdObjects } from './lasers.js';

export let crowdInstances = null; // two InstancedMeshes for the whole crowd, see src/Crowd.js

export function initCrowd() {
    appState.shadowFlagsDirty = true; appState.occludersDirty = true;
    crowdObjects.length = 0;
    if (!crowdInstances) crowdInstances = new CrowdInstances(scene);
    if (!appState.liveCrowdEnabled) { crowdInstances.sync(crowdObjects); return; }
    const baseColor = appState.dynamicCrowdEnabled ? CROWD_AMBIENT : 0xffffff;
    for (const spot of createCrowdLayout(CFG.stagePreset || 'openair')) {
        crowdObjects.push(makeCrowdMember(spot, baseColor));
    }
    crowdInstances.sync(crowdObjects);
}
let _crowdAmbient; // set in setupCrowdAndLaserWriter()
export function updateCrowdLighting(dt) {
    if (!appState.liveCrowdEnabled || crowdObjects.length === 0 || !appState.dynamicCrowdEnabled) return;

    // Fast time-decay to fade out illuminated crowd members back to ambient near-black
    const decay = Math.exp(-6.0 * dt);
    const ambientColor = _crowdAmbient;

    for (let i = 0; i < crowdObjects.length; i++) {
        const c = crowdObjects[i];
        if (!c.matDown || !c.matUp || !c.mesh) continue;

        // LOD 2 check: if completely hidden/inactive, skip heavy math!
        if (c.lod === 2) continue;

        // 1. Decay the current color toward ambient near-black
        c.matDown.color.lerp(ambientColor, 1 - decay);
        c.matUp.color.lerp(ambientColor, 1 - decay);

        const cPos = c.mesh.position;

        // Sum up light contributions from intersecting beams
        let totalR = 0;
        let totalG = 0;
        let totalB = 0;

        for (let j = 0; j < activeBeams.length; j++) {
            const beam = activeBeams[j];
            if (!beam || !beam.pos || !beam.dir || !beam.color) continue;

            // Vector from beam source to crowd member
            const toCrowdX = cPos.x - beam.pos.x;
            const toCrowdY = cPos.y - beam.pos.y;
            const toCrowdZ = cPos.z - beam.pos.z;

            // Project onto beam direction
            const t = toCrowdX * beam.dir.x + toCrowdY * beam.dir.y + toCrowdZ * beam.dir.z;

            // If crowd member is behind beam source, skip
            if (t <= 0) continue;

            // Closest point on the ray
            const projX = beam.pos.x + beam.dir.x * t;
            const projY = beam.pos.y + beam.dir.y * t;
            const projZ = beam.pos.z + beam.dir.z * t;

            // Distance squared from crowd member to closest point on ray
            const dx = cPos.x - projX;
            const dy = cPos.y - projY;
            const dz = cPos.z - projZ;
            const distSq = dx * dx + dy * dy + dz * dz;

            // Ray spread radius at distance t
            let spreadRadius = 0.8;
            let falloffWidth = 1.0;

            if (beam.isLaser) {
                // Lasers: thin parallel beams, but they open slightly or have constant narrow radius
                spreadRadius = 0.55;
                falloffWidth = 0.45;
            } else {
                // Moving heads: wide cones. Spread increases with distance.
                // Cone starts at 0.08 at tip, opens to 16.0 at 45 units distance.
                const ratio = Math.min(1.0, t / 45.0);
                spreadRadius = 0.4 + ratio * 4.8;
                falloffWidth = 2.0;
            }

            const totalRadius = spreadRadius + falloffWidth;
            if (distSq < totalRadius * totalRadius) {
                const dist = Math.sqrt(distSq);
                let factor = 0;
                if (dist <= spreadRadius) {
                    factor = 1.0;
                } else {
                    factor = 1.0 - (dist - spreadRadius) / falloffWidth;
                }

                // Fade out at extreme distances along the ray
                const distFalloff = Math.max(0, 1.0 - t / 50.0);
                factor *= distFalloff;

                if (factor > 0) {
                    // Accumulate light color. Lasers shine extremely bright.
                    const intensityBoost = beam.isLaser ? 3.0 : 1.8;
                    totalR += beam.color.r * factor * intensityBoost;
                    totalG += beam.color.g * factor * intensityBoost;
                    totalB += beam.color.b * factor * intensityBoost;
                }
            }
        }

        // 2. Add accumulated color to current material color
        if (totalR > 0 || totalG > 0 || totalB > 0) {
            c.matDown.color.r = Math.min(1.0, c.matDown.color.r + totalR);
            c.matDown.color.g = Math.min(1.0, c.matDown.color.g + totalG);
            c.matDown.color.b = Math.min(1.0, c.matDown.color.b + totalB);

            c.matUp.color.r = Math.min(1.0, c.matUp.color.r + totalR);
            c.matUp.color.g = Math.min(1.0, c.matUp.color.g + totalG);
            c.matUp.color.b = Math.min(1.0, c.matUp.color.b + totalB);
        }
    }
}

// Floor lights (uplights + pixel tubes): meshes in src/FloorLightRig.js,
// behaviour in src/FloorLightShow.js, positions per stage in src/StageLayouts.js.
export let floorRig = null;
export function initUpLights() {
    if (!floorRig) floorRig = new FloorLightRig(scene);
    const presetKey = CFG.stagePreset || 'openair';
    const layout = getFloorRigLayout(presetKey, CFG.stageSize, STAGE_PRESETS[presetKey] || null,
        presetKey === 'custom' ? appState.compiledCustomLayout : null);
    const tubesEl = document.getElementById('param-pixeltubes');
    floorRig.build(layout, { uplights: appState.upLightsEnabled, tubes: tubesEl ? tubesEl.checked : true });
    if (appState.newFixtures) appState.newFixtures.applyLayout(layout);
}

function getTextPaths(text) {
    let xOffset = 0;
    const spacing = 1.25;
    const paths = [];
    
    for (let char of text.toUpperCase()) {
        if (char === ' ') {
            xOffset += 0.85;
            continue;
        }
        const glyph = LASER_FONT[char] || LASER_FONT['?'];
        if (glyph) {
            for (let stroke of glyph) {
                const path = stroke.map(pt => [pt[0] + xOffset, pt[1]]);
                paths.push(path);
            }
        }
        xOffset += spacing;
    }
    
    // Center paths horizontally around X=0, and scale to fit height
    if (xOffset > 0) {
        const cx = xOffset / 2;
        // Dynamically scale text to fit the wall perfectly
        // 2.3 units wide is standard. If the text has few letters, we clamp the maximum scale to keep it elegant.
        const scale = Math.min(0.24, 2.5 / xOffset);
        paths.forEach(p => {
            p.forEach(pt => {
                pt[0] = (pt[0] - cx) * scale;
                pt[1] = (pt[1] - 0.5) * scale * 1.5; // keep aspect ratio nice
            });
        });
    }
    return paths;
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

export function compileScannerPoints() {
    let sourcePaths = [];
    if (appState.laserWriterMode === 'text') {
        sourcePaths = getTextPaths(appState.laserWriterText);
    } else if (appState.laserWriterMode === 'svg' && appState.uploadedSVGPaths) {
        sourcePaths = appState.uploadedSVGPaths;
    }
    
    const pts = [];
    if (sourcePaths.length === 0) {
        sourcePaths = [[[-0.5, -0.5], [-0.5, 0.5], [0.5, 0.5], [0.5, -0.5], [-0.5, -0.5]]];
    }
    
    for (let pathIdx = 0; pathIdx < sourcePaths.length; pathIdx++) {
        const path = sourcePaths[pathIdx];
        if (path.length === 0) continue;
        
        // Jump to start of path (blanked)
        if (pts.length > 0) {
            const startPt = path[0];
            const endPt = pts[pts.length - 1];
            
            const travelSteps = 6;
            for (let s = 1; s <= travelSteps; s++) {
                const ratio = s / travelSteps;
                const tx = endPt.x + (startPt[0] - endPt.x) * ratio;
                const ty = endPt.y + (startPt[1] - endPt.y) * ratio;
                pts.push({ x: tx, y: ty, blank: true });
            }
        } else {
            pts.push({ x: path[0][0], y: path[0][1], blank: true });
        }
        
        // Trace points
        for (let i = 0; i < path.length; i++) {
            const pt = path[i];
            pts.push({ x: pt[0], y: pt[1], blank: false });
            
            // Corner Dwell / Flicker
            if (appState.laserWriterFlicker && i > 0 && i < path.length - 1) {
                const prev = path[i-1];
                const next = path[i+1];
                
                const v1x = pt[0] - prev[0], v1y = pt[1] - prev[1];
                const v2x = next[0] - pt[0], v2y = next[1] - pt[1];
                const l1 = Math.sqrt(v1x*v1x + v1y*v1y) || 1e-6;
                const l2 = Math.sqrt(v2x*v2x + v2y*v2y) || 1e-6;
                
                const dot = (v1x*v2x + v1y*v2y) / (l1 * l2);
                if (dot < 0.85) {
                    pts.push({ x: pt[0], y: pt[1], blank: false });
                    pts.push({ x: pt[0], y: pt[1], blank: false });
                }
            }
        }
    }
    
    appState.scannerPoints = pts;
    appState.scannerTargetIdx = 0;
}

export function initLaserWriter() {
    if (appState.laserWriterGroup) {
        scene.remove(appState.laserWriterGroup);
        if (appState.projectionLineMesh) {
            appState.projectionLineMesh.geometry.dispose();
            appState.projectionLineMesh.material.dispose();
        }
        if (appState.projectorRayMesh) {
            appState.projectorRayMesh.geometry.dispose();
            appState.projectorRayMesh.material.dispose();
        }
        if (appState.projectorRayCoreMesh) {
            appState.projectorRayCoreMesh.geometry.dispose();
            appState.projectorRayCoreMesh.material.dispose();
        }
    }
    appState.laserWriterGroup = new THREE.Group();
    scene.add(appState.laserWriterGroup);

    // 1. Dynamic line segments on the wall
    const maxLines = maxGalvoHistory;
    const vertices = new Float32Array(maxLines * 2 * 3);
    const colors = new Float32Array(maxLines * 2 * 3);
    
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(vertices, 3));
    geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    
    const lineMat = new THREE.LineBasicMaterial({
        vertexColors: true,
        transparent: true,
        linewidth: 3,
        blending: THREE.AdditiveBlending,
        depthWrite: false
    });
    
    appState.projectionLineMesh = new THREE.LineSegments(geo, lineMat);
    appState.laserWriterGroup.add(appState.projectionLineMesh);

    // 2. Projector volumetric beam rays
    const rayGeo = new THREE.BufferGeometry();
    rayGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(2 * 3), 3));
    const rayMat = new THREE.LineBasicMaterial({
        color: new THREE.Color(appState.laserWriterColor),
        transparent: true,
        opacity: 0.70,
        blending: THREE.AdditiveBlending,
        depthWrite: false
    });
    appState.projectorRayMesh = new THREE.Line(rayGeo, rayMat);
    appState.laserWriterGroup.add(appState.projectorRayMesh);

    const rayCoreMat = new THREE.LineBasicMaterial({
        color: 0xffffff,
        transparent: true,
        opacity: 0.90,
        depthWrite: false
    });
    appState.projectorRayCoreMesh = new THREE.Line(rayGeo.clone(), rayCoreMat);
    appState.laserWriterGroup.add(appState.projectorRayCoreMesh);
    
    // Projector Head
    const boxGeo = new THREE.BoxGeometry(1.5, 1.0, 1.5);
    const boxMat = new THREE.MeshStandardMaterial({ color: 0x222222, metalness: 0.8, roughness: 0.2 });
    const projectorHeadMesh = new THREE.Mesh(boxGeo, boxMat);
    projectorHeadMesh.position.set(0, 24, -12);
    
    const lensGeo = new THREE.CylinderGeometry(0.3, 0.3, 0.4, 16);
    const lensMat = new THREE.MeshBasicMaterial({ color: 0x050505 });
    const lens = new THREE.Mesh(lensGeo, lensMat);
    lens.rotation.x = Math.PI / 2;
    lens.position.set(0, 0, -0.6);
    projectorHeadMesh.add(lens);
    
    appState.laserWriterGroup.add(projectorHeadMesh);
    
    compileScannerPoints();
    
    if (appState.scannerPoints.length > 0) {
        galvoPos.set(appState.scannerPoints[0].x, appState.scannerPoints[0].y);
    }
}

export function updateLaserWriter(dt) {
    if (!appState.laserWriterEnabled || appState.scannerPoints.length === 0) {
        if (appState.laserWriterGroup && appState.laserWriterGroup.visible) {
            appState.laserWriterGroup.visible = false;
        }
        return;
    }
    if (appState.laserWriterGroup && !appState.laserWriterGroup.visible) {
        appState.laserWriterGroup.visible = true;
    }
    
    const speedCoeff = appState.laserWriterSpeed * 8.0;
    const stiffness = 8500.0 / Math.max(0.5, appState.laserWriterInertia);
    const damping = Math.sqrt(stiffness) * 1.5;
    
    const subSteps = 10;
    const subStepDt = dt / subSteps;
    
    for (let step = 0; step < subSteps; step++) {
        const tgt = appState.scannerPoints[appState.scannerTargetIdx % appState.scannerPoints.length];
        if (!tgt) break;
        
        const ax = (tgt.x - galvoPos.x) * stiffness - galvoVel.x * damping;
        const ay = (tgt.y - galvoPos.y) * stiffness - galvoVel.y * damping;
        
        galvoVel.x += ax * subStepDt;
        galvoVel.y += ay * subStepDt;
        galvoPos.x += galvoVel.x * subStepDt;
        galvoPos.y += galvoVel.y * subStepDt;
        
        const distSq = (tgt.x - galvoPos.x)**2 + (tgt.y - galvoPos.y)**2;
        const acceptanceRadius = 0.00035; // Tighten the radius to enforce crisp tracking!
        
        appState.subStepCount++;
        if (distSq < acceptanceRadius || appState.subStepCount > 10) {
            appState.scannerTargetIdx = (appState.scannerTargetIdx + 1) % appState.scannerPoints.length;
            appState.subStepCount = 0;
        }
        
        galvoHistory.push({
            x: galvoPos.x,
            y: galvoPos.y,
            blank: appState.laserWriterBlanking ? tgt.blank : false
        });
        if (galvoHistory.length > maxGalvoHistory) {
            galvoHistory.shift();
        }
    }
    
    const projectorPos = new THREE.Vector3(0, 24, -12);
    const wallScaleX = 24.0;
    const wallScaleY = 12.0;
    const wallYCenter = 27.0; // Raise center of projection above screens (Y=27)
    const wallZ = -49.0;
    
    const maxLines = maxGalvoHistory;
    const geo = appState.projectionLineMesh.geometry;
    const posAttr = geo.getAttribute('position');
    const colAttr = geo.getAttribute('color');
    
    const activeColorObj = new THREE.Color(appState.laserWriterColor);
    
    for (let i = 0; i < maxLines * 2 * 3; i++) {
        posAttr.array[i] = 0;
    }
    
    let lineIdx = 0;
    for (let i = 1; i < galvoHistory.length && lineIdx < maxLines; i++) {
        const p1 = galvoHistory[i - 1];
        const p2 = galvoHistory[i];
        
        if (p2.blank) continue;
        
        const idx = lineIdx * 2 * 3;
        const x1 = p1.x * wallScaleX;
        const y1 = wallYCenter + p1.y * wallScaleY;
        const x2 = p2.x * wallScaleX;
        const y2 = wallYCenter + p2.y * wallScaleY;
        
        posAttr.array[idx]     = x1;
        posAttr.array[idx + 1] = y1;
        posAttr.array[idx + 2] = wallZ;
        posAttr.array[idx + 3] = x2;
        posAttr.array[idx + 4] = y2;
        posAttr.array[idx + 5] = wallZ;
        
        const ageRatio = i / galvoHistory.length;
        const fade = Math.max(0.35, Math.pow(ageRatio, 1.2)) * 1.0;
        
        colAttr.array[idx]     = activeColorObj.r * fade * appState.laserWriterIntensity;
        colAttr.array[idx + 1] = activeColorObj.g * fade * appState.laserWriterIntensity;
        colAttr.array[idx + 2] = activeColorObj.b * fade * appState.laserWriterIntensity;
        colAttr.array[idx + 3] = activeColorObj.r * fade * appState.laserWriterIntensity;
        colAttr.array[idx + 4] = activeColorObj.g * fade * appState.laserWriterIntensity;
        colAttr.array[idx + 5] = activeColorObj.b * fade * appState.laserWriterIntensity;
        
        lineIdx++;
    }
    
    posAttr.needsUpdate = true;
    colAttr.needsUpdate = true;
    
    const rayTgt = galvoHistory[galvoHistory.length - 1];
    if (rayTgt && !rayTgt.blank) {
        appState.projectorRayMesh.visible = true;
        appState.projectorRayCoreMesh.visible = true;
        
        const rx = rayTgt.x * wallScaleX;
        const ry = wallYCenter + rayTgt.y * wallScaleY;
        
        const rayGeo = appState.projectorRayMesh.geometry;
        const rPosAttr = rayGeo.getAttribute('position');
        rPosAttr.array[0] = projectorPos.x;
        rPosAttr.array[1] = projectorPos.y;
        rPosAttr.array[2] = projectorPos.z;
        rPosAttr.array[3] = rx;
        rPosAttr.array[4] = ry;
        rPosAttr.array[5] = wallZ;
        rPosAttr.needsUpdate = true;
        
        const rCoreGeo = appState.projectorRayCoreMesh.geometry;
        const rCorePosAttr = rCoreGeo.getAttribute('position');
        rCorePosAttr.array[0] = projectorPos.x;
        rCorePosAttr.array[1] = projectorPos.y;
        rCorePosAttr.array[2] = projectorPos.z;
        rCorePosAttr.array[3] = rx;
        rCorePosAttr.array[4] = ry;
        rCorePosAttr.array[5] = wallZ;
        rCorePosAttr.needsUpdate = true;
        
        appState.projectorRayMesh.material.color.copy(activeColorObj).multiplyScalar(appState.laserWriterIntensity);
        appState.projectorRayCoreMesh.material.opacity = Math.min(0.95, 0.5 + appState.laserWriterIntensity * 0.3);
    } else {
        appState.projectorRayMesh.visible = false;
        appState.projectorRayCoreMesh.visible = false;
    }
}

export function setupCrowdAndLaserWriter() {
    _crowdAmbient = new THREE.Color(CROWD_AMBIENT);
}
