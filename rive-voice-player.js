(function (global) {
  const ENVELOPE_RATE = 50;

  function formatTime(sec) {
    if (!Number.isFinite(sec) || sec < 0) return '00:00';
    const total = Math.floor(sec);
    const m = String(Math.floor(total / 60)).padStart(2, '0');
    const s = String(total % 60).padStart(2, '0');
    return `${m}:${s}`;
  }

  function parseVttTimestamp(ts) {
    const clean = ts.trim().replace(',', '.');
    const parts = clean.split(':');
    if (parts.length === 3) {
      return Number(parts[0]) * 3600 + Number(parts[1]) * 60 + parseFloat(parts[2]);
    }
    if (parts.length === 2) {
      return Number(parts[0]) * 60 + parseFloat(parts[1]);
    }
    return 0;
  }

  function parseWebVTT(vttText) {
    const cues = [];
    if (!vttText) return cues;
    const normalized = vttText.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
    const blocks = normalized.split(/\n{2,}/);

    for (const block of blocks) {
      const lines = block.split('\n').map(l => l.trim()).filter(Boolean);
      if (lines.length === 0) continue;
      if (lines[0].startsWith('WEBVTT') || lines[0].startsWith('NOTE') || lines[0].startsWith('STYLE')) {
        continue;
      }

      const timeLineIdx = lines.findIndex(l => l.includes('-->'));
      if (timeLineIdx === -1) continue;

      const [startStr, endStrRaw] = lines[timeLineIdx].split('-->');
      const endStr = (endStrRaw || '').trim().split(/\s+/)[0];
      const start = parseVttTimestamp(startStr);
      const end = parseVttTimestamp(endStr);
      const text = lines
        .slice(timeLineIdx + 1)
        .join('\n')
        .replace(/<[^>]+>/g, '')
        .trim();

      if (text && Number.isFinite(start) && Number.isFinite(end)) {
        cues.push({ start, end, text });
      }
    }
    return cues;
  }

  function buildPlayerDOM(container) {
    container.innerHTML = `
      <div class="rvp-stage">
        <div class="rvp-player-cluster">
          <div class="rvp-progress-zone">
            <div class="rvp-caption-row">
              <div class="rvp-caption-box" aria-live="polite"></div>
            </div>
            <div class="rvp-time-row">
              <span class="rvp-time-text">00:00 / 00:00</span>
            </div>
            <div class="rvp-progress-wrapper" aria-label="播放進度條">
              <div class="rvp-progress-track">
                <div class="rvp-progress-fill"></div>
                <div class="rvp-progress-thumb"></div>
              </div>
            </div>
          </div>

          <div class="rvp-circle-controls">
            <button class="rvp-round-btn rvp-play-btn" type="button" title="播放 / 暫停" aria-label="播放 / 暫停">
              <span class="rvp-play-icon">▶</span>
            </button>
            <button class="rvp-round-btn rvp-cc-btn" type="button" title="隱藏式字幕：開啟" aria-label="隱藏式字幕開關" aria-pressed="true">
              <span>CC</span>
            </button>
          </div>
        </div>

        <div class="rvp-character-box">
          <canvas class="rvp-canvas" width="220" height="220"></canvas>
        </div>
      </div>
    `;

    return {
      canvas: container.querySelector('.rvp-canvas'),
      playPauseBtn: container.querySelector('.rvp-play-btn'),
      playPauseIcon: container.querySelector('.rvp-play-icon'),
      ccBtn: container.querySelector('.rvp-cc-btn'),
      captionBox: container.querySelector('.rvp-caption-box'),
      timeDisplay: container.querySelector('.rvp-time-text'),
      progressWrapper: container.querySelector('.rvp-progress-wrapper'),
      progressFill: container.querySelector('.rvp-progress-fill'),
      progressThumb: container.querySelector('.rvp-progress-thumb')
    };
  }

  function createPlayer(options) {
    const container = typeof options.container === 'string'
      ? document.querySelector(options.container)
      : options.container;

    if (!container) return null;

    const audioUrl = options.audioUrl;
    const riveUrl = options.riveUrl;
    const vttUrl = options.vttUrl;
    const stateMachineName = options.stateMachine || 'character_statemachine';

    const ui = buildPlayerDOM(container);

    let riveInstance = null;
    let currentSmName = null;
    let visemeInputs = [];
    let visemesBoolInput = null;
    let currentWeights = [];
    let rafId = null;
    let closeGuardTimer = null;
    let isDragging = false;

    let vttCues = [];
    let captionsEnabled = true;

    const audio = new Audio();
    audio.src = audioUrl;
    audio.preload = 'auto';
    audio.volume = 1.0;
    audio.muted = false;

    let envelopeSamples = null;
    let audioBufferDuration = 0;

    async function loadVttCaptions() {
      if (!vttUrl) return;
      try {
        const res = await fetch(vttUrl);
        if (!res.ok) return;
        const text = await res.text();
        vttCues = parseWebVTT(text);
        updateCaptionDisplay();
      } catch (_) {
        vttCues = [];
      }
    }

    function updateCaptionDisplay() {
      if (!captionsEnabled || vttCues.length === 0) {
        ui.captionBox.textContent = '';
        ui.captionBox.classList.add('hidden');
        return;
      }

      const cur = audio.currentTime || 0;
      const activeCue = vttCues.find(c => cur >= c.start && cur <= c.end);
      if (activeCue) {
        ui.captionBox.textContent = activeCue.text;
        ui.captionBox.classList.remove('hidden');
      } else {
        ui.captionBox.textContent = '';
        ui.captionBox.classList.add('hidden');
      }
    }

    function toggleCaptions() {
      captionsEnabled = !captionsEnabled;
      ui.ccBtn.classList.toggle('off', !captionsEnabled);
      ui.ccBtn.setAttribute('aria-pressed', String(captionsEnabled));
      ui.ccBtn.title = captionsEnabled ? '隱藏式字幕：開啟' : '隱藏式字幕：關閉';
      updateCaptionDisplay();
    }

    async function loadAudioEnvelope() {
      if (!audioUrl) return;
      try {
        const res = await fetch(audioUrl);
        if (!res.ok) return;
        const arrBuf = await res.arrayBuffer();
        const AudioCtx = global.AudioContext || global.webkitAudioContext;
        if (!AudioCtx) return;
        const offlineCtx = new AudioCtx();
        const decoded = await offlineCtx.decodeAudioData(arrBuf);
        if (offlineCtx.close) offlineCtx.close().catch(() => {});

        audioBufferDuration = decoded.duration || 0;
        const channelData = decoded.getChannelData(0);
        const sampleRate = decoded.sampleRate;
        const step = Math.max(1, Math.floor(sampleRate / ENVELOPE_RATE));
        const totalFrames = Math.floor(channelData.length / step);
        const peaks = new Float32Array(totalFrames);

        let maxPeak = 0.001;
        for (let i = 0; i < totalFrames; i++) {
          let sumSq = 0;
          const start = i * step;
          const end = Math.min(channelData.length, start + step);
          for (let j = start; j < end; j++) {
            const v = channelData[j];
            sumSq += v * v;
          }
          const rms = Math.sqrt(sumSq / Math.max(1, end - start));
          peaks[i] = rms;
          if (rms > maxPeak) maxPeak = rms;
        }

        for (let i = 0; i < totalFrames; i++) {
          peaks[i] = Math.min(1, peaks[i] / maxPeak);
        }
        envelopeSamples = peaks;
      } catch (_) {
        envelopeSamples = null;
      }
    }

    function updateProgressUI() {
      const dur = audio.duration || audioBufferDuration || 0;
      const cur = audio.currentTime || 0;
      const ratio = dur > 0 ? Math.max(0, Math.min(1, cur / dur)) : 0;
      const pct = (ratio * 100).toFixed(2);
      ui.progressFill.style.width = `${pct}%`;
      ui.progressThumb.style.left = `${pct}%`;
      ui.timeDisplay.textContent = `${formatTime(cur)} / ${formatTime(dur)}`;
      updateCaptionDisplay();
    }

    function updatePlayButtonUI() {
      const playing = !audio.paused && !audio.ended;
      ui.playPauseBtn.classList.toggle('playing', playing);
      ui.playPauseIcon.textContent = playing ? '❚❚' : '▶';
    }

    function applyVisemeWeights(weightsArray) {
      for (let i = 0; i < visemeInputs.length; i++) {
        const val = Math.max(0, Math.min(100, Math.round(weightsArray[i] || 0)));
        currentWeights[i] = val;
        visemeInputs[i].value = val;
      }
    }

    // 嘴巴完全閉合，同時保留眼睛、眨眼與頭部自然動作
    function closeMouthCompletely() {
      if (visemeInputs.length > 0) {
        const closedWeights = new Array(visemeInputs.length).fill(0);
        closedWeights[0] = 100;
        applyVisemeWeights(closedWeights);
      }
      if (visemesBoolInput) {
        visemesBoolInput.value = false;
      }
      if (riveInstance && currentSmName && global.rive) {
        try {
          const inputs = riveInstance.stateMachineInputs(currentSmName) || [];
          const resetInp = inputs.find(
            i => i.name === 'reset_trig' && i.type === global.rive.StateMachineInputType.Trigger
          );
          if (resetInp) resetInp.fire();
        } catch (_) {}
      }
    }

    function scheduleMouthCloseBurst() {
      closeMouthCompletely();
      if (closeGuardTimer) clearTimeout(closeGuardTimer);
      closeGuardTimer = setTimeout(() => {
        if (audio.paused || audio.ended || isDragging) {
          closeMouthCompletely();
        }
      }, 90);
    }

    function bindStateMachine(inst) {
      visemeInputs = [];
      visemesBoolInput = null;
      currentSmName = null;

      const smNames = inst.stateMachineNames || [];
      if (smNames.length > 0) {
        const smName = smNames.includes(stateMachineName)
          ? stateMachineName
          : (smNames.includes('character_statemachine') ? 'character_statemachine' : smNames[0]);
        currentSmName = smName;
        const inputs = inst.stateMachineInputs(smName) || [];
        inputs.forEach((inp) => {
          if (/^\d+$/.test(inp.name)) {
            visemeInputs.push(inp);
          } else if (inp.name === 'visemes_bool') {
            visemesBoolInput = inp;
          } else if (inp.name === 'idle_num' && Number(inp.value) === 0) {
            inp.value = 100;
          }
        });
      }

      currentWeights = new Array(visemeInputs.length).fill(0);
      closeMouthCompletely();
    }

    async function initRive() {
      if (!riveUrl || !global.rive) return;
      try {
        const res = await fetch(riveUrl);
        if (!res.ok) throw new Error('Rive fetch failed');
        const buffer = await res.arrayBuffer();

        riveInstance = new global.rive.Rive({
          buffer,
          canvas: ui.canvas,
          autoplay: true,
          stateMachines: stateMachineName,
          layout: new global.rive.Layout({
            fit: global.rive.Fit.Contain,
            alignment: global.rive.Alignment.BottomCenter
          }),
          onLoad: () => {
            riveInstance.resizeDrawingSurfaceToCanvas();
            bindStateMachine(riveInstance);
            startLipSyncLoop();
          }
        });
      } catch (_) {
        riveInstance = new global.rive.Rive({
          src: riveUrl,
          canvas: ui.canvas,
          autoplay: true,
          layout: new global.rive.Layout({
            fit: global.rive.Fit.Contain,
            alignment: global.rive.Alignment.BottomCenter
          }),
          onLoad: () => {
            riveInstance.resizeDrawingSurfaceToCanvas();
            bindStateMachine(riveInstance);
            startLipSyncLoop();
          }
        });
      }
    }

    function startLipSyncLoop() {
      if (rafId) cancelAnimationFrame(rafId);

      function frame() {
        updateProgressUI();

        const isPlaying = !audio.paused && !audio.ended && !isDragging;
        if (!isPlaying || visemeInputs.length === 0) {
          closeMouthCompletely();
          rafId = requestAnimationFrame(frame);
          return;
        }

        let energy = 0;
        if (envelopeSamples && envelopeSamples.length > 0) {
          const idx = Math.min(
            envelopeSamples.length - 1,
            Math.max(0, Math.floor(audio.currentTime * ENVELOPE_RATE))
          );
          energy = envelopeSamples[idx];
        } else {
          const t = audio.currentTime;
          energy = Math.abs(Math.sin(t * 7.5)) * Math.abs(Math.cos(t * 2.2));
        }

        const threshold = 0.14;
        if (energy < threshold) {
          closeMouthCompletely();
        } else {
          if (visemesBoolInput) visemesBoolInput.value = true;
          const openness = Math.min(95, Math.max(25, ((energy - threshold) / (1 - threshold)) * 95));
          const activeIdx = visemeInputs.length > 1
            ? 1 + (Math.floor(audio.currentTime * 8.5) % (visemeInputs.length - 1))
            : 0;

          const nextWeights = new Array(visemeInputs.length).fill(0);
          for (let i = 0; i < visemeInputs.length; i++) {
            const target = i === activeIdx ? openness : 0;
            nextWeights[i] = currentWeights[i] + (target - currentWeights[i]) * 0.45;
          }
          if (visemeInputs.length > 1) {
            nextWeights[0] = Math.max(0, 100 - openness);
          }
          applyVisemeWeights(nextWeights);
        }

        rafId = requestAnimationFrame(frame);
      }

      rafId = requestAnimationFrame(frame);
    }

    async function togglePlayPause() {
      if (audio.paused || audio.ended) {
        if (audio.ended) audio.currentTime = 0;
        try {
          await audio.play();
        } catch (err) {
          console.error('播放失敗：', err);
        }
      } else {
        audio.pause();
        scheduleMouthCloseBurst();
      }
      updatePlayButtonUI();
    }

    function seekByClientX(clientX) {
      const rect = ui.progressWrapper.getBoundingClientRect();
      const dur = audio.duration || audioBufferDuration || 0;
      if (dur <= 0 || rect.width <= 0) return;
      const ratio = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
      audio.currentTime = ratio * dur;
      updateProgressUI();
    }

    ui.playPauseBtn.addEventListener('click', togglePlayPause);
    ui.ccBtn.addEventListener('click', toggleCaptions);

    ui.progressWrapper.addEventListener('pointerdown', (e) => {
      isDragging = true;
      closeMouthCompletely();
      ui.progressWrapper.classList.add('dragging');
      ui.progressWrapper.setPointerCapture(e.pointerId);
      seekByClientX(e.clientX);
    });

    ui.progressWrapper.addEventListener('pointermove', (e) => {
      if (!isDragging) return;
      seekByClientX(e.clientX);
    });

    ui.progressWrapper.addEventListener('pointerup', (e) => {
      if (!isDragging) return;
      isDragging = false;
      ui.progressWrapper.classList.remove('dragging');
      ui.progressWrapper.releasePointerCapture(e.pointerId);
      seekByClientX(e.clientX);
    });

    global.addEventListener('resize', () => {
      if (riveInstance) {
        riveInstance.resizeDrawingSurfaceToCanvas();
      }
    });

    audio.addEventListener('loadedmetadata', updateProgressUI);
    audio.addEventListener('durationchange', updateProgressUI);
    audio.addEventListener('play', updatePlayButtonUI);
    audio.addEventListener('pause', () => {
      updatePlayButtonUI();
      scheduleMouthCloseBurst();
    });
    audio.addEventListener('ended', () => {
      updatePlayButtonUI();
      updateProgressUI();
      scheduleMouthCloseBurst();
    });

    loadVttCaptions();
    loadAudioEnvelope();
    initRive();
    updateProgressUI();

    return {
      audio,
      play: togglePlayPause,
      toggleCaptions
    };
  }

  function autoInit() {
    document.querySelectorAll('[data-rive-url][data-audio-url]').forEach((el) => {
      if (el.dataset.rvpInitialized) return;
      el.dataset.rvpInitialized = '1';
      createPlayer({
        container: el,
        riveUrl: el.dataset.riveUrl,
        audioUrl: el.dataset.audioUrl,
        vttUrl: el.dataset.vttUrl || '',
        stateMachine: el.dataset.stateMachine || 'character_statemachine'
      });
    });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', autoInit);
  } else {
    autoInit();
  }

  global.RiveVoicePlayer = { create: createPlayer, init: autoInit };
})(window);