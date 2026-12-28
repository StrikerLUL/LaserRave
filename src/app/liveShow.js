// Which cues play right now: the song's own ones or its live show (src/LiveShow.js).

import { CFG } from '../config.js';
import { liveShow } from '../LiveShow.js';
import { songLyricEvents, withLyricCues } from '../LyricTriggers.js';
import { liveParts } from '../LaserChoreo.js';
import { liveInputActive } from './transport.js';

const _opts = { theme: 'dynamic', genre: 'auto', variety: 0.5 };

/** Cues to play for a song map (stable array until something changes). */
export function activeCues(map) {
    if (!map) return null;
    let show = null;
    if (CFG.laserLiveShow !== false && CFG.laserRealistic !== false && !liveInputActive) {
        _opts.theme = CFG.theme; _opts.genre = CFG.liveGenre || 'auto'; _opts.variety = CFG.laserVariety;
        show = liveShow(map, _opts);
    }
    if (liveParts.get(map) !== (show ? show.parts : undefined)) {
        if (show) liveParts.set(map, show.parts); else liveParts.delete(map);
    }
    const cues = show ? show.cues : map.cues;
    return liveInputActive ? cues : withLyricCues(cues, songLyricEvents(map, CFG));
}
