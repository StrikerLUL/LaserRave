// A small song made of sine waves and noise, with known beats and parts. The
// show tests run the real music analysis on it, so nobody has to add an MP3.

export const FORM = [['intro', 8], ['strophe', 8], ['buildup', 4], ['drop', 16], ['break', 8], ['buildup', 4], ['drop', 16], ['outro', 4]];
const LOUD = { intro: 0.25, strophe: 0.4, buildup: 0.45, drop: 1, break: 0.35, outro: 0.2 };
const ROOTS = [55, 65.4, 49, 73.4];

/** @returns {{samples:Float32Array, sampleRate:number, beat:number, duration:number, drops:number[]}} */
export function testSong({ bpm = 128, form = FORM, sampleRate = 22050, breakbeat = bpm > 150 } = {}) {
    const beat = 60 / bpm, bars = form.reduce((a, f) => a + f[1], 0);
    const samples = new Float32Array(Math.ceil((bars * 4 * beat + 1) * sampleRate));
    let seed = 1;
    const noiseValue = () => ((seed = (seed * 16807) % 2147483647) / 2147483647) * 2 - 1;
    const add = (t, seconds, fn) => {
        const from = Math.round(t * sampleRate), n = Math.min(samples.length - from, Math.round(seconds * sampleRate));
        for (let i = 0; i < n; i++) samples[from + i] += fn(i / sampleRate);
    };
    const tone = (f, u) => Math.sin(2 * Math.PI * f * u);
    const kick = (t, g) => {
        add(t, 0.22, u => g * Math.exp(-u * 16) * Math.sin(2 * Math.PI * (50 * u + 6 * (1 - Math.exp(-u * 30)))));
        noise(t, g * 0.4, 400, 0.01); // the click of the beater
    };
    const noise = (t, g, decay, seconds) => add(t, seconds, u => g * noiseValue() * Math.exp(-u * decay));
    const hat = (t, g) => { let last = 0; add(t, 0.05, u => { const n = noiseValue(), high = n - last; last = n; return g * high * Math.exp(-u * 60); }); };
    const drops = [];
    let bar = 0;
    for (const [type, length] of form) {
        if (type === 'drop') drops.push(bar * 4 * beat);
        const loud = LOUD[type], beats = type === 'drop' || type === 'strophe';
        for (let b = 0; b < length; b++, bar++) {
            const start = bar * 4 * beat, root = ROOTS[bar % 4];
            for (let q = 0; q < 4; q++) {
                const t = start + q * beat;
                const g = type === 'drop' ? 0.9 : 0.35;
                if (breakbeat && beats) { // drum & bass: kick on the 1 and between 3 and 4
                    if (q === 0) kick(t, g);
                    if (q === 2) kick(t + beat / 2, g);
                } else if (beats || type === 'intro') kick(t, g);
                if (beats) {
                    if (q % 2) noise(t, 0.35 * loud, 22, 0.14);
                    hat(t + beat / 2, 0.12 * loud);
                }
                if (type === 'drop') add(t + beat / 2, beat * 0.45, u => 0.2 * tone(root * 2, u) * Math.min(1, u * 25));
                if (type === 'buildup') { // snare roll, twice as fast in the last two bars
                    const div = b < length - 2 ? 2 : 4;
                    for (let k = 0; k < div; k++) noise(t + k * beat / div, 0.15 + 0.35 * (b * 4 + q) / (length * 4), 30, 0.08);
                }
            }
            add(start, 4 * beat, u => 0.1 * loud * (tone(root * 4, u) + tone(root * 6, u) + 0.6 * tone(root * 8, u)) * Math.min(1, u * 20));
        }
    }
    return { samples, sampleRate, beat, duration: samples.length / sampleRate, drops };
}
