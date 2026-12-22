// Per-frame steps of the render loop (camera, crowd, lights, studio, particles, render) and initRenderer().
// Split out of main.js (same code). main.js calls the setup function at the end of this
// file at the spot where this code used to run. Values that several modules change live in ./state.js.

import { CFG } from '../config.js';
import * as THREE from 'three';
import {
    canCut, markCut, cinematicTarget, povCandidates, canPovHop
} from '../CameraDirector.js';
import { POV_CONFIG, calculateLookAtYaw, evaluateAudiencePOVCamera } from '../AudiencePOV.js';
import { updateDJAvatar } from '../DJAvatar.js';
import { appState } from './state.js';
import { _camShake, _lookTarget, sectionLaserHues, timelineData } from '../main.js';
import {
    activeKeys, afterImageDamp, autoCamFocus, camera, cinematicClock, controls,
    disposeGLComposer, dronePos, droneShakeOffset, droneShakeRot, droneShakeRotVel,
    droneShakeVel, droneVel, filmTimeUniform, glAfterimage, glBloomPass, glComposer,
    glRenderPass, glRgbShiftPass, initGLComposer, rebuildPostChain, refreshCameraZone,
    renderer, rgbShiftAmount, rgbShiftPass, safeCamTarget, scene, snapshotLaserBeams,
    syncScreenFxStyles, updateRainVisuals
} from './scene.js';
import { BEAM_HDR_SCALE, getShadowStats, setShadowQuality, updateShadowCasters } from './stageEnvironment.js';
import { fireMaterial, sparkMaterial } from './pyro.js';
import {
    MAPPING_SCREEN, crowdObjects, laserObjects, setKeyframeAngleUniforms, syncMappedPoints
} from './lasers.js';
import { crowdInstances, floorRig, updateCrowdLighting } from './crowdAndLaserWriter.js';
import { updateLaserWriter } from './laserWriter.js';
import {
    triggerConfettiBurst, triggerFogJet, updateConfetti, updateFogParticles, updateLEDCanvas
} from './atmosphere.js';
import { features, getPlaybackTime, getSyncTime, hueToHex, showNow } from './playback.js';
import { getCurrentSection } from './songAnalysis.js';
import { liveInputActive } from './transport.js';
import {
    beatState, floorLightColor, getInterpolatedValue, kfAngleToRad, updateTimeline
} from './timeline.js';
import {
    appliedTier, applyPerformanceTier, fLerp, laserDyn, updateDynamicLOD,
    updateInstancedLasers
} from './laserAnimation.js';
import { animate } from './renderLoop.js';
import { saveScreenshot } from './studioTools.js';
import { exportViewFov } from './videoExportRun.js';
import { builderCamera, stageBuilder } from './controllers.js';
import { collectDmxFixtures, dmxOut } from './editors.js';

