// ── The user's own music files ───────────────────────────────────────────────
// Streaming services give no audio to a web app, so a show always runs on a
// file. This index finds the file (and a .laserrave-show.json next to it) for
// a song from a suggestion or a Spotify playlist. Files stay on the computer;
// only their names are read. Pure (File objects in, no DOM).

import { parseSongName, sameSong } from './MusicSuggest.js';
import { SHOW_FILE_SUFFIX } from './ShowFile.js';

const AUDIO = /\.(mp3|wav|flac|ogg|opus|m4a|aac|aiff?|webm)$/i;
const isShow = n => n.toLowerCase().endsWith(SHOW_FILE_SUFFIX);

export function createLibrary() {
    const songs = new Map(), shows = new Map(); // name → entry

    /** Adds files; returns how many songs / shows are new. Other files are skipped. */
    function add(files) {
        let newSongs = 0, newShows = 0;
        for (const file of files) {
            if (!file || !file.name || file.name.startsWith('.')) continue;
            if (isShow(file.name)) {
                if (!shows.has(file.name)) newShows++;
                shows.set(file.name, { file, name: file.name, parsed: parseSongName(file.name.slice(0, -SHOW_FILE_SUFFIX.length)) });
            } else if (AUDIO.test(file.name)) {
                if (!songs.has(file.name)) newSongs++;
                songs.set(file.name, { file, name: file.name, parsed: parseSongName(file.name) });
            }
        }
        return { songs: newSongs, shows: newShows };
    }

    /** The file of a song {artist, title}, or null. */
    const findSong = song => [...songs.values()].find(e => sameSong(e.parsed, song)) || null;

    /** The show file written for an audio file: same name first, then same song (newest wins). */
    function findShow(songName) {
        const p = parseSongName(songName);
        const fits = [...shows.values()].filter(s => s.parsed.full.toLowerCase() === p.full.toLowerCase()
            || (p.artist && sameSong(s.parsed, { artist: p.artist, title: [p.title, ...p.versions].join(' - ') })));
        return fits.sort((a, b) => (b.file.lastModified || 0) - (a.file.lastModified || 0) || b.name.length - a.name.length)[0] || null;
    }

    return { add, findSong, findShow, list: () => [...songs.values()], get size() { return songs.size; }, get showCount() { return shows.size; } };
}
