// Formation / beam controls and laser selection.
// Split out of main.js (same code). main.js calls the setup function at the end of this
// file at the spot where this code used to run. Values that several modules change live in ./state.js.

import { CFG } from '../config.js';
import * as THREE from 'three';
import { aimAtTarget } from '../LaserEngine.js';
import { appState } from './state.js';
import { boxHelpers, isTargetingMode, setTargetingMode } from '../main.js';
import {
    camera, mouse, raycaster, renderer, scene
} from './scene.js';
import { buildStageEnvironment } from './stageEnvironment.js';
import { initPyroSystems } from './pyro.js';
import {
    initLasers, initMovingHeads, laserObjects, movingHeadObjects, syncManualOverrides
} from './lasers.js';
import { initUpLights } from './crowdAndLaserWriter.js';
import { createHaze } from './atmosphere.js';
import { togglePlay } from './transport.js';

let laserCountSlider; // set in setupBeamControls()
let laserCountVal; // set in setupBeamControls()
// Moving Head count slider
let mhCountSlider; // set in setupBeamControls()
let mhCountVal; // set in setupBeamControls()
let beamsSlider; // set in setupBeamControls()
let beamsVal; // set in setupBeamControls()
let spreadAngleSlider; // set in setupBeamControls()
let spreadAngleVal; // set in setupBeamControls()
let hazeSlider; // set in setupBeamControls()
let hazeVal; // set in setupBeamControls()
let screenBrightSlider; // set in setupBeamControls()
let screenBrightVal; // set in setupBeamControls()
let screenReactSlider; // set in setupBeamControls()
let screenReactVal; // set in setupBeamControls()
// Tabs Logic
let tabLive; // set in setupBeamControls()
let tabStudio; // set in setupBeamControls()
let panelLive; // set in setupBeamControls()
let panelStudio; // set in setupBeamControls()

export function switchMode(mode) {
  appState.currentMode = mode;
  document.body.dataset.mode = mode;
  const sidebar = document.getElementById('timeline-sidebar');
  const svg = document.getElementById('timeline-svg');
  const addBtn = document.getElementById('btn-add-kf');
  const delBtn = document.getElementById('btn-del-kf');

  if (mode === 'live') {
    tabLive.classList.add('active'); tabStudio.classList.remove('active');
    panelLive.classList.remove('hidden'); panelStudio.classList.add('hidden');
    if (appState.selectedLaser) appState.selectedLaser = null;
    
    if (sidebar) sidebar.classList.add('hidden');
    if (svg) svg.classList.add('hidden');
    if (addBtn) addBtn.classList.add('hidden');
    if (delBtn) delBtn.classList.add('hidden');

    // Reset rotations to base values if jumping to live
    if (!appState.isMappingMode) {
      laserObjects.forEach(l => { 
          l.rot.x = 0; l.rot.y = 0; l.rot.z = 0;
      });
    }
  } else {
    // Studio mode
    tabLive.classList.remove('active'); tabStudio.classList.add('active');
    panelLive.classList.add('hidden'); panelStudio.classList.remove('hidden');
    
    if (sidebar) sidebar.classList.remove('hidden');
    if (svg) svg.classList.remove('hidden');
    if (addBtn) addBtn.classList.remove('hidden');
    if (delBtn) delBtn.classList.remove('hidden');
    
    // Auto-pause if playing to allow editing
    if (appState.playing) togglePlay(); 
  }
}

export function updateSelectionUI() {
  if (appState.selectedLasers.length === 1) {
      appState.selectedLaser = appState.selectedLasers[0];
      document.getElementById('lbl-selected-laser').textContent = `Laser #${appState.selectedLaser.id !== undefined ? appState.selectedLaser.id : 'MH'}`;
  } else {
      appState.selectedLaser = null;
      if (appState.selectedLasers.length > 1) {
          document.getElementById('lbl-selected-laser').textContent = `${appState.selectedLasers.length} Lasers selected`;
      } else {
          document.getElementById('lbl-selected-laser').textContent = 'Keine';
      }
  }
  if (typeof updateInspectorUI === 'function') updateInspectorUI();
}

