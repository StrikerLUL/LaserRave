// Live input (mic / line-in), play/pause and recording.
// Split out of main.js (same code; nothing runs at load, main.js only calls the functions).
// Values that several modules change live in ./state.js.

import { makeFallbackSongMap } from '../MusicAnalysis.js';
import { appState } from './state.js';
import { renderer } from './scene.js';
import { advanceAfterSongEnd, getPlaybackTime, initAudioContext } from './playback.js';
import { analyzeSong } from './songAnalysis.js';
import { liveHatDetector, liveKickDetector, liveTempo, rtBands } from './timeline.js';

// ── Live input (microphone / line-in) ─────────────────────────
// Lets the show follow a DJ set or any music playing in the room. The
// input is analysed only and never sent to the speakers (no feedback).
export let liveInputActive = false;
let liveInputStream = null;
let liveInputNode = null;

export let liveInputKind = 'mic'; // 'mic' | 'tab'
function setLiveInputButton() {
  const btn = document.getElementById('btn-live-input');
  if (btn) btn.textContent = liveInputActive && liveInputKind === 'mic' ? '■ Live-Eingang stoppen' : 'Live-Eingang';
  const tab = document.getElementById('btn-tab-audio');
  if (tab) tab.textContent = liveInputActive && liveInputKind === 'tab' ? '■ Tab-Ton stoppen' : 'Ton aus Tab';
}

/** Sound of another browser tab or the whole screen (YouTube, Spotify Web …) via screen sharing. */
async function getTabAudioStream() {
  if (!navigator.mediaDevices || !navigator.mediaDevices.getDisplayMedia) {
    throw new Error('Dieser Browser kann keinen Ton aus anderen Tabs holen. Chrome oder Edge verwenden.');
  }
  const stream = await navigator.mediaDevices.getDisplayMedia({
    video: true, // browsers only share audio together with a picture
    audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false },
    systemAudio: 'include',
    selfBrowserSurface: 'exclude',
  });
  if (!stream.getAudioTracks().length) {
    stream.getTracks().forEach(tr => tr.stop());
    throw new Error('Es kam kein Ton mit. Beim Teilen einen Tab wählen und „Tab-Audio teilen“ anhaken.');
  }
  // the picture is not needed; keep the track but stop decoding it
  stream.getVideoTracks().forEach(tr => { tr.enabled = false; });
  return stream;
}

export async function startLiveInput(kind = 'mic') {
  initAudioContext();
  if (liveInputActive) stopLiveInput();
  if (!appState.audioCtx || typeof appState.audioCtx.createMediaStreamSource !== 'function' || !navigator.mediaDevices
      || (kind === 'mic' && !navigator.mediaDevices.getUserMedia)) {
    alert('Der Live-Eingang wird von diesem Browser nicht unterstützt.');
    return;
  }
  let stream;
  try {
    stream = kind === 'tab' ? await getTabAudioStream() : await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false },
    });
  } catch (e) {
    if (e && e.name === 'NotAllowedError' && kind === 'tab') return; // user cancelled the share dialog
    alert((kind === 'tab' ? 'Kein Ton aus dem Tab: ' : 'Kein Zugriff auf Mikrofon / Line-In: ') + (e && e.message ? e.message : e));
    return;
  }
  liveInputKind = kind;
  // sharing ended from the browser's own "Stop sharing" bar
  stream.getAudioTracks().forEach(tr => tr.addEventListener('ended', () => { if (liveInputStream === stream) stopLiveInput(); }));
  if (appState.playing) await togglePlay(); // pause the loaded song
  try { if (appState.audioCtx.state === 'suspended') await appState.audioCtx.resume(); } catch (_) {}
  liveInputStream = stream;
  liveInputNode = appState.audioCtx.createMediaStreamSource(stream);
  try { appState.analyser.disconnect(); } catch (_) {}
  liveInputNode.connect(appState.analyser);
  if (appState.mediaStreamDest) appState.analyser.connect(appState.mediaStreamDest);
  Object.values(rtBands).forEach(b => b.reset());
  liveKickDetector.reset();
  liveHatDetector.reset();
  liveTempo.reset();
  appState.liveBeatCounter = 0;
  liveInputActive = true;
  appState.playing = true;
  setLiveInputButton();
  const pp = document.getElementById('btn-play-pause');
  if (pp) pp.textContent = 'Abspielen';
  console.log('[Live Input] started');
}

