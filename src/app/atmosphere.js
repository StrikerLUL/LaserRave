// Haze, confetti, fog, laser spots and the LED wall canvas.
// Split out of main.js (same code). main.js calls the setup function at the end of this
// file at the spot where this code used to run. Values that several modules change live in ./state.js.

import { CFG } from '../config.js';
import * as THREE from 'three';
import { FixtureManager } from '../NewFixtures.js';
import { laserSpotsVertexShader } from '../shaders/laserShaders.js';
import { appState } from './state.js';
import { dummy, globalFlareTexture, sectionLaserHues } from '../main.js';
import { scene, syncScreenFxStyles } from './scene.js';
import {
    BEAM_HDR_SCALE, ledCanvas, ledCtx, ledParticles, ledPattern, ledTexture, mhCoreOpacity, mhWashOpacity
} from './stageEnvironment.js';
import {
    confettiParticles, fogParticles, laserObjects, laserUniforms, setupShaderAttributes
} from './lasers.js';
import { initCrowd, initUpLights } from './crowdAndLaserWriter.js';
import { initLaserWriter } from './laserWriter.js';
import { features } from './playback.js';

function initVolumetricHaze() {
    if (appState.hazeSystem) {
        scene.remove(appState.hazeSystem);
        appState.hazeSystem.geometry.dispose();
        appState.hazeSystem = null;
    }
    
    const geo = new THREE.BoxGeometry(140, 45, 120);
    
    const vertexShader = `
        varying vec3 vWorldPosition;
        void main() {
            vec4 worldPos = modelMatrix * vec4(position, 1.0);
            vWorldPosition = worldPos.xyz;
            gl_Position = projectionMatrix * viewMatrix * worldPos;
        }
    `;
    
    const fragmentShader = `
        varying vec3 vWorldPosition;
        uniform vec3 boxMin;
        uniform vec3 boxMax;
        uniform float time;
        uniform float density;
        uniform vec3 color;

        vec2 intersectAABB(vec3 ro, vec3 rd, vec3 bMin, vec3 bMax) {
            vec3 t0 = (bMin - ro) / (rd + vec3(1e-6));
            vec3 t1 = (bMax - ro) / (rd + vec3(1e-6));
            vec3 tmin = min(t0, t1);
            vec3 tmax = max(t0, t1);
            float dstA = max(max(tmin.x, tmin.y), tmin.z);
            float dstB = min(min(tmax.x, tmax.y), tmax.z);
            return vec2(max(0.0, dstA), dstB);
        }

        float getDensity(vec3 p, float t) {
            vec3 c1 = p * 0.05 + vec3(t * 0.15, -t * 0.08, t * 0.1);
            vec3 c2 = p * 0.13 - vec3(t * 0.06, t * 0.12, -t * 0.04);
            float n1 = (sin(c1.x) * cos(c1.y) + sin(c1.y) * cos(c1.z) + sin(c1.z) * cos(c1.x)) * 0.33;
            float n2 = (sin(c2.x) * cos(c2.y) + sin(c2.y) * cos(c2.z) + sin(c2.z) * cos(c2.x)) * 0.33;
            return max(0.0, n1 * 0.7 + n2 * 0.3 + 0.5);
        }

        void main() {
            vec3 ro = cameraPosition;
            vec3 rd = normalize(vWorldPosition - cameraPosition);

            vec2 bounds = intersectAABB(ro, rd, boxMin, boxMax);
            float t_entry = bounds.x;
            float t_exit = bounds.y;

            if (t_entry >= t_exit || t_exit <= 0.0) {
                discard;
            }

            const int steps = 24;
            float stepSize = (t_exit - t_entry) / float(steps);
            float t = t_entry + stepSize * 0.5;
            float accumulated = 0.0;

            for (int i = 0; i < steps; i++) {
                vec3 p = ro + t * rd;
                vec3 dMin = p - boxMin;
                vec3 dMax = boxMax - p;
                vec3 eDist = min(dMin, dMax);
                float edgeFade = min(min(eDist.x, eDist.y), eDist.z);
                float fade = smoothstep(0.0, 10.0, edgeFade);

                float d = getDensity(p, time) * fade;
                accumulated += d * stepSize * density * 0.01;
                t += stepSize;
            }

            float alpha = 1.0 - exp(-accumulated);
            if (alpha <= 0.01) discard;

            gl_FragColor = vec4(color, alpha);
        }
    `;
    
    const boxMin = new THREE.Vector3(-70, 0, -70);
    const boxMax = new THREE.Vector3(70, 45, 50);
    
    appState.hazeMaterial = new THREE.ShaderMaterial({
        vertexShader: vertexShader,
        fragmentShader: fragmentShader,
        uniforms: {
            boxMin: { value: boxMin },
            boxMax: { value: boxMax },
            time: { value: 0.0 },
            density: { value: CFG.hazeDensity * BEAM_HDR_SCALE },
            color: { value: new THREE.Color(0x0a0a20) }
        },
        transparent: true,
        depthWrite: false,
        side: THREE.BackSide,
        blending: THREE.NormalBlending
    });
    
    appState.hazeSystem = new THREE.Mesh(geo, appState.hazeMaterial);
    appState.hazeSystem.position.set(0, 22.5, -10);
    scene.add(appState.hazeSystem);
}