// Camera shake, drone cam, auto camera, TV mode and crowd POV (part of animateFrame).
export function updateCameraMotion({ section, kick, energy, buildUp, isPeakDrop }) {
    _camShake.set(0, 0, 0);
    if (appState.currentMode === 'live' && appState.peakModeEnabled && !appState.droneEnabled) {
        // Organic, mechanical rumble instead of pure random noise
        const shakeInt = (beatState.isBeat || beatState.isTransient) ? kick * (appState.autoCamEnabled ? 0.5 : 0.3) : 0;
        if (shakeInt > 0.02) {
            const sx = (Math.sin(appState.t * 73) * 0.5 + Math.sin(appState.t * 31) * 0.5) * shakeInt;
            const sy = (Math.cos(appState.t * 62) * 0.5 + Math.sin(appState.t * 47) * 0.5) * shakeInt;
            const sz = (Math.sin(appState.t * 88) * 0.5 + Math.cos(appState.t * 37) * 0.5) * shakeInt;
            _camShake.set(sx, sy, sz);
        }
    }

    // ── Drone Cam, Auto-Camera & TV Mode ───────────────────────────────────────────────
    appState.camTime += appState.frameDelta;
    const _camKey = (appState.playing && !liveInputActive) ? features.first('cameraSample', getSyncTime()) : null;
    if (_camKey) {
        // Keyframed camera path (also drives the video export frame by frame)
        controls.enabled = false;
        camera.position.set(_camKey.pos[0], _camKey.pos[1], _camKey.pos[2]).add(_camShake);
        camera.lookAt(_camKey.target[0], _camKey.target[1], _camKey.target[2]);
        if (Math.abs(camera.fov - _camKey.fov) > 0.01) { camera.fov = _camKey.fov; camera.updateProjectionMatrix(); }
        controls.target.set(_camKey.target[0], _camKey.target[1], _camKey.target[2]);
    } else if (appState.droneEnabled && appState.currentMode === 'live') {
        controls.enabled = false;
        
        const frameDt = appState.frameDelta;
        
        // Calculate forward & right vectors relative to yaw
        const forward = new THREE.Vector3(0, 0, -1);
        forward.applyAxisAngle(new THREE.Vector3(0, 1, 0), appState.droneYaw);
        forward.y = 0;
        forward.normalize();
        
        const right = new THREE.Vector3(1, 0, 0);
        right.applyAxisAngle(new THREE.Vector3(0, 1, 0), appState.droneYaw);
        right.y = 0;
        right.normalize();
        
        const accelPower = 55.0;
        const rotPower = 9.0;
        
        // Key rotations
        if (activeKeys['ArrowLeft'])  appState.droneYawVel += rotPower * frameDt;
        if (activeKeys['ArrowRight']) appState.droneYawVel -= rotPower * frameDt;
        if (activeKeys['ArrowUp'])    appState.dronePitchVel += rotPower * frameDt;
        if (activeKeys['ArrowDown'])  appState.dronePitchVel -= rotPower * frameDt;
        
        // Key movements
        if (activeKeys['KeyW']) droneVel.addScaledVector(forward, accelPower * frameDt);
        if (activeKeys['KeyS']) droneVel.addScaledVector(forward, -accelPower * frameDt);
        if (activeKeys['KeyA']) droneVel.addScaledVector(right, -accelPower * frameDt);
        if (activeKeys['KeyD']) droneVel.addScaledVector(right, accelPower * frameDt);
        if (activeKeys['Space']) droneVel.y += accelPower * frameDt;
        if (activeKeys['ShiftLeft'] || activeKeys['ShiftRight']) droneVel.y -= accelPower * frameDt;
        
        // Physics friction damping
        const linDamp = Math.exp(-4.5 * frameDt);
        droneVel.multiplyScalar(linDamp);
        
        const angDamp = Math.exp(-9.0 * frameDt);
        appState.droneYawVel *= angDamp;
        appState.dronePitchVel *= angDamp;
        
        // Apply flight updates
        appState.droneYaw += appState.droneYawVel * frameDt;
        appState.dronePitch += appState.dronePitchVel * frameDt;
        appState.dronePitch = Math.max(-Math.PI * 0.47, Math.min(Math.PI * 0.47, appState.dronePitch));
        
        dronePos.addScaledVector(droneVel, frameDt);
        
        // Limit flight borders
        dronePos.x = Math.max(-80, Math.min(80, dronePos.x));
        dronePos.y = Math.max(0.8, Math.min(40, dronePos.y));
        dronePos.z = Math.max(-75, Math.min(75, dronePos.z));
        
        // Turn banking (Roll)
        const droneRoll = -appState.droneYawVel * 0.12;
        
        // Physical spring shake on beats
        if (appState.playing && (beatState.isBeat || beatState.isTransient) && kick > 0.15) {
            const shockwaveForce = kick * 2.8;
            droneShakeVel.x += (Math.random() - 0.5) * shockwaveForce;
            droneShakeVel.y += (Math.random() - 0.5) * shockwaveForce;
            droneShakeVel.z += (Math.random() - 0.5) * shockwaveForce;
            
            droneShakeRotVel.x += (Math.random() - 0.5) * shockwaveForce * 0.08;
            droneShakeRotVel.y += (Math.random() - 0.5) * shockwaveForce * 0.08;
        }
        
        // Positional spring physics
        const kPos = 140.0;
        const cPos = 12.0;
        const accelPos = droneShakeOffset.clone().multiplyScalar(-kPos).addScaledVector(droneShakeVel, -cPos);
        droneShakeVel.addScaledVector(accelPos, frameDt);
        droneShakeOffset.addScaledVector(droneShakeVel, frameDt);
        
        // Rotational spring physics
        const kRot = 180.0;
        const cRot = 14.0;
        const accelRot = droneShakeRot.clone().multiplyScalar(-kRot).addScaledVector(droneShakeRotVel, -cRot);
        droneShakeRotVel.addScaledVector(accelRot, frameDt);
        droneShakeRot.addScaledVector(droneShakeRotVel, frameDt);
        
        // Set camera
        camera.position.copy(dronePos).add(droneShakeOffset);
        camera.rotation.set(
            appState.dronePitch + droneShakeRot.x,
            appState.droneYaw + droneShakeRot.y,
            droneRoll,
            'YXZ'
        );
        
        // Speed FOV stretch
        const speedK = droneVel.length();
        camera.fov = THREE.MathUtils.lerp(camera.fov, 55 + speedK * 0.45, fLerp(0.1));
        camera.updateProjectionMatrix();
        
    } else if ((appState.autoCamEnabled || appState.tvModeEnabled) && appState.currentMode === 'live') {
        controls.enabled = false;
        
        if (camera.fov !== 55) {
            camera.fov = 55;
            camera.updateProjectionMatrix();
        }
        
        let targetX, targetY, targetZ;
        let lookX, lookY, lookZ;
        let lerpSpeed = 0.015 + (energy * 0.02) + (beatState.isBeat ? 0.04 : 0);

        if (!appState.camBounds || !appState.tvShots.length) refreshCameraZone();
        if (appState.tvModeEnabled) {
            // TV mode: fixed angles in front of the stage, hard cuts with a
            // minimum shot length (cut timing lives in cutTvCamera()).
            const camObj = appState.tvShots[appState.currentTvCamIdx % appState.tvShots.length];
            const driftAmp = camObj.drift * (1 + (appState.currentTvCamIdx % 3) * 0.5);
            const driftSpeed = 0.06 + (appState.currentTvCamIdx % 4) * 0.02;

            targetX = camObj.pos.x + Math.sin(appState.camTime * driftSpeed) * driftAmp;
            targetY = camObj.pos.y + Math.sin(appState.camTime * driftSpeed * 1.47) * driftAmp * 0.3;
            targetZ = camObj.pos.z + Math.cos(appState.camTime * driftSpeed * 1.23) * driftAmp;

            lookX = camObj.look.x + Math.sin(appState.camTime * 0.1) * camObj.drift * 0.6;
            lookY = camObj.look.y + Math.cos(appState.camTime * 0.15) * camObj.drift * 0.3;
            lookZ = camObj.look.z;

            // Gentle beat pump (was a jump of up to 1.3 m on every beat)
            const beatPump = beatState.flashDecay * 0.25 * (appState.camBounds.scale ?? 1);
            targetY += beatPump;
            lookY += beatPump * 0.5;

            if (appState.justCut) {
                const p0 = safeCamTarget(targetX, targetY, targetZ);
                camera.position.copy(p0);
                autoCamFocus.set(lookX, lookY, lookZ);
                appState.justCut = false;
            }
            lerpSpeed = 0.05;
        } else {
            // Smooth cinematic sweeps. The move changes with the song section,
            // but never before CAMERA_RULES.minShotSec has passed.
            const wantedMode = section ? (section.id % 4) : 0;
            if (wantedMode !== appState.cinematicMode && canCut(cinematicClock, appState.camTime, isPeakDrop ? 'drop' : 'section')) {
                appState.cinematicMode = wantedMode;
                markCut(cinematicClock, appState.camTime);
            }
            const tgt = cinematicTarget(appState.cinematicMode, appState.camTime, { energy, buildUp }, appState.camBounds);
            targetX = tgt.pos.x; targetY = tgt.pos.y; targetZ = tgt.pos.z;
            lookX = tgt.look.x; lookY = tgt.look.y; lookZ = tgt.look.z;
            lerpSpeed = 0.012 + energy * 0.01;
        }

        // Small kick bounce towards the stage, scaled to the room size
        const camScale = appState.camBounds.scale ?? 1;
        targetZ -= kick * 0.8 * camScale;
        targetY -= kick * 0.4 * camScale;
        if (isPeakDrop) {
            // Drop: smooth rumble instead of a random jump every frame
            targetX += Math.sin(appState.camTime * 23) * 0.5 * camScale;
            targetY += Math.sin(appState.camTime * 31) * 0.4 * camScale;
        }

        // Keep the camera in front of the stage and out of the laser beams
        const safe = safeCamTarget(targetX, targetY, targetZ);
        camera.position.lerp(safe, fLerp(lerpSpeed));
        // A lerping camera can still cross a beam on its way: correct the
        // actual position too (smoothly, so it doesn't jitter with scanning beams).
        const actual = safeCamTarget(camera.position.x, camera.position.y, camera.position.z);
        camera.position.lerp(actual, fLerp(0.2));
        autoCamFocus.lerp(_lookTarget.set(lookX, lookY, lookZ), fLerp(Math.min(lerpSpeed * 1.5, 0.99)));
        camera.lookAt(autoCamFocus);

    } else if (appState.crowdPOVEnabled && appState.currentMode === 'live') {
        controls.enabled = false;

        // Track beat triggers for 4-beat crowd hops
        if (beatState.isBeat) {
            appState.povBeatCount++;
            // Hop to another person at most every 4 bars / 8 s (was every 4 beats)
            if (!appState.povHopActive && canPovHop(appState.povBeatCount, appState.camTime - appState.povLastHopTime, isPeakDrop && beatState.isDownbeat)) {
                appState.povBeatCount = 0;
                if (crowdObjects.length > 1) {
                    if (!appState.camBounds) refreshCameraZone();
                    appState.povCurrentCrowdIdx = appState.povTargetCrowdIdx;
                    const members = crowdObjects.map(c => c.mesh ? { x: c.mesh.position.x, z: c.mesh.position.z } : null);
                    const cands = povCandidates(members, appState.camBounds).filter(i => i !== appState.povCurrentCrowdIdx);
                    const nextIdx = cands.length
                        ? cands[Math.floor(Math.random() * cands.length)]
                        : (appState.povCurrentCrowdIdx + 1) % crowdObjects.length;
                    appState.povTargetCrowdIdx = nextIdx;
                    appState.povLastHopTime = appState.camTime;
                    appState.povHopElapsed = 0.0;
                    appState.povHopActive = true;
                }
            }
            // Smooth random yaw jitter target on beat
            appState.povTargetYawVarianceDeg = (Math.random() - 0.5) * 2 * POV_CONFIG.yawVarianceLimitDeg;
        }

        if (kick > POV_CONFIG.kickShake.thresholdBassEnergy) {
            appState.povKickElapsed = 0.0;
        } else {
            appState.povKickElapsed += appState.frameDelta;
        }

        if (appState.povHopActive) {
            appState.povHopElapsed += appState.frameDelta;
            if (appState.povHopElapsed >= POV_CONFIG.hopTransition.duration) {
                appState.povHopActive = false;
                appState.povCurrentCrowdIdx = appState.povTargetCrowdIdx;
            }
        }

        appState.povYawVarianceDeg = THREE.MathUtils.lerp(appState.povYawVarianceDeg, appState.povTargetYawVarianceDeg, fLerp(0.08));

        const currentMember = (crowdObjects[appState.povCurrentCrowdIdx]?.mesh) ? {
            x: crowdObjects[appState.povCurrentCrowdIdx].mesh.position.x,
            y: crowdObjects[appState.povCurrentCrowdIdx].baseY || 0,
            z: crowdObjects[appState.povCurrentCrowdIdx].mesh.position.z
        } : { x: 0, y: 0, z: 10 };

        const targetMember = (crowdObjects[appState.povTargetCrowdIdx]?.mesh) ? {
            x: crowdObjects[appState.povTargetCrowdIdx].mesh.position.x,
            y: crowdObjects[appState.povTargetCrowdIdx].baseY || 0,
            z: crowdObjects[appState.povTargetCrowdIdx].mesh.position.z
        } : currentMember;

        const isPortrait = (typeof appState.tiktokModeEnabled !== 'undefined' && appState.tiktokModeEnabled);
        const povFrame = evaluateAudiencePOVCamera({
            currentCrowdMember: currentMember,
            targetCrowdMember: appState.povHopActive ? targetMember : null,
            hopElapsed: appState.povHopElapsed,
            timeSeconds: appState.t,
            bpm: (typeof appState.songMap !== 'undefined' && appState.songMap && appState.songMap.bpm) ? appState.songMap.bpm : 128,
            beatEnergy: energy,
            kickElapsed: appState.povKickElapsed,
            isPortraitMode: isPortrait,
            landscapeVFOV: 55
        });

        camera.position.set(povFrame.position.x, povFrame.position.y, povFrame.position.z);
        
        // Look at the DJ booth / stage (per preset) with yaw variance
        if (!appState.camBounds) refreshCameraZone();
        const stageTarget = { x: appState.camBounds.focus.x, y: 2.0, z: appState.camBounds.focus.z };
        const yawRad = calculateLookAtYaw(camera.position, stageTarget, appState.povYawVarianceDeg);
        const lookDistance = 25.0;
        const lookX = camera.position.x + Math.sin(yawRad) * lookDistance;
        const lookZ = camera.position.z + Math.cos(yawRad) * lookDistance;
        camera.lookAt(lookX, 2.0, lookZ);

        if (camera.fov !== povFrame.fov) {
            camera.fov = povFrame.fov;
            camera.updateProjectionMatrix();
        }

    } else if (appState.currentMode === 'live' && !appState.droneEnabled && !appState.crowdPOVEnabled) {
        controls.enabled = true;
        if (camera.fov !== 55) {
            camera.fov = 55;
            camera.updateProjectionMatrix();
        }
    }
}

