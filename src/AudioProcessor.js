import { calculateRainAudioGain, WEATHER_CONFIG } from './WeatherEffects.js';

export class ProceduralRainSynth {
    constructor() {
        this.ctx = null;
        this.noiseBuffer = null;
        this.noiseSource = null;
        this.bandpassFilter = null;
        this.highpassFilter = null;
        this.gainNode = null;
        this.isPlaying = false;
        this.currentGain = 0.0;
    }

    init(audioCtx) {
        if (!audioCtx) return;
        this.ctx = audioCtx;

        try {
            // Generate 3 seconds of white noise buffer
            const sampleRate = this.ctx.sampleRate || 44100;
            const bufferSize = sampleRate * 3;
            this.noiseBuffer = this.ctx.createBuffer(1, bufferSize, sampleRate);
            const output = this.noiseBuffer.getChannelData(0);
            for (let i = 0; i < bufferSize; i++) {
                output[i] = (Math.random() * 2 - 1) * 0.4;
            }

            // Cascaded BiquadFilterNodes
            this.bandpassFilter = this.ctx.createBiquadFilter();
            this.bandpassFilter.type = 'bandpass';
            this.bandpassFilter.frequency.value = 1200; // ~1200 Hz
            this.bandpassFilter.Q.value = 0.8;

            this.highpassFilter = this.ctx.createBiquadFilter();
            this.highpassFilter.type = 'highpass';
            this.highpassFilter.frequency.value = 400; // ~400 Hz

            this.gainNode = this.ctx.createGain();
            this.gainNode.gain.value = 0.0;

            // Connect graph: noiseSource -> bandpass -> highpass -> gainNode -> destination
            this.bandpassFilter.connect(this.highpassFilter);
            this.highpassFilter.connect(this.gainNode);
            this.gainNode.connect(this.ctx.destination);
        } catch (e) {
            console.warn('[ProceduralRainSynth] init failed:', e);
        }
    }

    start(intensity = WEATHER_CONFIG.defaultIntensity) {
        if (this.isPlaying) {
            this.setIntensity(intensity, true);
            return;
        }
        if (!this.ctx) return;
        if (!this.noiseBuffer || !this.bandpassFilter) {
            this.init(this.ctx);
        }
        if (!this.noiseBuffer || !this.bandpassFilter) return;

        try {
            this.noiseSource = this.ctx.createBufferSource();
            this.noiseSource.buffer = this.noiseBuffer;
            this.noiseSource.loop = true;
            this.noiseSource.connect(this.bandpassFilter);
            this.noiseSource.start(0);
            this.isPlaying = true;
            this.setIntensity(intensity, true);
        } catch (e) {
            console.warn('[ProceduralRainSynth] start failed:', e);
        }
    }

    stop() {
        if (!this.isPlaying) return;
        if (this.noiseSource) {
            try {
                this.noiseSource.stop();
                this.noiseSource.disconnect();
            } catch (e) {}
            this.noiseSource = null;
        }
        if (this.gainNode && this.ctx) {
            try {
                const t = this.ctx.currentTime || 0;
                this.gainNode.gain.cancelScheduledValues(t);
                this.gainNode.gain.setValueAtTime(0, t);
            } catch (e) {}
        }
        this.isPlaying = false;
        this.currentGain = 0.0;
    }

    setIntensity(intensity, enabled = true) {
        const targetGain = calculateRainAudioGain(enabled, intensity);
        this.currentGain = targetGain;
        if (this.gainNode && this.ctx) {
            try {
                const t = this.ctx.currentTime || 0;
                this.gainNode.gain.cancelScheduledValues(t);
                this.gainNode.gain.linearRampToValueAtTime(targetGain, t + 0.08);
            } catch (e) {
                try {
                    this.gainNode.gain.value = targetGain;
                } catch (e2) {}
            }
        }
    }
}

// The song loading / beat detection that used to be duplicated here lives in
// main.js (loading), MusicAnalysis.js (offline analysis) and BeatSync.js
// (real-time beats); this module only keeps the procedural rain synth.
