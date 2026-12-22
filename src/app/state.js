// Shared, mutable app state.
// Variables that several modules in src/app/ (and main.js) assign live here as
// properties, because an ES module can only assign its own top-level variables.
// Before the split they were plain top-level `let`s in main.js; the start
// values are the same. Values that are computed at startup are set where the
// old declaration was (search for `appState.<name> =`).
export const appState = {

    // ── from main.js ──
    //  CONFIG
    // ── Instanced Mesh System ──
    mhBaseIM: undefined,
    mhYokeIM: undefined,
    mhHeadIM: undefined,
    mhCoreIM: undefined,
    mhWashIM: undefined,
    mhScale: 1, // size of the moving heads (small when many hang on one truss)
    laserBodyScale: 1,
    laserBodyIM: undefined,
    laserCoreIM: undefined,
    laserTubeIM: undefined,
    currentMode: 'live', // 'live' or 'studio'
    selectedLaser: null,
    selectedLasers: [], // Multi-selection
    mpBroadcastTimer: null,
    mpLastAudio: null, // { buffer: ArrayBuffer, name } of the current song, shared with joining clients
    newFixtures: null,
    activeTrack: 'intensity',
    selectedKeyframe: null,
    isMappingMode: false,
    projectedPoints: [], // Mapped points from svg/png
    // ── Pyrotechnik State ──
    pyroEnabled: false,
    pyroUserOff: false, // switched off by hand: drops and cues must not switch it on again
    pyroFlameEnabled: true,
    pyroSparkEnabled: true,
    pyroSystems: [], // array of PyroSystem instances
    lastSectionId: -1, // detect section changes
    phraseHueShift: 0, // extra palette rotation, +45° per loud 8-bar phrase
    snapHuesToTargets: false, // cut colours instead of fading (section/phrase on the "1")
    currentChord: null, // chord under the playhead (from the analysis)
    beatsInSection: 0, // beats elapsed within current section
    variationPhase: 0, // micro-variation index (0–3), changes every 16 beats

    // ── from app/scene.js ──
    // ─── Audio Core Globals (Declared early to prevent TDZ ReferenceError) ───
    audioCtx: null,
    analyser: null,
    dataArray: null,
    source: null,
    audioBuffer: null,
    autoCamEnabled: false,
    tvModeEnabled: false,
    currentTvCamIdx: 0,
    justCut: false,
    // Camera direction (see src/CameraDirector.js): minimum shot lengths, a
    // camera zone in front of the stage per preset, and laser-beam avoidance.
    camTime: 0, // seconds, advanced by frameDelta
    tvShots: [],
    camBounds: null,
    povLastHopTime: -1e9,
    cinematicMode: 0,
    // Drone camera mode state
    droneEnabled: false,
    droneYaw: 0,
    dronePitch: -0.15,
    droneYawVel: 0,
    dronePitchVel: 0,
    lastDronePostState: false,
    // ─── Audience POV Camera Mode State (R4) ──────────────────────
    crowdPOVEnabled: false,
    povCurrentCrowdIdx: 0,
    povTargetCrowdIdx: 0,
    povHopElapsed: 0.6, // initial hop complete
    povHopActive: false,
    povBeatCount: 0,
    povKickElapsed: 1.0,
    povYawVarianceDeg: 0.0,
    povTargetYawVarianceDeg: 0.0,
    rawSnapshotCanvas: null,
    // ─── 3D DJ Avatar State (R6) ─────────────────────────────────
    djAvatarRig: null,
    djAvatarEnabled: true,
    isMidiModalOpen: false,
    // ─── Laser writer (text / logo on the back wall, see src/app/laserWriter.js) ───
    laserWriterEnabled: false,
    laserWriterMode: 'text',
    laserWriterText: 'WELCOME TO THE RAVE',
    laserWriterStyle: 'write',   // src/LaserText.js WRITE_STYLES
    laserWriterSpeed: 100,       // write tempo in %
    laserWriterSize: 100,        // text size in %
    laserWriterIntensity: 1.5,
    laserWriterColor: '#00ffff', // or 'rainbow'
    laserWriterBlanking: true,
    laserWriterPulse: true,
    // SVG data source
    uploadedSVGPaths: null,
    // Scene objects
    laserWriterGroup: null,
    rainIntensity: 4000,
    // ─── Post-Processing (TSL Node-based) ────────
    fxBlurEnabled: false,
    fxVhsEnabled: false,
    fxFlareEnabled: false,
    fxDofEnabled: false,
    raybounceEnabled: false,
    // The scene is already full of additive-blended beams, so bloom only needs to
    // pick up the genuinely hot pixels (laser cores, LED wall, strobes). A low
    // threshold here blooms the whole stage into a white blob.
    glBloomStrength: 0.55, // base strength; modulated per-frame by the music

    // ── from app/stageEnvironment.js ──
    customVideoElement: null,
    occludersDirty: true, // beam occluder boxes (src/BeamOcclusion.js) need a refresh
    _occFrame: 0,
    shadowFlagsDirty: true, // re-apply cast/receive flags after a stage or crowd rebuild
    compiledCustomLayout: null,

    // ── from app/pyro.js ──
    // Manual / test ignition: while > 0 (seconds) every pyro system fires at full
    // power, independent of the music. Set by the "Zünden" button, the remote and
    // when pyro gets switched on.
    pyroFireTimer: 0,

    // ── from app/lasers.js ──
    movingHeadsEnabled: true,
    peakModeEnabled: true,
    liveCrowdEnabled: true,
    dynamicCrowdEnabled: true,
    upLightsEnabled: true,
    hazeSystem: null,
    hazeMaterial: null,
    // New visually premium systems variables
    confettiIM: null,
    autoConfettiEnabled: true, // "Auto Confetti (Drop)" checkbox
    fogIM: null,
    fogTexture: null,
    laserSpotsIM: null,
    laserSpotsMaterial: null,
    livePatternNow: null,

    // ── from app/playback.js ──
    //  AUDIO + PLAYBACK TIMING
    playing: false,
    manualDropUntil: 0, // performance.now() timestamp until which a MIDI drop forces peak mode
    isOfflineRendering: false,
    undoArea: 'pattern', // what Ctrl+Z works on in the Studio tab: 'cues' or 'pattern' (last change wins)
    exportClockMs: 0, // show clock during the video export (see showNow in playback.js)
    exportView: null, // {width, height} while a video is exported
    playbackStartCtxTime: 0, // audioCtx.currentTime when play started
    playbackStartOffset: 0, // offset in song (seconds) when play started
    songMap: null, // pre-analyzed song data
    lastActiveSecIdForTrigger: -1,
    playlist: [], // queue of tracks
    playlistIndex: -1, // current track index
    // ── Beat-matched crossfade between playlist songs ─────────────
    sourceGain: null,
    crossfadeBusy: false,
    crossfadePreloading: false,
    pendingCrossfadeSource: null, // next song already scheduled but not swapped in yet

    // ── from app/songAnalysis.js ──
    // ── Video State ───────────────────────────────────────────────
    videoObj: null,
    videoTexture: null,
    videoBaseHue: null,
    extractedVideoHues: [],
    lastVideoExtractT: 0,
    // ── Recording State ───────────────────────────────────────────
    isRecording: false,
    tiktokModeEnabled: false,
    mediaRecorder: null,
    recordedChunks: [],
    mediaStreamDest: null,
    tiktokAutoStopTimer: null,

    // ── from app/transport.js ──
    liveBeatPhase: 0,

    // ── from app/timeline.js ──
    cueState: { pattern: null, hue: null, blackout: false, strobe: false },
    lastCueT: -1,
    forcedPatternNow: null,
    lastOverrideHue: null,
    lastClockBeat: -1,
    liveBeatCounter: 0,
    rtBandBins: null,
    rtBandBinsKey: '',
    preDropBlackoutAmt: 0,
    flashGuard: null, // set each frame by the flashGuard hook (Blitz-Schutz)
    _dropTimesCache: { map: null, times: [] },
    tlSkip: 0,
    waveformValid: false,

    // ── from app/laserAnimation.js ──
    //  ANIMATION LOOP
    t: 0,
    frameCount: 0,
    dynamicBeatPhase: 0,
    lastRawBeatPhase: 0,
    lastFrameTs: 0, // performance.now() of the previous frame
    deltaScale: 1, // frameDelta / FIXED_STEP — multiplier for per-frame constants
    smoothedFPS: 60,
    realFrameDelta: 0, // unclamped seconds since the previous frame (0 offline)

    // ── from app/studioTools.js ──
    //  4K OFFLINE RENDER (WebCodecs)
    needsScreenshot: false,

    // ── set at startup (see the modules) ──
    customPatterns: undefined,
    customPoseBuf: undefined,
    lightCue: undefined,
    frameDelta: undefined,
};