// Live crowd silhouettes (part of animateFrame).
export function updateLiveCrowd({ energy, buildUp, bpmBeatPhase }) {
    if (appState.liveCrowdEnabled && crowdObjects.length > 0) {
        const isDrop = appState.playing && energy > 0.85 && buildUp < 0.2;
        const bouncePow = (appState.playing && appState.raybounceEnabled) ? (0.5 + energy * 1.2) : 0;

        crowdObjects.forEach((c, idx) => {
            if (c.lod === 2) return; // Completely hidden, skip calculations!

            if (c.lod === 1) {
                // Simplified fast jump, bypass arm texture/material changes
                const bounceTime = appState.playing ? (bpmBeatPhase * Math.PI + c.phase * 0.3) : (appState.t * 4.0 + c.phase);
                const rawJump = Math.max(0, Math.sin(bounceTime));
                const myJump = appState.playing ? (rawJump * rawJump) * c.jumpHeight * bouncePow * 1.5 : 0;
                c.mesh.position.y = c.baseY + (isDrop ? myJump * 1.5 : myJump);
                return;
            }

            // LOD 0: Full high-fidelity animations
            // Free-running head wobble
            const headBob = Math.sin(appState.t * 4.0 + c.phase) * 0.015 * (0.5 + energy);
            
            // BPM synced jump -> full bounce curve (squared sine) matching the exact beat
            const bounceTime = appState.playing ? (bpmBeatPhase * Math.PI + c.phase * 0.3) : (appState.t * 4.0 + c.phase);
            const rawJump = Math.max(0, Math.sin(bounceTime)); // Top half only
            const myJump = appState.playing ? Math.pow(rawJump, 2.0) * c.jumpHeight * bouncePow * 1.5 : 0;
            
            c.mesh.position.y = c.baseY + headBob + (isDrop ? myJump * 1.5 : myJump);

            // Dynamically raise hands on drop or high buildUp
            if (c.armsUpPossible) {
                const wantsUp = isDrop || buildUp > 0.6 || (energy > 0.8 && idx % 3 === 0);
                if (wantsUp && !c.isUp) {
                    c.mesh.material = c.matUp;
                    c.isUp = true;
                } else if (!wantsUp && c.isUp && Math.random() < 0.05) {
                    c.mesh.material = c.matDown;
                    c.isUp = false;
                }
            }
        });
    }
}

