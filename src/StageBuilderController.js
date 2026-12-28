// ── Stage builder controller ─────────────────────────────────────────────────
// The top-down editor for custom stages (palette, placing, dragging, height,
// rotation, templates, undo/redo). Moved out of main.js; main.js creates it
// with createStageBuilderController() and gets the camera, mode and the
// fixtures through the returned object. Pure layout maths: src/StageBuilder.js.

import * as THREE from 'three';
import {
    snapToGrid, normalizeYaw, saveLayoutToStorage, loadLayoutFromStorage,
    compileCustomStageLayout, getTemplateLayout,
} from './StageBuilder.js';
import { UndoStack } from './UndoStack.js';
import { createPyroSafetyView } from './PyroSafetyView.js';
import { SAFETY } from './PyroSafety.js';

const TYPE_LABEL = { truss: 'Truss', screen: 'Leinwand', laser: 'Laser', movinghead: 'Moving Head', co2: 'CO₂-Düse', flame: 'Flamme', uplight: 'Bodenlicht' };

/**
 * @param {object} o
 * @param {THREE.Scene} o.scene
 * @param {(compiled:object)=>void} o.onLaunch   rebuild the show with the compiled layout
 * @param {()=>void} [o.onHistoryChange]         undo/redo availability changed
 */
export function createStageBuilderController({ scene, onLaunch, onHistoryChange = () => {} }) {
    let isStageBuilderMode = false;
    const builderFrustumSize = 70;
    const builderAspect = (typeof window !== 'undefined' ? window.innerWidth / window.innerHeight : 16 / 9);
    const builderCamera = new THREE.OrthographicCamera(
        -builderFrustumSize * builderAspect / 2,
        builderFrustumSize * builderAspect / 2,
        builderFrustumSize / 2,
        -builderFrustumSize / 2,
        0.1,
        500
    );
    builderCamera.position.set(0, 50, 0);
    builderCamera.up.set(0, 0, -1);
    builderCamera.lookAt(0, 0, 0);

    const builderGrid = new THREE.GridHelper(100, 200, 0x00ffcc, 0x1a333a);
    builderGrid.position.y = 0.01;
    builderGrid.visible = false;
    scene.add(builderGrid);

    const builderGroup = new THREE.Group();
    builderGroup.visible = false;
    scene.add(builderGroup);

    // the rings have their own group: builderGroup is searched for clicked devices
    const safetyGroup = new THREE.Group();
    safetyGroup.visible = false;
    scene.add(safetyGroup);
    const safety = createPyroSafetyView(safetyGroup, document.getElementById('stage-builder-palette'), id => {
        selectBuilderFixture(builderFixtures.find(f => f.id === id) || null);
    });
    function updateSafety() {
        // a flame that is still on the mouse shows its ring before it is placed
        const ghost = builderGhostMesh && SAFETY[builderActiveType]
            ? [{ id: 'ghost', type: builderActiveType, position: builderGhostMesh.position, rotation: { y: builderGhostRotY } }] : [];
        safety.update(builderFixtures.concat(ghost));
    }

    let builderActiveType = 'select';
    let builderGhostMesh = null;
    let builderGhostHeight = 0.0;
    let builderGhostRotY = 0;
    let builderFixtures = [];
    let builderSelectedFixture = null;
    let builderSelectionBox = null;
    const builderRaycaster = new THREE.Raycaster();
    const builderMouse = new THREE.Vector2();
    const builderGroundPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
    const builderPlaneIntersect = new THREE.Vector3();
    let isBuilderDragging = false;
    const builderHistory = new UndoStack({ limit: 100 });
    function builderCommit() { if (!isStageBuilderMode) return; builderHistory.commit(builderFixtures); onHistoryChange(); }
    function builderUndoRedo(which) {
        const st = which === 'redo' ? builderHistory.redo() : builderHistory.undo();
        if (st === undefined) return false;
        builderFixtures = st;
        selectBuilderFixture(null);
        syncBuilderVisuals();
        return true;
    }

    function createFixtureMesh(fixture, isGhost = false) {
        const group = new THREE.Group();
        const type = fixture.type;
        const opacity = isGhost ? 0.5 : 0.95;
        const transparent = true;

        if (type === 'truss') {
            const mat = new THREE.MeshStandardMaterial({ color: 0x888899, metalness: 0.5, roughness: 0.5, opacity, transparent });
            const mesh = new THREE.Mesh(new THREE.BoxGeometry(4, 0.4, 0.4), mat);
            group.add(mesh);
        } else if (type === 'screen') {
            const mat = new THREE.MeshBasicMaterial({ color: 0x00ffff, wireframe: isGhost, opacity, transparent });
            const mesh = new THREE.Mesh(new THREE.BoxGeometry(6, 3.5, 0.2), mat);
            group.add(mesh);
        } else if (type === 'laser') {
            const mat = new THREE.MeshStandardMaterial({ color: 0x00ff88, emissive: 0x00ff88, emissiveIntensity: isGhost ? 0.2 : 0.6, opacity, transparent });
            const mesh = new THREE.Mesh(new THREE.BoxGeometry(0.8, 0.6, 0.8), mat);
            group.add(mesh);
        } else if (type === 'movinghead') {
            const mat = new THREE.MeshStandardMaterial({ color: 0xffff00, emissive: 0x888800, emissiveIntensity: isGhost ? 0.2 : 0.5, opacity, transparent });
            const mesh = new THREE.Mesh(new THREE.CylinderGeometry(0.5, 0.5, 0.8, 16), mat);
            group.add(mesh);
        } else if (type === 'co2') {
            const mat = new THREE.MeshStandardMaterial({ color: 0xcfe8ff, emissive: 0x446688, emissiveIntensity: isGhost ? 0.2 : 0.5, opacity, transparent });
            const mesh = new THREE.Mesh(new THREE.CylinderGeometry(0.3, 0.4, 0.6, 12), mat);
            group.add(mesh);
        } else if (type === 'flame') {
            const mat = new THREE.MeshStandardMaterial({ color: 0x33333a, metalness: 0.4, roughness: 0.6, opacity, transparent });
            const mesh = new THREE.Mesh(new THREE.BoxGeometry(0.7, 0.5, 0.7), mat);
            const tip = new THREE.Mesh(new THREE.ConeGeometry(0.22, 0.7, 10), new THREE.MeshBasicMaterial({ color: 0xff7a1a, opacity, transparent }));
            tip.position.y = 0.6;
            group.add(mesh, tip);
        } else if (type === 'uplight') {
            const mat = new THREE.MeshStandardMaterial({ color: 0xff00ff, emissive: 0x880088, emissiveIntensity: isGhost ? 0.2 : 0.5, opacity, transparent });
            const mesh = new THREE.Mesh(new THREE.CylinderGeometry(0.4, 0.5, 0.3, 12), mat);
            group.add(mesh);
        }

        group.position.set(fixture.position.x, fixture.position.y, fixture.position.z);
        group.rotation.set(fixture.rotation?.x || 0, fixture.rotation?.y || 0, fixture.rotation?.z || 0);
        group.userData.fixture = fixture;
        return group;
    }

    function updateBuilderGhost() {
        if (builderGhostMesh) {
            scene.remove(builderGhostMesh);
            builderGhostMesh = null;
        }
        if (isStageBuilderMode && builderActiveType !== 'select') {
            const dummyFixture = {
                type: builderActiveType,
                position: { x: 0, y: builderGhostHeight, z: 0 },
                rotation: { x: 0, y: builderGhostRotY, z: 0 }
            };
            builderGhostMesh = createFixtureMesh(dummyFixture, true);
            scene.add(builderGhostMesh);
        }
        updateSafety();
    }

    function syncBuilderVisuals() {
        while (builderGroup.children.length > 0) {
            builderGroup.remove(builderGroup.children[0]);
        }
        if (builderSelectionBox) {
            scene.remove(builderSelectionBox);
            builderSelectionBox = null;
        }

        builderFixtures.forEach(fix => {
            const mesh = createFixtureMesh(fix, false);
            builderGroup.add(mesh);
        });
        builderCommit();
        updateSafety();

        if (builderSelectedFixture) {
            const selectedMesh = builderGroup.children.find(c => c.userData.fixture?.id === builderSelectedFixture.id);
            if (selectedMesh) {
                builderSelectionBox = new THREE.BoxHelper(selectedMesh, 0x00ffcc);
                scene.add(builderSelectionBox);
                updateBuilderInspectorUI();
            }
        }
    }

    function updateBuilderInspectorUI() {
        const inspectorEl = document.getElementById('builder-inspector');
        const inspectIdEl = document.getElementById('builder-inspect-id');
        const heightEl = document.getElementById('builder-height');
        const heightValEl = document.getElementById('builder-height-val');

        if (!inspectorEl) return;

        if (builderSelectedFixture) {
            inspectorEl.style.display = 'block';
            if (inspectIdEl) inspectIdEl.textContent = TYPE_LABEL[builderSelectedFixture.type] || builderSelectedFixture.type;
            if (heightEl) heightEl.value = builderSelectedFixture.position.y;
            if (heightValEl) heightValEl.textContent = `${builderSelectedFixture.position.y.toFixed(1)}m`;
        } else {
            inspectorEl.style.display = 'none';
        }
    }

    function selectBuilderFixture(fixture) {
        builderSelectedFixture = fixture;
        if (builderSelectionBox) {
            scene.remove(builderSelectionBox);
            builderSelectionBox = null;
        }
        if (fixture) {
            const selectedMesh = builderGroup.children.find(c => c.userData.fixture?.id === fixture.id);
            if (selectedMesh) {
                builderSelectionBox = new THREE.BoxHelper(selectedMesh, 0x00ffcc);
                scene.add(builderSelectionBox);
            }
        }
        updateBuilderInspectorUI();
    }

    function setStageBuilderMode(active) {
        isStageBuilderMode = active;
        const palette = document.getElementById('stage-builder-palette');

        if (active) {
            builderGrid.visible = true;
            builderGroup.visible = safetyGroup.visible = true;
            if (palette) palette.classList.remove('hidden');

            const loaded = loadLayoutFromStorage();
            builderFixtures = loaded && Array.isArray(loaded.fixtures) ? loaded.fixtures : [];
            builderHistory.reset(builderFixtures);
            syncBuilderVisuals();
            updateBuilderGhost();
        } else {
            builderGrid.visible = false;
            builderGroup.visible = safetyGroup.visible = false;
            if (builderGhostMesh) {
                scene.remove(builderGhostMesh);
                builderGhostMesh = null;
            }
            if (builderSelectionBox) {
                scene.remove(builderSelectionBox);
                builderSelectionBox = null;
            }
            if (palette) palette.classList.add('hidden');
        }
    }

    // Stage Builder Pointer & Keyboard Interactions
    window.addEventListener('pointermove', e => {
        if (!isStageBuilderMode) return;
        builderMouse.x = (e.clientX / window.innerWidth) * 2 - 1;
        builderMouse.y = -(e.clientY / window.innerHeight) * 2 + 1;

        builderRaycaster.setFromCamera(builderMouse, builderCamera);
        if (builderRaycaster.ray.intersectPlane(builderGroundPlane, builderPlaneIntersect)) {
            const snappedX = snapToGrid(builderPlaneIntersect.x, 0.5);
            const snappedZ = snapToGrid(builderPlaneIntersect.z, 0.5);

            if (builderGhostMesh) {
                builderGhostMesh.position.set(snappedX, builderGhostHeight, snappedZ);
                builderGhostMesh.rotation.y = builderGhostRotY;
            }

            if (isBuilderDragging && builderSelectedFixture) {
                builderSelectedFixture.position.x = snappedX;
                builderSelectedFixture.position.z = snappedZ;
                const mesh = builderGroup.children.find(c => c.userData.fixture?.id === builderSelectedFixture.id);
                if (mesh) {
                    mesh.position.set(snappedX, builderSelectedFixture.position.y, snappedZ);
                    if (builderSelectionBox) builderSelectionBox.update();
                }
            }
            updateSafety();
        }
    });

    window.addEventListener('pointerdown', e => {
        if (!isStageBuilderMode) return;
        if (e.target.closest('#stage-builder-palette') || e.target.closest('#ui-container')) return;

        builderMouse.x = (e.clientX / window.innerWidth) * 2 - 1;
        builderMouse.y = -(e.clientY / window.innerHeight) * 2 + 1;
        builderRaycaster.setFromCamera(builderMouse, builderCamera);

        if (builderActiveType === 'select') {
            const intersects = builderRaycaster.intersectObjects(builderGroup.children, true);
            if (intersects.length > 0) {
                let root = intersects[0].object;
                while (root.parent && root.parent !== builderGroup) root = root.parent;
                if (root.userData.fixture) {
                    selectBuilderFixture(root.userData.fixture);
                    isBuilderDragging = true;
                }
            } else {
                selectBuilderFixture(null);
            }
        } else {
            if (builderRaycaster.ray.intersectPlane(builderGroundPlane, builderPlaneIntersect)) {
                const snappedX = snapToGrid(builderPlaneIntersect.x, 0.5);
                const snappedZ = snapToGrid(builderPlaneIntersect.z, 0.5);
                const newFixture = {
                    id: `fix-${builderActiveType}-${Date.now().toString(36)}-${Math.floor(Math.random()*1000)}`,
                    type: builderActiveType,
                    position: { x: snappedX, y: builderGhostHeight, z: snappedZ },
                    rotation: { x: 0, y: builderGhostRotY, z: 0 },
                    scale: { x: 1, y: 1, z: 1 },
                    properties: {}
                };
                builderFixtures.push(newFixture);
                syncBuilderVisuals();
                selectBuilderFixture(newFixture);
            }
        }
    });

    window.addEventListener('pointerup', () => {
        if (isBuilderDragging) builderCommit();
        isBuilderDragging = false;
    });

    window.addEventListener('keydown', e => {
        if (!isStageBuilderMode) return;
        if (e.key === 'Delete' || e.key === 'Backspace') {
            if (builderSelectedFixture && !['INPUT', 'TEXTAREA'].includes(document.activeElement?.tagName)) {
                builderFixtures = builderFixtures.filter(f => f.id !== builderSelectedFixture.id);
                selectBuilderFixture(null);
                syncBuilderVisuals();
            }
        }
    });

    // Stage Builder UI Bindings
    const btnStageBuilder = document.getElementById('btn-stage-builder');
    if (btnStageBuilder) {
        btnStageBuilder.addEventListener('click', () => {
            setStageBuilderMode(!isStageBuilderMode);
        });
    }

    const btnBuilderClose = document.getElementById('btn-builder-close');
    if (btnBuilderClose) {
        btnBuilderClose.addEventListener('click', () => {
            setStageBuilderMode(false);
        });
    }

    const btnBuilderSave = document.getElementById('btn-builder-save');
    if (btnBuilderSave) {
        btnBuilderSave.addEventListener('click', () => {
            saveLayoutToStorage({ version: '1.0.0', name: 'Custom Stage', fixtures: builderFixtures });
            alert('Eigener Aufbau gespeichert!');
        });
    }

    const btnBuilderLoad = document.getElementById('btn-builder-load');
    if (btnBuilderLoad) {
        btnBuilderLoad.addEventListener('click', () => {
            const loaded = loadLayoutFromStorage();
            builderFixtures = loaded.fixtures || [];
            syncBuilderVisuals();
        });
    }

    const btnBuilderClear = document.getElementById('btn-builder-clear');
    if (btnBuilderClear) {
        btnBuilderClear.addEventListener('click', () => {
            builderFixtures = [];
            selectBuilderFixture(null);
            syncBuilderVisuals();
        });
    }

    const btnTemplateFestival = document.getElementById('btn-template-festival');
    if (btnTemplateFestival) {
        btnTemplateFestival.addEventListener('click', () => {
            const t = getTemplateLayout('Large Festival');
            builderFixtures = t.fixtures;
            syncBuilderVisuals();
        });
    }

    const btnTemplateClub = document.getElementById('btn-template-club');
    if (btnTemplateClub) {
        btnTemplateClub.addEventListener('click', () => {
            const t = getTemplateLayout('Small Club');
            builderFixtures = t.fixtures;
            syncBuilderVisuals();
        });
    }

    const btnBuilderLaunch = document.getElementById('btn-builder-launch');
    if (btnBuilderLaunch) {
        btnBuilderLaunch.addEventListener('click', () => {
            saveLayoutToStorage({ version: '1.0.0', name: 'Custom Stage', fixtures: builderFixtures });
            const sel = document.getElementById('param-stage-preset');
            if (sel) sel.value = 'custom';
            setStageBuilderMode(false);
            onLaunch(compileCustomStageLayout({ fixtures: builderFixtures }));
        });
    }

    document.querySelectorAll('.palette-btn[data-type]').forEach(btn => {
        btn.addEventListener('click', () => {
            document.querySelectorAll('.palette-btn').forEach(b => b.classList.remove('active'));
            btn.classList.add('active');
            builderActiveType = btn.dataset.type;
            updateBuilderGhost();
        });
    });

    const builderHeightSlider = document.getElementById('builder-height');
    if (builderHeightSlider) {
        builderHeightSlider.addEventListener('input', e => {
            const val = snapToGrid(+e.target.value, 0.5);
            builderGhostHeight = val;
            if (builderSelectedFixture) {
                builderSelectedFixture.position.y = val;
                const mesh = builderGroup.children.find(c => c.userData.fixture?.id === builderSelectedFixture.id);
                if (mesh) mesh.position.y = val;
                if (builderSelectionBox) builderSelectionBox.update();
                const valEl = document.getElementById('builder-height-val');
                if (valEl) valEl.textContent = `${val.toFixed(1)}m`;
            }
            if (builderGhostMesh) builderGhostMesh.position.y = val;
            updateSafety();
        });
        builderHeightSlider.addEventListener('change', () => builderCommit());
    }

    ['15', '45', '90'].forEach(degStr => {
        const rotBtn = document.getElementById(`btn-builder-rot-${degStr}`);
        if (rotBtn) {
            rotBtn.addEventListener('click', () => {
                const rad = (+degStr * Math.PI) / 180;
                builderGhostRotY = normalizeYaw(builderGhostRotY + rad);
                if (builderSelectedFixture) {
                    const currentRot = builderSelectedFixture.rotation?.y || 0;
                    builderSelectedFixture.rotation = builderSelectedFixture.rotation || { x: 0, y: 0, z: 0 };
                    builderSelectedFixture.rotation.y = normalizeYaw(currentRot + rad);
                    const mesh = builderGroup.children.find(c => c.userData.fixture?.id === builderSelectedFixture.id);
                    if (mesh) mesh.rotation.y = builderSelectedFixture.rotation.y;
                    if (builderSelectionBox) builderSelectionBox.update();
                }
                if (builderGhostMesh) builderGhostMesh.rotation.y = builderGhostRotY;
                builderCommit();
                updateSafety();
            });
        }
    });

    const btnBuilderDeleteFixture = document.getElementById('btn-builder-delete-fixture');
    if (btnBuilderDeleteFixture) {
        btnBuilderDeleteFixture.addEventListener('click', () => {
            if (builderSelectedFixture) {
                builderFixtures = builderFixtures.filter(f => f.id !== builderSelectedFixture.id);
                selectBuilderFixture(null);
                syncBuilderVisuals();
            }
        });
    }

    return {
        camera: builderCamera,
        get active() { return isStageBuilderMode; },
        setMode: setStageBuilderMode,
        get fixtures() { return builderFixtures; },
        /** Replaces the edited fixtures (opens the builder if needed) and starts a new history. */
        setFixtures(list) {
            if (!isStageBuilderMode) setStageBuilderMode(true);
            builderFixtures = list;
            builderHistory.reset(builderFixtures);
            syncBuilderVisuals();
        },
        undoRedo: builderUndoRedo,
        history: builderHistory,
        resize(aspect) {
            builderCamera.left = -builderFrustumSize * aspect / 2;
            builderCamera.right = builderFrustumSize * aspect / 2;
            builderCamera.top = builderFrustumSize / 2;
            builderCamera.bottom = -builderFrustumSize / 2;
            builderCamera.updateProjectionMatrix();
        },
    };
}
