// Decoded songs are big (about 100 MB for 5 minutes in stereo) and stayed in
// memory for the whole evening. Only the songs around the current one are
// needed; the others are decoded again from their file when they come up.

/** Playlist entries whose decoded audio can go: not current, next or previous, and with a file to read it again. */
export function songsToRelease(playlist, index) {
    const n = playlist.length;
    if (n < 4) return [];
    // nothing playing yet (index -1): only the first song is kept ready
    const keep = new Set(index >= 0 && index < n ? [index, (index + 1) % n, (index - 1 + n) % n] : [0]);
    return playlist.filter((item, i) => !keep.has(i) && item && item.audioBuffer && item.file && !item._preparing);
}

/** Frees them (the analysis, cues and show stay). Returns how many. */
export function releaseSongs(playlist, index) {
    const list = songsToRelease(playlist, index);
    for (const item of list) {
        item.duration = item.audioBuffer.duration;
        item.audioBuffer = null;
    }
    return list.length;
}