// Floor lights, screen FX, bloom, fixtures, DJ avatar, performance tier, DMX (part of animateFrame).
export function updateLightsFxAndOutputs({ isSilent, bass, kick, energy, buildUp, isPeakDrop, secPat, hasVideoColor }) {
    if (floorRig) {
        floorRig.update(appState.lightCue, {
            mode: CFG.floorMode || 'auto',
            intensity: CFG.ulIntensity,
            tubeIntensity: CFG.ulIntensity,
            colorAt: floorLightColor,
            dt: appState.frameDelta,
        });
    }

    // ── VJ Console Post-Processing Update ───────────────────────
    if (appState.fxVhsEnabled) {
        // RGB shift amount scales with kick/energy
        let shift = 0.0015 + (beatState.isBeat ? kick * 0.008 : 0) + (energy * 0.002);
        if (isPeakDrop) shift += Math.random() * 0.04; // Extreme visual glitch on drop
        rgbShiftAmount.value = shift;
        filmTimeUniform.value += 3.0 * appState.frameDelta * CFG.speed * (isPeakDrop ? 4.0 : 1.0);
        if (glRgbShiftPass) glRgbShiftPass.uniforms.amount.value = shift;
    }

    if (appState.fxBlurEnabled) {
        // Drive the blur FX from bass/energy directly, independent of the peak-mode flag
        let damp = 0.75 + (beatState.isBeat ? kick * 0.20 : 0) + (energy * 0.10);
        afterImageDamp.value = Math.min(0.98, damp);
        if (glAfterimage) glAfterimage.uniforms.damp.value = Math.min(0.98, damp);
    }

    // ── Music-reactive bloom ─────────────────────────────────────
    // A laser show lives on its glow: pump it on the kick and open it right up
    // on a drop, so beams bloom instead of sitting flat on the screen.
    if (glBloomPass) {
        const pump = appState.glBloomStrength * (CFG.laserGlow ?? 1) * (1.0 + energy * 0.30 + beatState.flashDecay * 0.35 + (isPeakDrop ? 0.25 : 0));
        glBloomPass.strength += (pump - glBloomPass.strength) * fLerp(0.25);
    }

    if (appState.newFixtures) {
        appState.newFixtures.update({
            t: appState.t,
            energy,
            bass,
            kick,
            kickHit: laserDyn.kick || 0,   // drum hit envelopes (LaserDynamics)
            snareHit: laserDyn.snare || 0,
            isSilent,
            isPeakDrop,
            buildUp,
            secPat,
            beatState,
            hasVideoColor,
            videoBaseHue: appState.videoBaseHue,
            sectionLaserHues,
            playing: appState.playing,
            hueToHex,
            cue: appState.lightCue,
            colorAt: floorLightColor,
            flashGuard: appState.flashGuard,
            nowSec: showNow() / 1000,
            dt: appState.frameDelta,
        });
    }

    // ── 3D DJ Avatar Audio Kinematics Update (R6) ────────────────
    if (appState.djAvatarEnabled && appState.djAvatarRig) {
        updateDJAvatar(appState.djAvatarRig, appState.frameDelta, {
            time: appState.t,
            bpm: (typeof appState.songMap !== 'undefined' && appState.songMap && appState.songMap.bpm) ? appState.songMap.bpm : 128,
            beatEnergy: energy,
            kickEnergy: kick,
            bassEnergy: bass,
            isDrop: isPeakDrop || (energy > 0.88 && bass > 0.80)
        });
    }

    syncScreenFxStyles();

    if (appState.isOfflineRendering) { /* the export keeps its own quality (exportQuality) */ }
    else if ((CFG.performanceTier || 'auto') === 'auto') {
        if (appliedTier !== 'auto') applyPerformanceTier(true);
        if (appState.realFrameDelta > 0 && appState.realFrameDelta < 1) updateDynamicLOD(appState.realFrameDelta);
    } else if (appliedTier !== CFG.performanceTier) applyPerformanceTier(true);
    if (CFG.dmx && (CFG.dmx.enabled || dmxOut.state !== 'off')) dmxOut.update(performance.now(), CFG.dmx, collectDmxFixtures);
}