export function createHaze() {
    if (CFG.hazeDensity > 0) {
        scene.fog = new THREE.FogExp2(0x020205, CFG.hazeDensity * 0.03);
        initVolumetricHaze();
    } else {
        scene.fog = null;
        if (appState.hazeSystem) {
            scene.remove(appState.hazeSystem);
            appState.hazeSystem.geometry.dispose();
            appState.hazeSystem = null;
        }
    }

    if (typeof appState.laserCoreIM !== 'undefined' && appState.laserCoreIM) {
        appState.laserCoreIM.material.opacity = (0.1 + CFG.hazeDensity * 0.3) * BEAM_HDR_SCALE;
    }
    if (typeof appState.laserTubeIM !== 'undefined' && appState.laserTubeIM) {
        appState.laserTubeIM.material.opacity = (CFG.hazeDensity * 0.15) * BEAM_HDR_SCALE;
    }
    if (typeof appState.mhCoreIM !== 'undefined' && appState.mhCoreIM) {
        appState.mhCoreIM.material.opacity = mhCoreOpacity(CFG.hazeDensity);
    }
    if (typeof appState.mhWashIM !== 'undefined' && appState.mhWashIM) {
        appState.mhWashIM.material.opacity = mhWashOpacity(CFG.hazeDensity);
    }
}

function initConfetti() {
    if (appState.confettiIM) {
        scene.remove(appState.confettiIM);
        if (appState.confettiIM.instanceMatrix && typeof appState.confettiIM.instanceMatrix.dispose === 'function') appState.confettiIM.instanceMatrix.dispose();
        if (appState.confettiIM.instanceColor && typeof appState.confettiIM.instanceColor.dispose === 'function') appState.confettiIM.instanceColor.dispose();
    }
    
    const count = 600;
    const geo = new THREE.PlaneGeometry(1.5, 0.75); // Made much larger so it's visible at distance
    const mat = new THREE.MeshBasicMaterial({
        color: 0xffffff,
        side: THREE.DoubleSide,
        transparent: true,
        depthWrite: false
    });
    
    appState.confettiIM = new THREE.InstancedMesh(geo, mat, count);
    appState.confettiIM.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    scene.add(appState.confettiIM);
    
    confettiParticles.length = 0;
    const colors = [
        new THREE.Color(0xff0055), // pink
        new THREE.Color(0x00ffcc), // cyan/teal
        new THREE.Color(0x0088ff), // blue
        new THREE.Color(0xffff00), // yellow
        new THREE.Color(0xff7700), // orange
        new THREE.Color(0xff00ff)  // magenta
    ];
    
    for (let i = 0; i < count; i++) {
        confettiParticles.push({
            pos: new THREE.Vector3(0, -999, 0),
            vel: new THREE.Vector3(0, 0, 0),
            rot: new THREE.Vector3(Math.random() * Math.PI, Math.random() * Math.PI, Math.random() * Math.PI),
            rotVel: new THREE.Vector3((Math.random() - 0.5) * 8, (Math.random() - 0.5) * 8, (Math.random() - 0.5) * 8),
            scale: new THREE.Vector3(1, 1, 1),
            color: colors[i % colors.length].clone(),
            life: 0,
            maxLife: 0,
            active: false
        });
        appState.confettiIM.setColorAt(i, confettiParticles[i].color);
    }
    if (appState.confettiIM.instanceColor) appState.confettiIM.instanceColor.needsUpdate = true;
}

