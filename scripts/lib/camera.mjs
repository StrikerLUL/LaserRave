// Prints a camera path as a list of shots (for song-to-show / camera-for-show).
import { shotStarts, sanitizeCameraPath } from '../../src/CameraPath.js';
import { fmtTime } from '../../src/ShowFile.js';

export function describeShots(path, duration) {
    const keys = sanitizeCameraPath(path);
    const starts = shotStarts(keys);
    const lines = starts.map((t, i) => {
        const k = keys.find(x => x.time === t);
        const len = (starts[i + 1] ?? duration) - t;
        return `  ${fmtTime(t).padStart(7)}  ${len.toFixed(1).padStart(5)} s  ${k.note || (k.view ? 'Ansicht' : 'eigener Punkt')}`;
    });
    return `Kamerafahrt (${starts.length} Einstellungen):\n${lines.join('\n')}`;
}