// Studio keyframes, projection mapping and haze tint (part of animateFrame).
export function updateStudioMappingAndHaze({ section, isSilent, bass, melody, kick, energy, mid, high, buildUp, isPeakDrop, tAnim }) {
    if (!appState.isMappingMode) {
      updateInstancedLasers(appState.t, tAnim, energy, bass, mid, high, kick, isPeakDrop, isSilent, section, melody, buildUp);
      snapshotLaserBeams();
    }

    // ── MODE B: TIMELINE & MAPPING OVERRIDES ──────────────────────────────────
    // The beams are aimed on the GPU, so these overrides have to reach the
    // shaders: writing l.rot (as this block used to) changed nothing on screen.

    // Apply Timeline keyframes to global params
    const plTime = getSyncTime();
    let kfPan = 0;
    let kfTilt = 0;
    
    if (appState.currentMode === 'studio') {
        if (timelineData.intensity.length > 0) CFG.intensity = getInterpolatedValue('intensity', plTime);
        if (timelineData.speed.length > 0) CFG.speed = getInterpolatedValue('speed', plTime);
        
        kfPan = timelineData.pan.length > 0 ? kfAngleToRad(getInterpolatedValue('pan', plTime)) : 0;
        // Higher on the track = beams up (a positive shader tilt aims down).
        kfTilt = timelineData.tilt.length > 0 ? -kfAngleToRad(getInterpolatedValue('tilt', plTime)) : 0;
    }
    setKeyframeAngleUniforms(kfPan, kfTilt);
    
    // Process Mapped Points (from SVG/PNG)
    if (appState.isMappingMode && appState.projectedPoints.length > 0) {
        const traceSpeed = 4.0; 
        const isDivide = document.getElementById('param-mapping-divide')?.checked;
        laserObjects.forEach((l, li) => {
             let pt;
             if (isDivide) {
                 const segmentSize = Math.floor(appState.projectedPoints.length / laserObjects.length);
                 if (segmentSize > 0) {
                     const startIdx = li * segmentSize;
                     const simIndex = startIdx + Math.floor((appState.t * 60 * traceSpeed) % segmentSize);
                     pt = appState.projectedPoints[simIndex];
                 } else {
                     pt = appState.projectedPoints[li % appState.projectedPoints.length];
                 }
             } else {
                 const pathOffset = (li / laserObjects.length) * appState.projectedPoints.length;
                 const simIndex = Math.floor((appState.t * 60 * traceSpeed + pathOffset) % appState.projectedPoints.length);
                 pt = appState.projectedPoints[simIndex];
             }
             // Every laser aims at its point of the shape on one shared virtual
             // screen over the crowd, so the beams converge into the outline.
             const dx = pt.x * MAPPING_SCREEN.size - l.pos.x;
             const dy = MAPPING_SCREEN.y + pt.y * MAPPING_SCREEN.size - l.pos.y;
             const dz = MAPPING_SCREEN.z - l.pos.z;
             let pan = Math.atan2(dx, dz) - (l.baseYaw || 0);
             pan = Math.atan2(Math.sin(pan), Math.cos(pan)); // wrap to [-π, π]
             l.mappedPan = pan;
             l.mappedTilt = -Math.atan2(dy, Math.hypot(dx, dz)); // positive tilt aims down
             l.rot.x = l.mappedTilt + kfTilt;
             l.rot.y = (l.baseYaw || 0) + l.mappedPan + kfPan;
             l.rot.z = 0;
        });
        syncMappedPoints(true);
        updateInstancedLasers(appState.t, tAnim, energy, bass, mid, high, kick, isPeakDrop, isSilent, section, melody, buildUp, true);
    } else {
        syncMappedPoints(false);
    }

    // ── Haze: tint particles to active section hue + beat flicker ───
    if (appState.hazeSystem && appState.hazeMaterial) {
      if (appState.hazeMaterial.uniforms) {
          appState.hazeMaterial.uniforms.time.value = tAnim;
          const activeSec = appState.playing ? getCurrentSection() : null;
          if (activeSec && sectionLaserHues.length > 0) {
              const hHex = hueToHex(sectionLaserHues[0], 0.7, 0.18 + energy * 0.12 + beatState.flashDecay * 0.12);
              appState.hazeMaterial.uniforms.color.value.setHex(hHex);
          }
          appState.hazeMaterial.uniforms.density.value = (0.09 + beatState.flashDecay * 0.14) * CFG.hazeDensity * BEAM_HDR_SCALE;
      }
      appState.hazeSystem.rotation.y += 0.009 * appState.frameDelta; // very slow drift
    }
}