export function triggerConfettiBurst() {
    let countToSpawn = 120;
    let spawned = 0;
    for (let i = 0; i < confettiParticles.length; i++) {
        const p = confettiParticles[i];
        if (!p.active) {
            p.pos.set(
                (Math.random() - 0.5) * 65,
                15 + Math.random() * 5, // Lower spawn height so it's not above the ceiling
                -12 + (Math.random() - 0.5) * 32
            );
            
            p.vel.set(
                (Math.random() - 0.5) * 7,
                -5 - Math.random() * 5,
                (Math.random() - 0.5) * 7
            );
            
            p.rot.set(Math.random() * Math.PI, Math.random() * Math.PI, Math.random() * Math.PI);
            p.rotVel.set((Math.random() - 0.5) * 10, (Math.random() - 0.5) * 10, (Math.random() - 0.5) * 10);
            p.life = 1.0;
            p.maxLife = 4.5 + Math.random() * 3.5;
            p.active = true;
            
            spawned++;
            if (spawned >= countToSpawn) break;
        }
    }
}

export function updateConfetti(dt) {
    if (!appState.confettiIM) return;
    
    let matrixNeedsUpdate = false;
    for (let i = 0; i < confettiParticles.length; i++) {
        const p = confettiParticles[i];
        if (p.active) {
            p.vel.y += -9.81 * dt;
            p.vel.x += (CFG.windX || 0.0) * dt * 2.2 + Math.sin(appState.t * 4.5 + i) * dt * 1.6;
            p.vel.z += (CFG.windY || 0.0) * dt * 2.2 + Math.cos(appState.t * 3.8 + i) * dt * 1.6;
            
            p.vel.x *= Math.exp(-0.45 * dt);
            p.vel.y *= Math.exp(-0.35 * dt);
            p.vel.z *= Math.exp(-0.45 * dt);
            
            p.pos.addScaledVector(p.vel, dt);
            p.rot.addScaledVector(p.rotVel, dt);
            p.life -= dt / p.maxLife;
            
            if (p.pos.y < 0.05) {
                p.pos.y = 0.05;
                p.vel.set(0, 0, 0);
                p.rotVel.set(0, 0, 0);
                p.rot.x = Math.PI / 2;
                p.rot.z = 0;
            }
            
            if (p.life <= 0) {
                p.active = false;
                p.pos.set(0, -999, 0);
            }
            
            dummy.position.copy(p.pos);
            dummy.rotation.setFromVector3(p.rot);
            const s = Math.min(1.0, p.life * 4.0);
            dummy.scale.set(s, s, s);
            dummy.updateMatrix();
            appState.confettiIM.setMatrixAt(i, dummy.matrix);
            matrixNeedsUpdate = true;
        } else {
            dummy.position.set(0, -999, 0);
            dummy.updateMatrix();
            appState.confettiIM.setMatrixAt(i, dummy.matrix);
        }
    }
    
    appState.confettiIM.instanceMatrix.needsUpdate = true;
}