export function selectAllLasers() {
    appState.selectedLasers.forEach(l => {
        if (boxHelpers.has(l)) {
            scene.remove(boxHelpers.get(l));
            boxHelpers.delete(l);
        }
    });
    appState.selectedLasers = [...laserObjects];
    appState.selectedLasers.forEach(l => {
        const helper = new THREE.BoxHelper(l.proxy, 0x00ffcc);
        scene.add(helper);
        boxHelpers.set(l, helper);
    });
    updateSelectionUI();
}

export function deselectAllLasers() {
    appState.selectedLasers.forEach(l => {
        if (boxHelpers.has(l)) {
            scene.remove(boxHelpers.get(l));
            boxHelpers.delete(l);
        }
    });
    appState.selectedLasers.length = 0; // Clear array while keeping reference
    updateSelectionUI();
}

export function selectOddLasers() {
    deselectAllLasers();
    laserObjects.forEach((l, i) => {
        if (i % 2 !== 0) {
            appState.selectedLasers.push(l);
            const helper = new THREE.BoxHelper(l.proxy, 0x00ffcc);
            scene.add(helper);
            boxHelpers.set(l, helper);
        }
    });
    updateSelectionUI();
}

export function selectEvenLasers() {
    deselectAllLasers();
    laserObjects.forEach((l, i) => {
        if (i % 2 === 0) {
            appState.selectedLasers.push(l);
            const helper = new THREE.BoxHelper(l.proxy, 0x00ffcc);
            scene.add(helper);
            boxHelpers.set(l, helper);
        }
    });
    updateSelectionUI();
}

// Bind Inspector Events
// Editing any value implies a manual override, so tick the checkbox for the user
// instead of silently ignoring the change while it is off.
function applyInspectorEdit(mutator) {
    const overrideBox = document.getElementById('insp-override');
    appState.selectedLasers.forEach(l => {
        if (l.isManualOverride === undefined) return;
        mutator(l);
        l.isManualOverride = true;
    });
    if (overrideBox) overrideBox.checked = true;
    syncManualOverrides();
}

// Quick intensity buttons and selection helpers. These were only wired up in
// an old UI module that was never imported, so the buttons did nothing.
function setInspectorIntensity(val) {
    const inp = document.getElementById('insp-intensity');
    inp.value = val;
    inp.dispatchEvent(new Event('input'));
}

// Add / Remove Lasers
// Lasers are rendered as InstancedMeshes sized by initLasers(), so a single laser
// cannot be appended or spliced out on its own: the old handlers called a
// non-existent createLaserGroup() (ReferenceError) and removed a `.pivot` that
// laser objects never had, leaving the fixture on stage. Rebuild with the new
// count instead and keep the count slider in sync.
function setLaserCountFromStudio(newCount) {
    const min = laserCountSlider ? +laserCountSlider.min : 1;
    const max = laserCountSlider ? +laserCountSlider.max : 200;
    const count = Math.max(min, Math.min(max, newCount));
    deselectAllLasers();
    initLasers(count);
    if (laserCountSlider) laserCountSlider.value = CFG.laserCount;
    if (laserCountVal) laserCountVal.textContent = CFG.laserCount;
}