// Particles, LED canvas, laser writer, timeline, bokeh, drone post FX, shadows, crowd (part of animateFrame).
export function updateParticlesAndScene({ bass, kick, energy, mid, high, isPeakDrop }) {
    const dt = appState.frameDelta; // real elapsed time (clamped in animate())
    
    if (appState.playing) {
        if (isPeakDrop && beatState.isBeat) {
            if (appState.autoConfettiEnabled) triggerConfettiBurst();
            if (Math.random() > 0.5) {
                triggerFogJet(-28, 0.2, -22, 1.5, 0.4, 0.4);
                triggerFogJet(28, 0.2, -22, -1.5, 0.4, 0.4);
            }
        }
    }
    
    updateConfetti(dt);
    updateFogParticles(dt);
    updateRainVisuals(dt);
    updateLEDCanvas(dt, energy, bass, mid, high, isPeakDrop);
    updateLaserWriter(dt);

    updateTimeline();

  // ── Anamorphic Bokeh Stretch & Chromatic Aberration ───────────
  const activeBokeh = appState.droneEnabled ? 1.6 : 1.0;
  if (fireMaterial.uniforms && fireMaterial.uniforms.uBokehStretch) {
      fireMaterial.uniforms.uBokehStretch.value = activeBokeh;
  }
  if (sparkMaterial.uniforms && sparkMaterial.uniforms.uBokehStretch) {
      sparkMaterial.uniforms.uBokehStretch.value = activeBokeh;
  }
  appState.pyroSystems.forEach(ps => {
      if (ps.points && ps.points.material && ps.points.material.uniforms && ps.points.material.uniforms.uBokehStretch) {
          ps.points.material.uniforms.uBokehStretch.value = activeBokeh;
      }
  });

  if (appState.droneEnabled) {
      if (!appState.lastDronePostState) {
          appState.lastDronePostState = true;
          rgbShiftPass.enabled = true;
          rebuildPostChain();
      }
      rgbShiftAmount.value = 0.0012 + kick * 0.0035;
      if (glRgbShiftPass) glRgbShiftPass.uniforms.amount.value = rgbShiftAmount.value;
  } else {
      if (appState.lastDronePostState) {
          appState.lastDronePostState = false;
          rgbShiftPass.enabled = appState.fxVhsEnabled;
          rgbShiftAmount.value = 0.0015;
          if (glRgbShiftPass) glRgbShiftPass.uniforms.amount.value = 0.0015;
          rebuildPostChain();
    }
  }

  // Aim the shadow casters. Must run after the moving-head update, which is what
  // fills activeBeams, and before the render that consumes the shadow maps.
  updateShadowCasters();

  // Update Volumetric Dynamic Lighting on the Crowd
  updateCrowdLighting(appState.frameDelta);
  if (crowdInstances) crowdInstances.sync(crowdObjects);
}

