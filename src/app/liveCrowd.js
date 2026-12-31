// The crowd in the scene, once per frame: who jumps, ducks, claps, holds up a
// phone or runs into the moshpit. The moves themselves are pure functions in
// src/CrowdMotion.js, src/CrowdGestures.js and src/Moshpit.js.

import { CFG } from '../config.js';
import { crowdPose, dropDistance } from '../CrowdMotion.js';
import { armPose } from '../CrowdGestures.js';
import { crowdArea, isHardSong, pitOffset, pitState, pitWanted, planPit } from '../Moshpit.js';
import { personRank, phoneShare } from '../ShowExtras.js';
import { appState } from './state.js';
import { crowdObjects } from './lasers.js';
import { getDropTimes } from './timeline.js';
import { liveInputActive } from './transport.js';

const _pose = {}, _music = {}, _pit = {}, _arms = [0, 0, 0, 0];
let _manualDropBeat = null, _lastPart = null;
let _first = null, _area = null, _pitPlace = null; // of the crowd that stands there now
let _name = null, _hard = false;

const songName = () => {
    const item = appState.playlist[appState.playlistIndex];
    return (item && item.name) || (appState.songMap && appState.songMap.fileName) || '';
};

/** Where the crowd stands and where its moshpit is (null: none in this song): for the cameras. */
export function crowdPlaces() {
    if (!appState.liveCrowdEnabled || !crowdObjects.length) return { area: null, pit: null };
    if (crowdObjects[0] !== _first) {
        _first = crowdObjects[0];
        _area = crowdArea(crowdObjects, CFG.stagePreset === 'arena');
        _pitPlace = planPit(_area);
    }
    const name = songName();
    if (name !== _name) { _name = name; _hard = isHardSong(name); }
    return { area: _area, pit: pitWanted(CFG.crowdPit, name) ? _pitPlace : null };
}

export function updateLiveCrowd({ syncT }) {
    if (!appState.liveCrowdEnabled || crowdObjects.length === 0) return;
    const { pit } = crowdPlaces();
    const cue = appState.lightCue, m = _music, dt = appState.frameDelta || 1 / 60;
    m.part = cue.part; m.beat = cue.beat; m.energy = cue.energy; m.buildUp = cue.buildUp; m.time = appState.t;
    m.hard = _hard || !!pit;
    m.sinceDrop = m.beatsToDrop = Infinity;
    if (appState.playing && !liveInputActive && appState.songMap) {
        Object.assign(m, dropDistance(syncT, getDropTimes(), appState.songMap.bpm));
    }
    // live input and drops fired by hand are not in the song map: count from the change
    if (cue.part === 'drop' && _lastPart !== 'drop') _manualDropBeat = cue.beat;
    _lastPart = cue.part;
    if (cue.part === 'drop' && _manualDropBeat !== null && cue.beat >= _manualDropBeat) {
        m.sinceDrop = Math.min(m.sinceDrop, cue.beat - _manualDropBeat);
    }
    const kLean = 1 - Math.exp(-dt * 8), kWalk = 1 - Math.exp(-dt * 5);
    const phones = CFG.phoneLights === false ? 0 : phoneShare(cue.part);
    const state = pitState(m);

    for (let i = 0; i < crowdObjects.length; i++) {
        const c = crowdObjects[i];
        if (c.rank === undefined) { c.rank = personRank(i); c.i = i; }
        const pos = c.mesh.position, r = c.mesh.rotation;
        // to the moshpit and back
        pitOffset({ x: c.home.x, z: c.home.z, phase: c.phase, i }, pit, state, m.beat || 0, _pit);
        pos.x += (c.home.x + _pit.dx - pos.x) * kWalk;
        pos.z += (c.home.z + _pit.dz - pos.z) * kWalk;
        c.pit += (_pit.pit - c.pit) * kWalk;

        c.phone = c.rank < phones && c.pit < 0.1;
        const pose = crowdPose({ rank: c.rank, phase: c.phase, x: c.home.x, jumpHeight: c.jumpHeight }, m, _pose);
        // jumps are followed exactly, only the way down before a drop is eased
        const want = c.baseY + pose.y;
        pos.y = pose.y < 0 ? pos.y + (want - pos.y) * kLean : want;
        r.z += (pose.lean + c.pit * Math.sin((m.beat || 0) * 2.1 + c.phase) * 0.16 - r.z) * kLean;

        armPose(c, m, pose.armsUp && c.armsUpPossible, _arms);
        const k = 1 - Math.exp(-dt * c.speed);
        for (let j = 0; j < 4; j++) c.arms[j] += (_arms[j] - c.arms[j]) * k;
    }
}