export function setupBeamControls() {
    // ── New formation / beam controls ──────────────────────────────
    document.getElementById('param-stage-size').addEventListener('change', e => {
        CFG.stageSize = e.target.value;
        appState.camBounds = null; appState.tvShots = [];
        
        const newLaserCount = CFG.stageSize === 'large' ? 180 : 40;
        const newMhCount    = CFG.stageSize === 'large' ? 120 : 20;
        
        if(laserCountSlider) {
            laserCountSlider.value = newLaserCount;
            laserCountVal.textContent = newLaserCount;
        }
        if(mhCountSlider) {
            mhCountSlider.value = newMhCount;
            mhCountVal.textContent = newMhCount;
        }

        buildStageEnvironment();
        initLasers(newLaserCount);
        initMovingHeads(newMhCount);
        initPyroSystems();
        initUpLights();
    });
    document.getElementById('param-formation').addEventListener('change', e => {
        CFG.formation = e.target.value; initLasers();
    });
    laserCountSlider = document.getElementById('param-laser-count');
    laserCountVal = document.getElementById('val-laser-count');
    laserCountSlider.addEventListener('input', e => {
        laserCountVal.textContent = e.target.value;
        initLasers(+e.target.value);
    });
    mhCountSlider = document.getElementById('param-mh-count');
    mhCountVal = document.getElementById('val-mh-count');
    if (mhCountSlider) {
        mhCountSlider.addEventListener('input', e => {
            mhCountVal.textContent = e.target.value;
            initMovingHeads(+e.target.value);
        });
    }
    beamsSlider = document.getElementById('param-beams');
    beamsVal = document.getElementById('val-beams');
    beamsSlider.addEventListener('input', e => {
      CFG.beamsPerLaser = +e.target.value;
      beamsVal.textContent = e.target.value;
      initLasers();
    });
    spreadAngleSlider = document.getElementById('param-beam-spread');
    spreadAngleVal = document.getElementById('val-spread-angle');
    spreadAngleSlider.addEventListener('input', e => {
      CFG.beamSpread = +e.target.value * Math.PI / 180;
      spreadAngleVal.textContent = e.target.value + '°';
      initLasers();
    });
    hazeSlider = document.getElementById('param-haze');
    hazeVal = document.getElementById('val-haze');
    hazeSlider.addEventListener('input', e => {
      CFG.hazeDensity = +e.target.value / 100;
      hazeVal.textContent = e.target.value + '%';
      createHaze();
    });
    screenBrightSlider = document.getElementById('param-screen-bright');
    screenBrightVal = document.getElementById('val-screen-bright');
    screenBrightSlider.addEventListener('input', e => {
      CFG.screenBrightness = +e.target.value / 100;
      screenBrightVal.textContent = e.target.value + '%';
    });
    screenReactSlider = document.getElementById('param-screen-react');
    screenReactVal = document.getElementById('val-screen-react');
    screenReactSlider.addEventListener('input', e => {
      CFG.screenReactivity = +e.target.value / 100;
      screenReactVal.textContent = e.target.value + '%';
    });
    tabLive = document.getElementById('tab-live');
    tabStudio = document.getElementById('tab-studio');
    panelLive = document.getElementById('panel-live');
    panelStudio = document.getElementById('panel-studio');
    tabLive.addEventListener('click', () => switchMode('live'));
    tabStudio.addEventListener('click', () => switchMode('studio'));
    // Studio Mode Raycasting & Controls
    renderer.domElement.addEventListener('click', (event) => {
      if (appState.currentMode !== 'studio') return;

      mouse.x = (event.clientX / window.innerWidth) * 2 - 1;
      mouse.y = -(event.clientY / window.innerHeight) * 2 + 1;

      raycaster.setFromCamera(mouse, camera);

      if (isTargetingMode) {
          // Raycast against the floor (y=0 plane) or other objects to find a target point
          // For simplicity, we create a mathematical plane at y=0
          const plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
          const targetPoint = new THREE.Vector3();
          raycaster.ray.intersectPlane(plane, targetPoint);
          if (targetPoint && appState.selectedLasers.length > 0) {
              aimAtTarget(appState.selectedLasers, targetPoint);
              syncManualOverrides();
              if (typeof updateInspectorUI === 'function') updateInspectorUI();
          }
          return; // Do not select/deselect when in targeting mode
      }

      const intersects = raycaster.intersectObjects(scene.children, true);
      
      let clickedLaser = null;
      for (let i = 0; i < intersects.length; i++) {
        const ob = intersects[i].object;
        if (ob.userData.isProjectorHitbox) {
          if (ob.userData.isMovingHead) {
              clickedLaser = movingHeadObjects.find(mh => mh.proxy === ob.parent);
          } else {
              clickedLaser = laserObjects.find(l => l.proxy === ob.parent);
          }
          if (clickedLaser) break;
        }
      }

      const isShiftDown = event.shiftKey;

      if (clickedLaser) {
          if (isShiftDown) {
              const index = appState.selectedLasers.indexOf(clickedLaser);
              if (index > -1) {
                  appState.selectedLasers.splice(index, 1);
                  if (boxHelpers.has(clickedLaser)) {
                      scene.remove(boxHelpers.get(clickedLaser));
                      boxHelpers.delete(clickedLaser);
                  }
              } else {
                  appState.selectedLasers.push(clickedLaser);
                  const helper = new THREE.BoxHelper(clickedLaser.proxy, 0x00ffcc);
                  scene.add(helper);
                  boxHelpers.set(clickedLaser, helper);
              }
          } else {
              // Clear existing
              appState.selectedLasers.forEach(l => {
                  if (boxHelpers.has(l)) {
                      scene.remove(boxHelpers.get(l));
                      boxHelpers.delete(l);
                  }
              });
              appState.selectedLasers = [clickedLaser];
              const helper = new THREE.BoxHelper(clickedLaser.proxy, 0x00ffcc);
              scene.add(helper);
              boxHelpers.set(clickedLaser, helper);
          }
      } else if (!isShiftDown) {
          // Clicked on nothing without shift, clear selection
          appState.selectedLasers.forEach(l => {
              if (boxHelpers.has(l)) {
                  scene.remove(boxHelpers.get(l));
                  boxHelpers.delete(l);
              }
          });
          appState.selectedLasers = [];
      }

      updateSelectionUI();
    });
    // Inspector UI Logic
    window.updateInspectorUI = function() {
        const inspectorPanel = document.getElementById('inspector-panel');
        if (appState.selectedLasers.length === 0) {
            inspectorPanel.style.display = 'none';
            return;
        }
        
        const hasLaser = appState.selectedLasers.some(l => l.isManualOverride !== undefined);
        if (!hasLaser) {
            inspectorPanel.style.display = 'none';
            return;
        }
        
        inspectorPanel.style.display = 'block';
        
        const primaryLaser = appState.selectedLasers.find(l => l.isManualOverride !== undefined);
        if (!primaryLaser) return;

        document.getElementById('insp-override').checked = primaryLaser.isManualOverride;
        document.getElementById('insp-pan').value = primaryLaser.manualPan || 0;
        document.getElementById('val-insp-pan').textContent = `${primaryLaser.manualPan || 0}°`;
        document.getElementById('insp-tilt').value = primaryLaser.manualTilt || 0;
        document.getElementById('val-insp-tilt').textContent = `${primaryLaser.manualTilt || 0}°`;
        document.getElementById('insp-color').value = '#' + primaryLaser.manualColor.getHexString();
        document.getElementById('insp-intensity').value = primaryLaser.manualIntensity || 1.0;
        document.getElementById('val-insp-intensity').textContent = (primaryLaser.manualIntensity || 1.0).toFixed(1);
        document.getElementById('insp-spread').value = primaryLaser.manualSpread || 1.0;
        document.getElementById('val-insp-spread').textContent = (primaryLaser.manualSpread || 1.0).toFixed(1);
        document.getElementById('insp-pattern').value = primaryLaser.manualPattern || 'auto';
    };
    document.getElementById('insp-override').addEventListener('change', (e) => {
        const val = e.target.checked;
        appState.selectedLasers.forEach(l => { if (l.isManualOverride !== undefined) l.isManualOverride = val; });
        syncManualOverrides();
    });
    document.getElementById('insp-pan').addEventListener('input', (e) => {
        const val = parseFloat(e.target.value);
        document.getElementById('val-insp-pan').textContent = `${val}°`;
        applyInspectorEdit(l => { l.manualPan = val; });
    });
    document.getElementById('insp-tilt').addEventListener('input', (e) => {
        const val = parseFloat(e.target.value);
        document.getElementById('val-insp-tilt').textContent = `${val}°`;
        applyInspectorEdit(l => { l.manualTilt = val; });
    });
    document.getElementById('insp-color').addEventListener('input', (e) => {
        const hex = e.target.value;
        applyInspectorEdit(l => { l.manualColor.set(hex); });
    });
    document.getElementById('insp-intensity').addEventListener('input', (e) => {
        const val = parseFloat(e.target.value);
        document.getElementById('val-insp-intensity').textContent = val.toFixed(1);
        applyInspectorEdit(l => { l.manualIntensity = val; });
    });
    document.getElementById('insp-spread').addEventListener('input', (e) => {
        const val = parseFloat(e.target.value);
        document.getElementById('val-insp-spread').textContent = val.toFixed(1);
        applyInspectorEdit(l => { l.manualSpread = val; });
    });
    document.getElementById('insp-pattern').addEventListener('change', (e) => {
        const val = e.target.value;
        applyInspectorEdit(l => { l.manualPattern = val; });
    });
    document.getElementById('btn-insp-int-0')?.addEventListener('click', () => setInspectorIntensity(0));
    document.getElementById('btn-insp-int-100')?.addEventListener('click', () => setInspectorIntensity(1));
    document.getElementById('btn-insp-int-strobe')?.addEventListener('click', () => {
        const pattern = document.getElementById('insp-pattern');
        pattern.value = 'strobe';
        pattern.dispatchEvent(new Event('change'));
        setInspectorIntensity(1.5);
    });
    document.getElementById('btn-select-all')?.addEventListener('click', selectAllLasers);
    document.getElementById('btn-deselect-all')?.addEventListener('click', deselectAllLasers);
    document.getElementById('btn-select-odd')?.addEventListener('click', selectOddLasers);
    document.getElementById('btn-select-even')?.addEventListener('click', selectEvenLasers);
    document.getElementById('param-targeting-mode')?.addEventListener('change', (e) => {
        setTargetingMode(e.target.checked);
    });
    // Scene Export / Import
    document.getElementById('btn-save-scene').addEventListener('click', () => {
        const data = laserObjects.filter(l => l.isManualOverride).map(l => ({
            id: l.id,
            manualPan: l.manualPan,
            manualTilt: l.manualTilt,
            manualIntensity: l.manualIntensity,
            manualSpread: l.manualSpread,
            manualColor: '#' + l.manualColor.getHexString(),
            manualPattern: l.manualPattern
        }));
        const blob = new Blob([JSON.stringify({ lasers: data }, null, 2)], {type: 'application/json'});
        const a = document.createElement('a');
        a.href = URL.createObjectURL(blob);
        a.download = 'laser_scene.json';
        a.click();
    });
    document.getElementById('btn-load-scene').addEventListener('change', (e) => {
        const file = e.target.files[0];
        if (!file) return;
        const reader = new FileReader();
        reader.onload = (e) => {
            try {
                const parsed = JSON.parse(e.target.result);
                if (parsed.lasers) {
                    laserObjects.forEach(l => l.isManualOverride = false);
                    parsed.lasers.forEach(data => {
                        const l = laserObjects.find(lo => lo.id === data.id);
                        if (l) {
                            l.isManualOverride = true;
                            l.manualPan = data.manualPan || 0;
                            l.manualTilt = data.manualTilt || 0;
                            l.manualIntensity = data.manualIntensity !== undefined ? data.manualIntensity : 1.0;
                            l.manualSpread = data.manualSpread || 1.0;
                            if (data.manualColor) l.manualColor.set(data.manualColor);
                            l.manualPattern = data.manualPattern || 'auto';
                        }
                    });
                    syncManualOverrides();
                    if (typeof updateInspectorUI === 'function') updateInspectorUI();
                }
            } catch (err) {
                console.error('Failed to load scene', err);
                alert('Szenen-Datei konnte nicht geladen werden.');
            }
        };
        reader.readAsText(file);
    });
    document.getElementById('btn-add-laser').addEventListener('click', () => {
        setLaserCountFromStudio(laserObjects.length + 1);
    });
    document.getElementById('btn-remove-laser').addEventListener('click', () => {
        if (appState.selectedLasers.length === 0) return;
        const removingHeads = appState.selectedLasers.filter(l => movingHeadObjects.includes(l)).length;
        const removingLasers = appState.selectedLasers.filter(l => laserObjects.includes(l)).length;
        if (removingLasers > 0) {
            setLaserCountFromStudio(laserObjects.length - removingLasers);
        } else {
            deselectAllLasers();
        }
        if (removingHeads > 0) {
            const newMh = Math.max(mhCountSlider ? +mhCountSlider.min : 1, movingHeadObjects.length - removingHeads);
            initMovingHeads(newMh);
            if (mhCountSlider) mhCountSlider.value = newMh;
            if (mhCountVal) mhCountVal.textContent = newMh;
        }
    });
}