// Render the frame (composer or plain) and take a pending screenshot (part of animateFrame).
export function renderFrameOutput() {
  camera.position.add(_camShake);
  // portrait video: open the lens so the stage still fits (only for this picture)
  const wideFov = exportViewFov(camera.fov), baseFov = camera.fov;
  if (wideFov && Math.abs(wideFov - baseFov) > 0.01) { camera.fov = wideFov; camera.updateProjectionMatrix(); }

  const activeCam = stageBuilder.active ? builderCamera : camera;

  // Render pipeline — EffectComposer (bloom + FX) with a plain render as fallback.
  // In VR the headset needs a direct stereo render (the composer is mono).
  if (glComposer && !(renderer.xr && renderer.xr.isPresenting)) {
      try {
          // The builder uses an orthographic camera; keep the pass in sync with it.
          if (glRenderPass && glRenderPass.camera !== activeCam) glRenderPass.camera = activeCam;
          glComposer.render(appState.frameDelta);
      } catch (e) {
          console.warn('EffectComposer.render() failed, falling back to direct render:', e.message || e);
          disposeGLComposer();
          renderer.toneMapping = THREE.ACESFilmicToneMapping;
          renderer.render(scene, activeCam);
      }
  } else {
      // Guarded too: a driver-level failure here must not take the loop down.
      try {
          renderer.render(scene, activeCam);
      } catch (err) {
          console.warn('renderer.render() failed:', err);
      }
  }

  if (appState.needsScreenshot) {
      appState.needsScreenshot = false;
      saveScreenshot();
  }

  // The shake is only for this frame's picture. Leaving it in made the camera
  // drift (it was added again every frame and never taken out).
  camera.position.sub(_camShake);
  if (camera.fov !== baseFov) { camera.fov = baseFov; camera.updateProjectionMatrix(); }
}