export function stopLiveInput() {
  if (!liveInputActive) return;
  liveInputActive = false;
  appState.playing = false;
  try { if (liveInputNode) liveInputNode.disconnect(); } catch (_) {}
  if (liveInputStream) liveInputStream.getTracks().forEach(tr => tr.stop());
  liveInputNode = null;
  liveInputStream = null;
  try { appState.analyser.disconnect(); } catch (_) {}
  if (appState.mediaStreamDest) appState.analyser.connect(appState.mediaStreamDest);
  if (!appState.isRecording) appState.analyser.connect(appState.audioCtx.destination);
  setLiveInputButton();
  console.log('[Live Input] stopped');
}

export async function togglePlay() {
  try {
  if (appState.exportView) return; // a video is being exported
  // Pressing Play while the live input runs switches back to the song
  if (liveInputActive) stopLiveInput();

  if (!appState.audioBuffer) {
    initAudioContext();
    let createdBuffer = false;
    if (appState.audioCtx) {
      try {
        appState.audioBuffer = appState.audioCtx.createBuffer(1, appState.audioCtx.sampleRate * 10, appState.audioCtx.sampleRate);
        appState.songMap = await analyzeSong(appState.audioBuffer, "Fallback");
        createdBuffer = true;
      } catch (e) {
        console.warn("Failed to create AudioBuffer, falling back to mock", e);
      }
    }

    if (!createdBuffer) {
      // Mock minimum buffer data so the application doesn't crash on timeline math
      try {
          const TempAudioContext = window.AudioContext || window.webkitAudioContext;
          if (TempAudioContext) {
              const tempCtx = new TempAudioContext();
              appState.audioBuffer = tempCtx.createBuffer(1, tempCtx.sampleRate * 10, tempCtx.sampleRate);
              tempCtx.close().catch(() => {});
          } else {
              throw new Error("No AudioContext");
          }
      } catch (e2) {
           appState.audioBuffer = { duration: 10, sampleRate: 44100, length: 441000, numberOfChannels: 1, getChannelData: () => new Float32Array(441000) };
      }

      appState.songMap = makeFallbackSongMap(10, 'drop');
      appState.waveformValid = false;
    }
  }
  if (appState.audioCtx && appState.audioCtx.state === 'suspended') {
    appState.audioCtx.resume().catch(e => console.warn("Failed to resume audioCtx:", e));
  }
  if (appState.playing) {
    appState.playbackStartOffset = getPlaybackTime(); // save position
    if (appState.source) appState.source.stop();
    if (appState.pendingCrossfadeSource) { try { appState.pendingCrossfadeSource.stop(); } catch (_) {} appState.pendingCrossfadeSource = null; appState.crossfadeBusy = false; }
    appState.playing = false;
    document.getElementById('btn-play-pause').textContent = 'Abspielen';
    if (appState.videoObj) appState.videoObj.pause();
  } else {
    if (appState.audioCtx) {
      try {
        appState.source = appState.audioCtx.createBufferSource();
        appState.source.buffer = appState.audioBuffer;
        
        const antiCopyrightSpeed = document.getElementById('param-anti-copyright')?.checked ?? false;
        if (antiCopyrightSpeed) {
          appState.source.playbackRate.value = 1.03; // +3% Speed/Pitch shift to pass Content-ID
        }
        
        // Each song gets its own gain so songs can be crossfaded
        if (typeof appState.audioCtx.createGain === 'function') {
          appState.sourceGain = appState.audioCtx.createGain();
          appState.sourceGain.gain.value = 1;
          appState.source.connect(appState.sourceGain);
          appState.sourceGain.connect(appState.analyser);
        } else {
          appState.sourceGain = null;
          appState.source.connect(appState.analyser);
        }

        try { appState.analyser.disconnect(); } catch(e){}
        if (appState.mediaStreamDest) appState.analyser.connect(appState.mediaStreamDest);
        if (!appState.isRecording) appState.analyser.connect(appState.audioCtx.destination);

      // Only loop if single song in playlist
      appState.source.loop = appState.playlist.length <= 1;
      // Capture this node: onended also fires (asynchronously) when we stop() it
      // ourselves, e.g. on Next/Prev. By then `source` already points at the new
      // song's node and `playing` is true again, so checking the globals skipped
      // an extra song every time a track was changed by hand.
      const thisSource = appState.source;
      thisSource.onended = () => {
        if (appState.playing && appState.source === thisSource && !thisSource.loop) {
          advanceAfterSongEnd();
        }
      };
      appState.source.start(0, appState.playbackStartOffset % appState.audioBuffer.duration);
      appState.playbackStartCtxTime = appState.audioCtx.currentTime;
      } catch (e) {
        console.error("Failed to start audio buffer source", e);
        appState.playbackStartCtxTime = performance.now() / 1000;
      }
    } else {
      appState.playbackStartCtxTime = performance.now() / 1000;
    }
    appState.playing = true;
    document.getElementById('btn-play-pause').textContent = 'Pause';
    if (appState.videoObj) {
      const dur = isNaN(appState.videoObj.duration) || appState.videoObj.duration === 0 ? 1 : appState.videoObj.duration;
      appState.videoObj.currentTime = appState.playbackStartOffset % dur;
      appState.videoObj.play().catch(console.error);
    }
  }

  } catch (error) {
    console.error("Error toggling play:", error);
  }
}