function createFogTexture() {
    const canvas = document.createElement('canvas');
    canvas.width = 128; canvas.height = 128;
    const ctx = canvas.getContext('2d');
    const grad = ctx.createRadialGradient(64, 64, 0, 64, 64, 64);
    grad.addColorStop(0, 'rgba(240, 240, 250, 0.45)');
    grad.addColorStop(0.3, 'rgba(220, 220, 235, 0.18)');
    grad.addColorStop(0.7, 'rgba(190, 190, 205, 0.05)');
    grad.addColorStop(1, 'rgba(0, 0, 0, 0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 128, 128);
    return new THREE.CanvasTexture(canvas);
}

function initFogSimulation() {
    if (appState.fogIM) {
        scene.remove(appState.fogIM);
        if (appState.fogIM.instanceMatrix && typeof appState.fogIM.instanceMatrix.dispose === 'function') appState.fogIM.instanceMatrix.dispose();
    }
    
    if (!appState.fogTexture) {
        appState.fogTexture = createFogTexture();
    }
    
    const count = 400;
    const geo = new THREE.PlaneGeometry(6.5, 6.5);
    const mat = new THREE.MeshBasicMaterial({
        map: appState.fogTexture,
        transparent: true,
        opacity: 0.18,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        side: THREE.DoubleSide
    });
    
    appState.fogIM = new THREE.InstancedMesh(geo, mat, count);
    appState.fogIM.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    scene.add(appState.fogIM);
    
    fogParticles.length = 0;
    for (let i = 0; i < count; i++) {
        fogParticles.push({
            pos: new THREE.Vector3(0, -999, 0),
            vel: new THREE.Vector3(0, 0, 0),
            life: 0,
            maxLife: 1.0,
            scale: 1.0,
            rot: Math.random() * Math.PI * 2,
            rotVel: (Math.random() - 0.5) * 0.4,
            active: false
        });
        
        dummy.position.set(0, -999, 0);
        dummy.updateMatrix();
        appState.fogIM.setMatrixAt(i, dummy.matrix);
    }
    appState.fogIM.instanceMatrix.needsUpdate = true;
}

export function triggerFogJet(x, y, z, vx, vy, vz) {
    let spawned = 0;
    for (let i = 0; i < fogParticles.length; i++) {
        const p = fogParticles[i];
        if (!p.active) {
            p.pos.set(x + (Math.random() - 0.5) * 2.5, y, z + (Math.random() - 0.5) * 2.5);
            p.vel.set(
                vx + (Math.random() - 0.5) * 2.8,
                vy + Math.random() * 2.2,
                vz + (Math.random() - 0.5) * 2.8
            );
            p.life = 1.0;
            p.maxLife = 5.5 + Math.random() * 4.0;
            p.scale = 1.0 + Math.random() * 1.6;
            p.rot = Math.random() * Math.PI * 2;
            p.rotVel = (Math.random() - 0.5) * 0.35;
            p.active = true;
            
            spawned++;
            if (spawned >= 20) break;
        }
    }
}

export function updateFogParticles(dt) {
    if (!appState.fogIM) return;
    
    let matrixNeedsUpdate = false;
    const windX = CFG.windX || 0.0;
    const windZ = CFG.windY || 0.0;
    
    for (let i = 0; i < fogParticles.length; i++) {
        const p = fogParticles[i];
        if (p.active) {
            p.vel.y += 0.22 * dt; // organic thermal lift
            p.vel.x += windX * dt * 0.85 + Math.sin(appState.t * 1.6 + i) * dt * 0.35;
            p.vel.z += windZ * dt * 0.85 + Math.cos(appState.t * 1.3 + i) * dt * 0.35;
            
            p.vel.multiplyScalar(Math.exp(-0.45 * dt));
            p.pos.addScaledVector(p.vel, dt);
            p.rot += p.rotVel * dt;
            p.life -= dt / p.maxLife;
            
            if (p.life <= 0) {
                p.active = false;
                p.pos.set(0, -999, 0);
            }
            
            const currentScale = p.scale * (1.0 + (1.0 - p.life) * 2.8);
            
            dummy.position.copy(p.pos);
            dummy.rotation.z = p.rot;
            dummy.scale.set(currentScale, currentScale, currentScale);
            dummy.updateMatrix();
            appState.fogIM.setMatrixAt(i, dummy.matrix);
            matrixNeedsUpdate = true;
        } else {
            dummy.position.set(0, -999, 0);
            dummy.updateMatrix();
            appState.fogIM.setMatrixAt(i, dummy.matrix);
        }
    }
    
    appState.fogIM.instanceMatrix.needsUpdate = true;
}

export function initLaserSpots(count = CFG.laserCount) {
    if (appState.laserSpotsIM) {
        scene.remove(appState.laserSpotsIM);
        if (appState.laserSpotsIM.instanceMatrix && typeof appState.laserSpotsIM.instanceMatrix.dispose === 'function') appState.laserSpotsIM.instanceMatrix.dispose();
        if (appState.laserSpotsIM.instanceColor && typeof appState.laserSpotsIM.instanceColor.dispose === 'function') appState.laserSpotsIM.instanceColor.dispose();
    }
    
    const geo = new THREE.PlaneGeometry(1.2, 1.2).clone();
    
    if (!appState.laserSpotsMaterial) {
        appState.laserSpotsMaterial = new THREE.ShaderMaterial({
            uniforms: THREE.UniformsUtils.merge([
                THREE.UniformsLib['common'],
                THREE.UniformsLib['fog'],
                laserUniforms,
                { map: { value: globalFlareTexture } }
            ]),
            vertexShader: laserSpotsVertexShader,
            fragmentShader: `
                varying vec2 vUv;
                varying vec4 vColor;
                uniform sampler2D map;
                uniform float uBrightness;
                void main() {
                    vec4 texColor = texture2D(map, vUv);
                    gl_FragColor = vec4(vColor.rgb * texColor.rgb, vColor.a * texColor.a * uBrightness);
                }
            `,
            transparent: true,
            blending: THREE.AdditiveBlending,
            depthWrite: false,
            side: THREE.DoubleSide
        });
    } else {
        appState.laserSpotsMaterial.uniforms.map.value = globalFlareTexture;
    }
    
    appState.laserSpotsIM = new THREE.InstancedMesh(geo, appState.laserSpotsMaterial, count);
    appState.laserSpotsIM.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    appState.laserSpotsIM.frustumCulled = false;
    scene.add(appState.laserSpotsIM);
    
    for (let i = 0; i < count; i++) {
        const l = laserObjects[i];
        if (l) {
            dummy.position.copy(l.pos);
        } else {
            dummy.position.set(0, -999, 0);
        }
        dummy.rotation.set(0, 0, 0);
        dummy.scale.set(1, 1, 1);
        dummy.updateMatrix();
        appState.laserSpotsIM.setMatrixAt(i, dummy.matrix);
    }
    appState.laserSpotsIM.instanceMatrix.needsUpdate = true;
    
    setupShaderAttributes(appState.laserSpotsIM, count);
}

export function updateLEDCanvas(dt, energy, bass, mid, high, isPeakDrop) {
    if (!ledCtx) return;
    
    const w = ledCanvas.width;
    const h = ledCanvas.height;
    
    if (appState.customVideoElement && !appState.customVideoElement.paused && !appState.customVideoElement.ended) {
        ledCtx.drawImage(appState.customVideoElement, 0, 0, w, h);
        features.call('ledOverlay', ledCtx, w, h, appState.frameDelta);
        // Paint physical LED grid mask overlay on top of custom video
        ledCtx.fillStyle = ledPattern;
        ledCtx.fillRect(0, 0, w, h);
        ledTexture.needsUpdate = true;
        return;
    }
    
    // music visuals (src/features/ledVisuals.js); "Klassisch" falls through to the bars and ring below
    if (features.first('ledPicture', ledCtx, w, h, { dt, energy, bass, mid, high, isPeakDrop, hues: sectionLaserHues })) {
        features.call('ledOverlay', ledCtx, w, h, appState.frameDelta);
        ledCtx.fillStyle = ledPattern;
        ledCtx.fillRect(0, 0, w, h);
        ledTexture.needsUpdate = true;
        return;
    }

    // Organic trail fade-out
    ledCtx.fillStyle = 'rgba(0, 0, 4, 0.12)';
    ledCtx.fillRect(0, 0, w, h);
    
    const themeCols = CFG.themes[CFG.theme] || [0xffffff];
    const themeColor = new THREE.Color(themeCols[0]);
    const themeHex = '#' + themeColor.getHexString();
    
    // Dynamic wire grid background
    ledCtx.strokeStyle = 'rgba(8, 8, 32, 0.35)';
    ledCtx.lineWidth = 1;
    for (let x = 0; x < w; x += 32) {
        ledCtx.beginPath(); ledCtx.moveTo(x, 0); ledCtx.lineTo(x, h); ledCtx.stroke();
    }
    for (let y = 0; y < h; y += 32) {
        ledCtx.beginPath(); ledCtx.moveTo(0, y); ledCtx.lineTo(w, y); ledCtx.stroke();
    }
    
    // Standard visualizer equalizers (symmetric layout)
    const numBars = 16;
    const barWidth = w / numBars;
    ledCtx.fillStyle = themeHex;
    for (let i = 0; i < numBars; i++) {
        let rVal = 0.08;
        if (i < 4 || i >= 12) rVal = bass * 0.85;
        else if (i < 8 || i >= 8) rVal = mid * 0.65;
        else rVal = high * 0.55;
        
        rVal = Math.min(1.0, rVal + Math.sin(appState.t * 8 + i) * 0.12);
        const barHeight = rVal * h * 0.72;
        ledCtx.fillRect(i * barWidth + 3, h - barHeight, barWidth - 6, barHeight);
    }
    
    // Beautiful center expanding glowing ring
    ledCtx.strokeStyle = themeHex;
    ledCtx.beginPath();
    ledCtx.arc(w/2, h/2, 38 + energy * 85, 0, Math.PI * 2);
    ledCtx.lineWidth = 3 + energy * 7;
    ledCtx.stroke();
    
    // Spooky digital sparks on beats
    if (isPeakDrop) {
        for (let i = 0; i < 4; i++) {
            ledParticles.push({
                x: w/2 + (Math.random() - 0.5) * 90,
                y: h/2 + (Math.random() - 0.5) * 90,
                vx: (Math.random() - 0.5) * 280,
                vy: (Math.random() - 0.5) * 280,
                life: 1.0,
                size: 2 + Math.random() * 3
            });
        }
    }
    
    for (let i = ledParticles.length - 1; i >= 0; i--) {
        const p = ledParticles[i];
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        p.life -= dt * 1.8;
        if (p.life <= 0) {
            ledParticles.splice(i, 1);
            continue;
        }
        ledCtx.fillStyle = `rgba(255, 255, 255, ${p.life})`;
        ledCtx.fillRect(p.x, p.y, p.size, p.size);
    }
    
    features.call('ledOverlay', ledCtx, w, h, appState.frameDelta);
    // Paint physical LED grid mask overlay on top of equalizers/ring/particles
    ledCtx.fillStyle = ledPattern;
    ledCtx.fillRect(0, 0, w, h);
    
    ledTexture.needsUpdate = true;
}
export let minimapCanvas; // set in setupAtmosphere()
export let minimapContainer; // set in setupAtmosphere()
export let mmCtx; // set in setupAtmosphere()
export let beatInd; // set in setupAtmosphere()

export function setupAtmosphere() {
    initCrowd();
    createHaze();
    initConfetti();
    initFogSimulation();
    initLaserSpots();
    initLaserWriter();
    appState.newFixtures = new FixtureManager(scene, CFG);
    appState.newFixtures.initAll();
    initUpLights(); // after newFixtures: also places the LED bars for the stage
    syncScreenFxStyles();
    minimapCanvas = document.getElementById('minimap');
    minimapContainer = document.getElementById('minimap-container');
    mmCtx = minimapCanvas ? minimapCanvas.getContext('2d') : null;
    beatInd = document.getElementById('beat-indicator');
}