// The renderer is constructed synchronously above; this only wires up the post
// chain and starts the loop. It stays async because the WebGPU experiment used
// to await renderer.init() here, and callers/tests may still await it.
async function initRenderer() {
    initGLComposer();
    renderer.setAnimationLoop(animate);

    // Debug handle for performance work: renderer.info carries draw calls and
    // triangle counts, which is the only way to compare rendering cost between
    // builds without guessing. Read-only from the app's point of view.
    if (typeof window !== 'undefined') {
        window.__laserrave = {
            get renderer() { return renderer; },
            get composer() { return glComposer; },
            get scene() { return scene; },
            get camera() { return camera; },
            get controls() { return controls; },
            get fps() { return appState.smoothedFPS; },
            get info() {
                const r = renderer && renderer.info;
                if (!r) return null;
                return {
                    drawCalls: r.render.calls,
                    triangles: r.render.triangles,
                    programs: r.programs ? r.programs.length : 0,
                    geometries: r.memory.geometries,
                    textures: r.memory.textures
                };
            },
            get cfg() { return CFG; },
            get laserDyn() { return laserDyn; }, // accent, width, opLevel, kick, snare (debug)
            get bloom() { return glBloomPass; },
            get livePattern() { return appState.livePatternNow; },
            get forcedPattern() { return appState.forcedPatternNow; },
            get playing() { return appState.playing; },
            get songMap() { return appState.songMap; }, // debug / screenshot scripts
            /** Aim of every laser as drawn: [x, y, tilt in degrees (> 0 = down), brightness] (debug / show checks). */
            get laserAim() {
                const buf = appState.customPoseBuf;
                return laserObjects.map((l, i) => [l.pos.x, l.pos.y, buf && buf.length > i * 3 + 2 ? buf[i * 3 + 2] * 180 / Math.PI : l.rot.x * 180 / Math.PI, buf ? buf[i * 3] : 1]);
            },
            get time() { return getPlaybackTime(); },
            /**
             * Screenshot scripts: stop the real-time loop and draw the show at
             * song time t (s), like the video export does. Call it for a few
             * frames in a row (t, t + 1/60, …) so smoothed values settle.
             * stopAt() hands the loop back to the real-time clock.
             */
            renderAt(time) {
                if (!appState.audioBuffer || !appState.audioCtx) return false;
                renderer.setAnimationLoop(null);
                if (!appState.isOfflineRendering) appState.exportClockMs = performance.now();
                appState.isOfflineRendering = true;
                appState.playbackStartCtxTime = appState.audioCtx.currentTime;
                appState.playbackStartOffset = time;
                appState.playing = true;
                animate();
                return true;
            },
            stopAt() {
                appState.isOfflineRendering = false;
                appState.manualDropUntil = 0;
                appState.playing = false;
                renderer.setAnimationLoop(animate);
            },
            /**
             * Live brightness trim for the additive beams, relative to the
             * calibrated BEAM_HDR_SCALE. 1 = as shipped, >1 brighter, <1 dimmer.
             * Lets a value be dialled in by eye before baking it into the
             * constant. Not persisted.
             */
            setBeamBrightness(k) {
                if (!this._beamBase) {
                    this._beamBase = [];
                    scene.traverse(o => {
                        const m = o.material;
                        if (!m || m.blending !== THREE.AdditiveBlending) return;
                        this._beamBase.push({
                            m,
                            opacity: m.opacity,
                            uOM: (m.uniforms && m.uniforms.uOpacityMultiplier)
                                ? m.uniforms.uOpacityMultiplier.value : null
                        });
                    });
                }
                this._beamBase.forEach(e => {
                    e.m.opacity = e.opacity * k;
                    if (e.uOM !== null) e.m.uniforms.uOpacityMultiplier.value = e.uOM * k;
                });
                return `${this._beamBase.length} additive Materialien auf x${k} gesetzt`;
            },
            get shadows() { return typeof getShadowStats === 'function' ? getShadowStats() : null; },
            /**
             * Toggles shadows at runtime so their cost can be A/B'd in a single
             * session, on the same machine and the same scene — the only way to
             * get a trustworthy before/after number.
             */
            setShadows(on) { setShadowQuality(on ? 0 : 2); return getShadowStats(); }
        };
    }
}

export function setupFrameUpdates() {
    initRenderer();
}