export function toggleRecording() {
  if (!appState.audioCtx || !appState.analyser) return;
  const btn = document.getElementById('btn-record');
  
  if (appState.isRecording) {
    if (appState.tiktokAutoStopTimer) {
      clearTimeout(appState.tiktokAutoStopTimer);
      appState.tiktokAutoStopTimer = null;
    }
    if (appState.mediaRecorder && appState.mediaRecorder.state !== 'inactive') appState.mediaRecorder.stop();
    appState.isRecording = false;
    btn.textContent = '● Video aufnehmen';
    btn.style.backgroundColor = '#aa2222';
    if (appState.playing) {
       try { appState.analyser.disconnect(); } catch(e){}
       if (appState.mediaStreamDest) appState.analyser.connect(appState.mediaStreamDest);
       appState.analyser.connect(appState.audioCtx.destination);
    }
  } else {
    appState.recordedChunks = [];
    appState.isRecording = true;
    
    const tiktokSilentMode = document.getElementById('param-tiktok-silent')?.checked ?? false;
    const tiktokDurationVal = document.getElementById('param-tiktok-duration')?.value ?? 'full';
    
    if (tiktokSilentMode) {
      btn.textContent = '■ Stopp (ohne Ton: Musik in der TikTok-App hinzufügen)';
      btn.style.backgroundColor = '#d9534f';
    } else {
      btn.textContent = '■ Aufnahme stoppen';
      btn.style.backgroundColor = '#666666';
    }

    // Arm the auto-stop timer if a fixed duration (30s / 45s / 60s) was chosen
    if (tiktokDurationVal !== 'full') {
      const maxSec = parseInt(tiktokDurationVal, 10);
      if (!isNaN(maxSec) && maxSec > 0) {
        appState.tiktokAutoStopTimer = setTimeout(() => {
          if (appState.isRecording) {
            console.log(`⏱️ TikTok Max Duration (${maxSec}s) reached. Stopping recording.`);
            toggleRecording();
          }
        }, maxSec * 1000);
      }
    }
    
    try {
      if (!tiktokSilentMode) {
        if (!appState.mediaStreamDest) appState.mediaStreamDest = appState.audioCtx.createMediaStreamDestination();
        try { appState.analyser.disconnect(); } catch(e){}
        appState.analyser.connect(appState.mediaStreamDest);
        appState.analyser.connect(appState.audioCtx.destination);
      }

      const canvasStream = typeof renderer.domElement.captureStream === 'function'
          ? renderer.domElement.captureStream(60)
          : null;
      if (!canvasStream) throw new Error("captureStream not supported");
      
      const audioTracks = (!tiktokSilentMode && appState.mediaStreamDest) ? appState.mediaStreamDest.stream.getAudioTracks() : [];
      const combinedStream = new MediaStream([
        ...canvasStream.getVideoTracks(),
        ...audioTracks
      ]);

      let options = { videoBitsPerSecond: 35000000 }; // 35 Mbps for high quality motion
      const mimeTypes = [
          'video/mp4;codecs=avc1.640033,mp4a.40.2', // MP4 plays everywhere (TikTok, iPhone)
          'video/mp4;codecs=avc1,mp4a.40.2',
          'video/mp4;codecs=avc1',
          'video/x-matroska;codecs=avc1', // Hardware accelerated H264
          'video/webm;codecs=h264',
          'video/webm;codecs=vp9',
          'video/webm;codecs=vp8',
          'video/webm'
      ];

      for (const mime of mimeTypes) {
          if (MediaRecorder.isTypeSupported(mime)) {
              options.mimeType = mime;
              break;
          }
      }

      const mime = options.mimeType || '';
      const ext = mime.includes('mp4') ? 'mp4' : mime.includes('matroska') ? 'mkv' : 'webm';
      const exportFilename = tiktokSilentMode 
        ? `lasershow_TIKTOK_STUMM_${Date.now()}.${ext}`
        : `lasershow_export.${ext}`;

      appState.mediaRecorder = new MediaRecorder(combinedStream, options);
      appState.mediaRecorder.ondataavailable = e => { if (e.data.size > 0) appState.recordedChunks.push(e.data); };
      appState.mediaRecorder.onstop = () => {
        const blob = new Blob(appState.recordedChunks, { type: options.mimeType || 'video/webm' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.style.display = 'none';
        a.href = url;
        a.download = exportFilename;
        document.body.appendChild(a);
        a.click();
        setTimeout(() => { document.body.removeChild(a); URL.revokeObjectURL(url); }, 100);

        // TikTok Shortcut: Auto Copy Caption & Show Success Modal
        if (tiktokSilentMode || document.getElementById('param-tiktok')?.checked) {
          const defaultCaption = "Selbst programmierte 3D-Lasershow 🔴⚡ #lasershow #vj #rave #techno #hardstyle #threejs";
          try {
            navigator.clipboard.writeText(defaultCaption);
            console.log("📋 TikTok caption copied to clipboard");
          } catch(e){}
          showTikTokSuccessModal(exportFilename, tiktokSilentMode);
        }
      };

      appState.mediaRecorder.start();
    } catch (error) {
      console.error("Error starting recording:", error);
      alert('Die Aufnahme konnte nicht gestartet werden. Wahrscheinlich kann dieser Browser das nicht. Nimm Chrome oder Edge.');
      appState.isRecording = false;
      btn.textContent = '● Video aufnehmen';
      btn.style.backgroundColor = '#aa2222';
      if (appState.playing) {
         try { appState.analyser.disconnect(); } catch(e){}
         appState.analyser.connect(appState.audioCtx.destination);
      }
    }
    
    if (appState.songMap && appState.songMap.sections.length > 0) {
      // Which start mode is selected?
      const startModeRadio = document.querySelector('input[name="recording-start"]:checked') || document.querySelector('input[name="tiktok-start"]:checked');
      const startMode = startModeRadio ? startModeRadio.value : 'drop';

      if (startMode === 'drop') {
        // Find the highest energy section (main drop)
        let peakSec = appState.songMap.sections[0];
        for(let s of appState.songMap.sections) {
            if (s.avgEnergy > peakSec.avgEnergy) peakSec = s;
        }
        // 3 Sekunden vor dem Drop starten
        const jumpTimeOffset = Math.max(0, peakSec.startTime - 3.0);
        
        if (appState.playing) {
            togglePlay(); // Stop current playback
            appState.playbackStartOffset = jumpTimeOffset;
            togglePlay(); // Restart at drop
        } else {
            appState.playbackStartOffset = jumpTimeOffset;
            togglePlay();
        }
      } else {
        // Vom Anfang starten (startMode === 'beginning')
        if (appState.playing) togglePlay();
        appState.playbackStartOffset = 0;
        togglePlay();
      }
    } else {
      if (!appState.playing) togglePlay(); 
    }
  }
}

function showTikTokSuccessModal(filename, isSilent) {
  const existing = document.getElementById('tiktok-success-modal');
  if (existing) existing.remove();

  const modal = document.createElement('div');
  modal.id = 'tiktok-success-modal';
  modal.style.cssText = `
    position: fixed;
    bottom: 20px;
    right: 20px;
    z-index: 999999;
    background: rgba(20, 20, 30, 0.95);
    backdrop-filter: blur(10px);
    border: 1px solid #ff007f;
    border-radius: 12px;
    padding: 1rem 1.2rem;
    box-shadow: 0 10px 30px rgba(255, 0, 127, 0.3);
    color: #fff;
    font-family: system-ui, sans-serif;
    max-width: 380px;
  `;

  modal.innerHTML = `
    <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:0.5rem;">
      <span style="font-weight:700; color:#ffb3d9; font-size:1rem;">🎬 TikTok-Video ist fertig</span>
      <button onclick="document.getElementById('tiktok-success-modal').remove()" style="background:none; border:none; color:#aaa; font-size:1.2rem; cursor:pointer;">✕</button>
    </div>
    <p style="margin:0 0 0.6rem 0; font-size:0.85rem; color:#ccc;">
      <b>${filename}</b> ist gespeichert, der Text zum Video ist kopiert.
    </p>
    <div style="background:rgba(255,0,127,0.12); border-left:3px solid #ff007f; padding:8px; border-radius:4px; font-size:0.8rem; margin-bottom:0.8rem; line-height:1.4;">
      <b>So bleibt der Ton auf TikTok synchron:</b><br>
      1️⃣ TikTok-Upload öffnen und dieses Video auswählen.<br>
      2️⃣ Den gleichen Song aus der TikTok-Musik hinzufügen.<br>
      3️⃣ ${isSilent ? 'Das Video hat keinen Ton: Schieb den Song in TikTok so, dass er zum Bild passt.' : '<b>Lautstärke:</b> TikTok-Song auf <b>0 %</b>, Originalton auf <b>100 %</b>.'}
    </div>
    <div style="display:flex; gap:8px;">
      <button id="btn-tiktok-copy-modal" style="flex:1; background:linear-gradient(45deg, #ff007f, #b300b3); color:#fff; border:none; padding:8px 10px; border-radius:6px; font-size:0.8rem; font-weight:600; cursor:pointer;">📋 Text kopiert</button>
      <button onclick="window.open('https://www.tiktok.com/creator-center/upload', '_blank')" style="background:#333; color:#fff; border:1px solid #666; padding:8px 10px; border-radius:6px; font-size:0.8rem; cursor:pointer;">🚀 TikTok-Upload</button>
    </div>
  `;

  document.body.appendChild(modal);

  const copyBtn = modal.querySelector('#btn-tiktok-copy-modal');
  if (copyBtn) {
    copyBtn.addEventListener('click', () => {
      const defaultCaption = "Selbst programmierte 3D-Lasershow 🔴⚡ #lasershow #vj #rave #techno #hardstyle #threejs";
      navigator.clipboard.writeText(defaultCaption);
      copyBtn.textContent = '✅ Kopiert';
      setTimeout(() => copyBtn.textContent = '📋 Text kopieren', 2000);
    });
  }

  setTimeout(() => {
    if (document.getElementById('tiktok-success-modal')) {
      document.getElementById('tiktok-success-modal').remove();
    }
  }, 20000);
}

function avgRange(arr, lo, hi) {
  let s = 0;
  for (let i = lo; i < hi; i++) s += arr[i];
  return s / (hi - lo) / 255;
}
