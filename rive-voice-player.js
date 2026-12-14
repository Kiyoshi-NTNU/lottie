(function (global) {
  const RVP_VERSION = '2026-12-14-v5';
  const ENVELOPE_RATE = 50;
  const SESSION_STORAGE_KEY = 'rvp_ai_ethics_session_v1';
  const SESSION_TTL_MS = 4 * 60 * 60 * 1000; // 4 小時內視為同一次學習

  function getOrCreateSessionId() {
    const now = Date.now();
    const generateId = () =>
      'S-' + now.toString(36) + '-' + Math.random().toString(36).slice(2, 8).toUpperCase();

    try {
      const saved = global.localStorage.getItem(SESSION_STORAGE_KEY);
      if (saved) {
        const parsed = JSON.parse(saved);
        if (parsed && parsed.id && now - parsed.ts < SESSION_TTL_MS) {
          global.localStorage.setItem(SESSION_STORAGE_KEY, JSON.stringify({ id: parsed.id, ts: now }));
          return parsed.id;
        }
      }
      const freshId = generateId();
      global.localStorage.setItem(SESSION_STORAGE_KEY, JSON.stringify({ id: freshId, ts: now }));
      return freshId;
    } catch (_) {
      return generateId();
    }
  }

  function createAnalyticsTracker(gasUrl, pageId, targetEl) {
    const noop = { sendQuizScore: () => {} };
    if (!gasUrl || !pageId) return noop;

    try {
      const sessionId = getOrCreateSessionId();
      let accumulatedMs = 0;
      let activeSince = document.visibilityState === 'visible' ? Date.now() : null;
      let isIntersecting = true;
      let lastSentSec = -1;

      function isCurrentlyActive() {
        return document.visibilityState === 'visible' && isIntersecting;
      }

      function syncTimerState() {
        const now = Date.now();
        if (isCurrentlyActive()) {
          if (activeSince === null) activeSince = now;
        } else {
          if (activeSince !== null) {
            accumulatedMs += now - activeSince;
            activeSince = null;
          }
        }
      }

      function getDurationSec() {
        const now = Date.now();
        const extra = activeSince !== null ? (now - activeSince) : 0;
        return Math.round((accumulatedMs + extra) / 1000);
      }

      function sendPayload(payload, useBeacon) {
        const body = JSON.stringify(payload);
        if (useBeacon && navigator.sendBeacon) {
          try {
            const blob = new Blob([body], { type: 'text/plain;charset=utf-8' });
            if (navigator.sendBeacon(gasUrl, blob)) return;
          } catch (_) {}
        }
        try {
          fetch(gasUrl, {
            method: 'POST',
            mode: 'no-cors',
            keepalive: true,
            headers: { 'Content-Type': 'text/plain;charset=utf-8' },
            body
          }).catch(() => {});
        } catch (_) {}
      }

      function reportDwell(eventType, useBeacon) {
        const sec = getDurationSec();
        if (eventType === 'dwell_heartbeat' && (sec <= 0 || sec === lastSentSec)) return;
        if (sec <= 0 && eventType === 'dwell_final') return;
        lastSentSec = sec;
        sendPayload({
          sessionId,
          pageId,
          eventType,
          durationSec: sec
        }, useBeacon);
      }

      if ('IntersectionObserver' in global && targetEl) {
        const observer = new IntersectionObserver((entries) => {
          const entry = entries[0];
          if (!entry) return;
          const wasActive = isCurrentlyActive();
          isIntersecting = entry.isIntersecting;
          syncTimerState();
          if (wasActive && !isCurrentlyActive()) {
            reportDwell('dwell_final', true);
          }
        }, { threshold: 0.1 });
        observer.observe(targetEl);
      }

      document.addEventListener('visibilitychange', () => {
        syncTimerState();
        if (document.visibilityState === 'hidden') {
          reportDwell('dwell_final', true);
        }
      });

      global.addEventListener('pagehide', () => {
        syncTimerState();
        reportDwell('dwell_final', true);
      });

      global.addEventListener('beforeunload', () => {
        syncTimerState();
        reportDwell('dwell_final', true);
      });

      global.setInterval(() => {
        if (isCurrentlyActive()) {
          reportDwell('dwell_heartbeat', false);
        }
      }, 15000);

      return {
        sendQuizScore(score, correctCount) {
          const sec = getDurationSec();
          lastSentSec = sec;
          sendPayload({
            sessionId,
            pageId,
            eventType: 'quiz_score',
            durationSec: sec,
            score,
            correctCount
          }, false);
        }
      };
    } catch (_) {
      return noop;
    }
  }

  const QUIZ_AUDIO = {
    correct: [
      'https://kiyoshi-ntnu.github.io/lottie/AI_Enthics_FemaleTC_Correct01.mp3',
      'https://kiyoshi-ntnu.github.io/lottie/AI_Enthics_FemaleTC_Correct02.mp3',
      'https://kiyoshi-ntnu.github.io/lottie/AI_Enthics_FemaleTC_Correct03.mp3'
    ],
    wrong: [
      'https://kiyoshi-ntnu.github.io/lottie/AI_Enthics_FemaleTC_Wrong01.mp3',
      'https://kiyoshi-ntnu.github.io/lottie/AI_Enthics_FemaleTC_Wrong02.mp3',
      'https://kiyoshi-ntnu.github.io/lottie/AI_Enthics_FemaleTC_Wrong03.mp3'
    ]
  };

  const QUIZ_BANK = {
    trueFalse: [
      {
        type: 'tf',
        question: '演算法只是一段單純的程式碼，不包含任何價值選擇。',
        answer: false,
        explanation: '程式怎麼寫、用哪些資料訓練都是人決定的，背後其實藏著設計者的價值判斷，不是完全中立的冰冷代碼。'
      },
      {
        type: 'tf',
        question: 'AI 倫理是阻礙科技發展的絆腳石，因此應等技術成熟後再討論。',
        answer: false,
        explanation: '等出事再補救往往代價很高，倫理更像道路護欄，能陪著科技安全走得遠，而不是故意卡住進步。'
      }
    ],
    multipleChoice: [
      {
        type: 'mc',
        question: 'AI 倫理的核心命題，是從「能不能」走向哪一個提問？',
        options: [
          { id: 'A', text: '划不划算' },
          { id: 'B', text: '該不該' },
          { id: 'C', text: '快不快' }
        ],
        answer: 'B',
        explanation: '技術做得到不代表就該做，AI 倫理重點在於判斷這件事對人與社會合不合理、該不該做。'
      },
      {
        type: 'mc',
        question: '這門課程期望培養學生哪一項能力與思維？',
        options: [
          { id: 'A', text: '負責任的AI設計與批判思維' },
          { id: 'B', text: '高速寫程式與硬體組裝' },
          { id: 'C', text: '傳統行銷與客服話術' }
        ],
        answer: 'A',
        explanation: '這門課希望幫大家建立批判眼光，學會思考怎麼做出對社會負責的AI應用，而不只是會寫程式而已。'
      },
      {
        type: 'mc',
        question: '下列哪一組情境屬於課程提到的真實世界應用領域？',
        options: [
          { id: 'A', text: '招募篩選、醫療診斷與司法評估' },
          { id: 'B', text: '桌球規則、烘焙配方與園藝修剪' },
          { id: 'C', text: '登山路線、潛水裝備與露營搭帳' }
        ],
        answer: 'A',
        explanation: '挑履歷、看病輔助或司法風險評估都直接影響人的機會與權益，因此特別需要倫理把關。'
      },
      {
        type: 'mc',
        question: '當演算法運用歷史偏見進行決策時，會發生什麼狀況？',
        options: [
          { id: 'A', text: '系統會自動消除所有錯誤' },
          { id: 'B', text: '歷史偏見放大，錯誤代價由人承擔' },
          { id: 'C', text: '人類完全不必面對任何風險' }
        ],
        answer: 'B',
        explanation: '如果過去資料本身就有偏頗，AI批次套用後會把不公平放大，最後吃虧、受影響的還是真實的人。'
      }
    ],
    matching: [
      {
        type: 'match',
        question: '配合題：核心概念與說明配對',
        leftItems: [
          { id: '1', label: '1. 演算法', answerKey: '乙' },
          { id: '2', label: '2. 課程探討焦點', answerKey: '甲' },
          { id: '3', label: '3. 倫理定位', answerKey: '丙' }
        ],
        rightOptions: [
          { key: '甲', text: '偏見、透明與責任歸屬' },
          { key: '乙', text: '不只是程式碼，更是價值選擇' },
          { key: '丙', text: '永續護欄而非絆腳石' }
        ],
        explanation: '把演算法看成價值選擇、聚焦偏見透明與責任，並把倫理當成護欄，就能抓出這三者的核心角色。'
      },
      {
        type: 'match',
        question: '配合題：課程主題與關鍵句配對',
        leftItems: [
          { id: '1', label: '1. 課程導論與核心命題', answerKey: '乙' },
          { id: '2', label: '2. 演算法走入真實世界', answerKey: '甲' },
          { id: '3', label: '3. 偏見與代價', answerKey: '丙' }
        ],
        rightOptions: [
          { key: '甲', text: '科技越強大，倫理越關鍵' },
          { key: '乙', text: '從「能不能」走向「該不該」' },
          { key: '丙', text: '歷史偏見放大，錯誤代價由人承擔' }
        ],
        explanation: '先問「該不該」，再看影響力越大越需倫理把關，最後留意偏見放大後由誰承擔後果，三者剛好對應。'
      }
    ]
  };

  function shuffleArray(list) {
    const arr = list.slice();
    for (let i = arr.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [arr[i], arr[j]] = [arr[j], arr[i]];
    }
    return arr;
  }

  function pickRandom(list) {
    return list[Math.floor(Math.random() * list.length)];
  }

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

  async function decodeAudioEnvelope(audioUrl) {
    if (!audioUrl) return { peaks: null, duration: 0 };
    try {
      const res = await fetch(audioUrl);
      if (!res.ok) return { peaks: null, duration: 0 };
      const arrBuf = await res.arrayBuffer();
      const AudioCtx = global.AudioContext || global.webkitAudioContext;
      if (!AudioCtx) return { peaks: null, duration: 0 };
      const offlineCtx = new AudioCtx();
      const decoded = await offlineCtx.decodeAudioData(arrBuf);
      if (offlineCtx.close) offlineCtx.close().catch(() => {});

      const duration = decoded.duration || 0;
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
      return { peaks, duration };
    } catch (_) {
      return { peaks: null, duration: 0 };
    }
  }

  function createRiveController(canvas, riveUrl, stateMachineName) {
    let riveInstance = null;
    let currentSmName = null;
    let visemeInputs = [];
    let visemesBoolInput = null;
    let currentWeights = [];
    let allInputs = [];
    let closeGuardTimer = null;

    function applyVisemeWeights(weightsArray) {
      for (let i = 0; i < visemeInputs.length; i++) {
        const val = Math.max(0, Math.min(100, Math.round(weightsArray[i] || 0)));
        currentWeights[i] = val;
        visemeInputs[i].value = val;
      }
    }

    function closeMouthCompletely(fireReset) {
      if (visemeInputs.length > 0) {
        const closedWeights = new Array(visemeInputs.length).fill(0);
        closedWeights[0] = 100;
        applyVisemeWeights(closedWeights);
      }
      if (visemesBoolInput) {
        visemesBoolInput.value = false;
      }
      if (fireReset && riveInstance && currentSmName && global.rive) {
        try {
          const resetInp = allInputs.find(
            i => i.name === 'reset_trig' && i.type === global.rive.StateMachineInputType.Trigger
          );
          if (resetInp) resetInp.fire();
        } catch (_) {}
      }
    }

    function scheduleMouthCloseBurst(shouldStayClosedFn) {
      closeMouthCompletely(true);
      if (closeGuardTimer) clearTimeout(closeGuardTimer);
      closeGuardTimer = setTimeout(() => {
        if (!shouldStayClosedFn || shouldStayClosedFn()) {
          closeMouthCompletely(true);
        }
      }, 90);
    }

    function wakeBodyIdle(forceReset) {
      if (!riveInstance || !currentSmName) return;
      try {
        if (canvas && canvas.clientWidth > 0 && canvas.clientHeight > 0) {
          riveInstance.resizeDrawingSurfaceToCanvas();
        }
        const idleInp = allInputs.find(i => i.name === 'idle_num');
        if (idleInp) {
          idleInp.value = 100;
        }
        if (typeof riveInstance.play === 'function') {
          riveInstance.play(currentSmName);
        }
        if (forceReset && global.rive) {
          const resetInp = allInputs.find(
            i => i.name === 'reset_trig' && i.type === global.rive.StateMachineInputType.Trigger
          );
          if (resetInp) resetInp.fire();
        }
      } catch (_) {}
    }

    function triggerReaction(isCorrect) {
      if (!riveInstance || !currentSmName || !global.rive) return;
      try {
        const TriggerType = global.rive.StateMachineInputType.Trigger;
        const NumberType = global.rive.StateMachineInputType.Number;

        const resetInp = allInputs.find(i => i.name === 'reset_trig' && i.type === TriggerType);
        if (resetInp) resetInp.fire();

        if (isCorrect) {
          const correctNum = allInputs.find(i => i.name === 'correct_num' && i.type === NumberType);
          if (correctNum) {
            correctNum.value = 100;
          }
          const correctTrig = allInputs.find(i => i.name === 'correct_trig' && i.type === TriggerType);
          if (correctTrig) correctTrig.fire();
        } else {
          const incorrectNum = allInputs.find(i => i.name === 'incorrect_num' && i.type === NumberType);
          if (incorrectNum) {
            incorrectNum.value = 100;
          }
          const incorrectTrig = allInputs.find(i => i.name === 'incorrect_trig' && i.type === TriggerType);
          if (incorrectTrig) incorrectTrig.fire();
        }
      } catch (_) {}
    }

    function updateLipSyncFrame(currentTime, envelopeSamples) {
      if (visemeInputs.length === 0) return;

      let energy = 0;
      if (envelopeSamples && envelopeSamples.length > 0) {
        const idx = Math.min(
          envelopeSamples.length - 1,
          Math.max(0, Math.floor(currentTime * ENVELOPE_RATE))
        );
        energy = envelopeSamples[idx];
      } else {
        energy = Math.abs(Math.sin(currentTime * 7.5)) * Math.abs(Math.cos(currentTime * 2.2));
      }

      const threshold = 0.06;
      if (energy < threshold) {
        closeMouthCompletely(false);
      } else {
        if (visemesBoolInput) visemesBoolInput.value = true;
        const openness = Math.min(100, Math.max(35, ((energy - threshold) / (1 - threshold)) * 100));
        const activeIdx = visemeInputs.length > 1
          ? 1 + (Math.floor(currentTime * 11) % (visemeInputs.length - 1))
          : 0;

        const nextWeights = new Array(visemeInputs.length).fill(0);
        for (let i = 0; i < visemeInputs.length; i++) {
          const target = i === activeIdx ? openness : 0;
          nextWeights[i] = currentWeights[i] + (target - currentWeights[i]) * 0.68;
        }
        if (visemeInputs.length > 1) {
          nextWeights[0] = Math.max(0, (100 - openness) * 0.2);
        }
        applyVisemeWeights(nextWeights);
      }
    }

    function bindStateMachine(inst) {
      visemeInputs = [];
      visemesBoolInput = null;
      currentSmName = null;
      allInputs = [];

      const smNames = inst.stateMachineNames || [];
      if (smNames.length > 0) {
        const smName = smNames.includes(stateMachineName)
          ? stateMachineName
          : (smNames.includes('character_statemachine') ? 'character_statemachine' : smNames[0]);
        currentSmName = smName;
        allInputs = inst.stateMachineInputs(smName) || [];
        allInputs.forEach((inp) => {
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
      closeMouthCompletely(true);
    }

    async function init(onReady) {
      if (!riveUrl || !global.rive) return;

      const handleLoad = () => {
        riveInstance.resizeDrawingSurfaceToCanvas();
        bindStateMachine(riveInstance);
        if (onReady) onReady();
      };

      try {
        const res = await fetch(riveUrl);
        if (!res.ok) throw new Error('Rive fetch failed');
        const buffer = await res.arrayBuffer();

        riveInstance = new global.rive.Rive({
          buffer,
          canvas,
          autoplay: true,
          stateMachines: stateMachineName,
          layout: new global.rive.Layout({
            fit: global.rive.Fit.Contain,
            alignment: global.rive.Alignment.BottomCenter
          }),
          onLoad: handleLoad
        });
      } catch (_) {
        riveInstance = new global.rive.Rive({
          src: riveUrl,
          canvas,
          autoplay: true,
          stateMachines: stateMachineName,
          layout: new global.rive.Layout({
            fit: global.rive.Fit.Contain,
            alignment: global.rive.Alignment.BottomCenter
          }),
          onLoad: handleLoad
        });
      }

      // Canva Website 切到第 2 頁時，畫布從隱藏/0x0 變為可視，自動重新喚醒身體動作
      if ('ResizeObserver' in global && canvas) {
        let wasHidden = canvas.clientWidth === 0 || canvas.clientHeight === 0;
        const ro = new ResizeObserver(() => {
          const isVisibleNow = canvas.clientWidth > 0 && canvas.clientHeight > 0;
          if (isVisibleNow) {
            if (riveInstance) riveInstance.resizeDrawingSurfaceToCanvas();
            if (wasHidden) {
              wakeBodyIdle(true);
            }
          }
          wasHidden = !isVisibleNow;
        });
        ro.observe(canvas);
      }

      if ('IntersectionObserver' in global && canvas) {
        let wasOutOfView = false;
        const io = new IntersectionObserver((entries) => {
          const entry = entries[0];
          if (!entry) return;
          if (entry.isIntersecting) {
            if (wasOutOfView) {
              wakeBodyIdle(true);
            }
            wasOutOfView = false;
          } else {
            wasOutOfView = true;
          }
        }, { threshold: 0.1 });
        io.observe(canvas);
      }

      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'visible') {
          wakeBodyIdle(false);
        }
      });
    }

    function resize() {
      if (riveInstance) {
        riveInstance.resizeDrawingSurfaceToCanvas();
      }
    }

    return {
      init,
      wakeBodyIdle,
      resize,
      closeMouthCompletely,
      scheduleMouthCloseBurst,
      updateLipSyncFrame,
      triggerReaction
    };
  }

  /* =========================================================
     模式 A：原本的朗讀與字幕播放器（保留原有功能 + 停留時間追蹤）
     ========================================================= */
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

  function createVoicePlayer(options) {
    const container = typeof options.container === 'string'
      ? document.querySelector(options.container)
      : options.container;

    if (!container) return null;

    createAnalyticsTracker(options.gasUrl, options.pageId, container);

    const audioUrl = options.audioUrl;
    const riveUrl = options.riveUrl;
    const vttUrl = options.vttUrl;
    const stateMachineName = options.stateMachine || 'character_statemachine';

    const ui = buildPlayerDOM(container);
    const riveCtrl = createRiveController(ui.canvas, riveUrl, stateMachineName);

    let rafId = null;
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

    function startLipSyncLoop() {
      if (rafId) cancelAnimationFrame(rafId);

      function frame() {
        updateProgressUI();

        const isPlaying = !audio.paused && !audio.ended && !isDragging;
        if (!isPlaying) {
          riveCtrl.closeMouthCompletely(false);
          rafId = requestAnimationFrame(frame);
          return;
        }

        riveCtrl.updateLipSyncFrame(audio.currentTime, envelopeSamples);
        rafId = requestAnimationFrame(frame);
      }

      rafId = requestAnimationFrame(frame);
    }

    async function togglePlayPause() {
      if (audio.paused || audio.ended) {
        if (audio.ended) audio.currentTime = 0;
        riveCtrl.wakeBodyIdle(true);
        try {
          await audio.play();
        } catch (err) {
          console.error('播放失敗：', err);
        }
      } else {
        audio.pause();
        riveCtrl.scheduleMouthCloseBurst(() => audio.paused || audio.ended || isDragging);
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
      riveCtrl.closeMouthCompletely(true);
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

    global.addEventListener('resize', () => riveCtrl.resize());

    audio.addEventListener('loadedmetadata', updateProgressUI);
    audio.addEventListener('durationchange', updateProgressUI);
    audio.addEventListener('play', updatePlayButtonUI);
    audio.addEventListener('pause', () => {
      updatePlayButtonUI();
      riveCtrl.scheduleMouthCloseBurst(() => audio.paused || audio.ended || isDragging);
    });
    audio.addEventListener('ended', () => {
      updatePlayButtonUI();
      updateProgressUI();
      riveCtrl.scheduleMouthCloseBurst(() => audio.paused || audio.ended || isDragging);
    });

    loadVttCaptions();
    decodeAudioEnvelope(audioUrl).then(({ peaks, duration }) => {
      envelopeSamples = peaks;
      audioBufferDuration = duration;
      updateProgressUI();
    });
    riveCtrl.init(startLipSyncLoop);
    updateProgressUI();

    return {
      audio,
      play: togglePlayPause,
      toggleCaptions
    };
  }

  /* =========================================================
     模式 B：1920x1080 透明題庫模式（每題一頁、共4題、各25分 + 分數回傳）
     ========================================================= */
  function generateQuizQuestions() {
    const selectedTF = pickRandom(QUIZ_BANK.trueFalse);
    const selectedMCs = shuffleArray(QUIZ_BANK.multipleChoice).slice(0, 2).map((q) => ({
      ...q,
      shuffledOptions: shuffleArray(q.options)
    }));
    const rawMatch = pickRandom(QUIZ_BANK.matching);
    const selectedMatch = {
      ...rawMatch,
      shuffledRightOptions: shuffleArray(rawMatch.rightOptions)
    };

    return [
      selectedTF,
      selectedMCs[0],
      selectedMCs[1],
      selectedMatch
    ];
  }

  function createQuizPlayer(options) {
    const container = typeof options.container === 'string'
      ? document.querySelector(options.container)
      : options.container;

    if (!container) return null;

    const tracker = createAnalyticsTracker(options.gasUrl, options.pageId, container);

    document.documentElement.classList.add('rvp-quiz-html');
    document.body.classList.add('rvp-quiz-body');

    const riveUrl = options.riveUrl;
    const stateMachineName = options.stateMachine || 'character_statemachine';

    container.innerHTML = `
      <div class="rvp-quiz-stage">
        <div class="rvp-quiz-card" id="rvpQuizCard"></div>
        <div class="rvp-quiz-character-box">
          <canvas class="rvp-canvas" width="340" height="360"></canvas>
        </div>
      </div>
    `;

    const cardEl = container.querySelector('#rvpQuizCard');
    const canvasEl = container.querySelector('.rvp-canvas');
    const riveCtrl = createRiveController(canvasEl, riveUrl, stateMachineName);

    const feedbackAudio = new Audio();
    feedbackAudio.preload = 'auto';
    feedbackAudio.volume = 1.0;

    const envelopeCache = new Map();
    let activeEnvelope = null;
    let rafId = null;

    let questions = generateQuizQuestions();
    let currentIndex = 0;
    let score = 0;
    let answeredCurrent = false;

    async function getEnvelope(url) {
      if (envelopeCache.has(url)) return envelopeCache.get(url);
      const { peaks } = await decodeAudioEnvelope(url);
      envelopeCache.set(url, peaks);
      return peaks;
    }

    function startQuizLipSyncLoop() {
      if (rafId) cancelAnimationFrame(rafId);

      function frame() {
        const isPlaying = !feedbackAudio.paused && !feedbackAudio.ended;
        if (!isPlaying) {
          riveCtrl.closeMouthCompletely(false);
        } else {
          riveCtrl.updateLipSyncFrame(feedbackAudio.currentTime, activeEnvelope);
        }
        rafId = requestAnimationFrame(frame);
      }

      rafId = requestAnimationFrame(frame);
    }

    async function playFeedbackReaction(isCorrect) {
      const pool = isCorrect ? QUIZ_AUDIO.correct : QUIZ_AUDIO.wrong;
      const chosenUrl = pickRandom(pool);

      feedbackAudio.pause();
      feedbackAudio.currentTime = 0;
      activeEnvelope = await getEnvelope(chosenUrl);

      riveCtrl.triggerReaction(isCorrect);

      feedbackAudio.src = chosenUrl;
      try {
        await feedbackAudio.play();
      } catch (err) {
        console.error('回饋音效播放失敗：', err);
      }
    }

    feedbackAudio.addEventListener('ended', () => {
      riveCtrl.scheduleMouthCloseBurst(() => feedbackAudio.paused || feedbackAudio.ended);
    });

    function renderQuestion() {
      answeredCurrent = false;
      const q = questions[currentIndex];
      const total = questions.length;
      const typeLabel = q.type === 'tf' ? '是非題' : (q.type === 'mc' ? '選擇題' : '配合題');

      let bodyHtml = '';

      if (q.type === 'tf') {
        bodyHtml = `
          <div class="rvp-quiz-tf-grid">
            <button type="button" class="rvp-quiz-opt-btn" data-val="true">⭕ 是（正確）</button>
            <button type="button" class="rvp-quiz-opt-btn" data-val="false">❌ 非（錯誤）</button>
          </div>
        `;
      } else if (q.type === 'mc') {
        const optsHtml = q.shuffledOptions.map((opt) => `
          <button type="button" class="rvp-quiz-opt-btn" data-val="${opt.id}">
            ${opt.text}
          </button>
        `).join('');
        bodyHtml = `<div class="rvp-quiz-options">${optsHtml}</div>`;
      } else if (q.type === 'match') {
        const selectOpts = q.shuffledRightOptions.map((ro) =>
          `<option value="${ro.key}">${ro.text}</option>`
        ).join('');

        const rowsHtml = q.leftItems.map((item) => `
          <div class="rvp-quiz-match-row" data-left-id="${item.id}">
            <span>${item.label}</span>
            <select class="rvp-quiz-select" data-left-id="${item.id}">
              <option value="">-- 請選擇對應說明 --</option>
              ${selectOpts}
            </select>
          </div>
        `).join('');

        bodyHtml = `
          <div class="rvp-quiz-match-list">${rowsHtml}</div>
          <div class="rvp-quiz-footer" id="rvpMatchSubmitWrap">
            <button type="button" class="rvp-quiz-action-btn" id="rvpMatchSubmitBtn">確認送出配對</button>
          </div>
        `;
      }

      cardEl.innerHTML = `
        <div class="rvp-quiz-topbar">
          <span class="rvp-quiz-badge">${typeLabel}（25 分）</span>
          <span class="rvp-quiz-progress">第 ${currentIndex + 1} / ${total} 題</span>
        </div>
        <h2 class="rvp-quiz-question">${q.question}</h2>
        ${bodyHtml}
        <div id="rvpFeedbackArea"></div>
        <div class="rvp-quiz-footer" id="rvpNextWrap" style="display: none;">
          <button type="button" class="rvp-quiz-action-btn" id="rvpNextBtn">
            ${currentIndex < total - 1 ? '下一題 ➔' : '查看最終得分 ➔'}
          </button>
        </div>
      `;

      const nextBtn = cardEl.querySelector('#rvpNextBtn');
      if (nextBtn) {
        nextBtn.addEventListener('click', () => {
          if (currentIndex < questions.length - 1) {
            currentIndex += 1;
            renderQuestion();
          } else {
            renderFinalScore();
          }
        });
      }

      if (q.type === 'tf') {
        cardEl.querySelectorAll('.rvp-quiz-opt-btn').forEach((btn) => {
          btn.addEventListener('click', () => {
            if (answeredCurrent) return;
            answeredCurrent = true;
            const userVal = btn.dataset.val === 'true';
            const isCorrect = userVal === q.answer;
            if (isCorrect) score += 25;

            cardEl.querySelectorAll('.rvp-quiz-opt-btn').forEach((b) => {
              b.disabled = true;
              const bVal = b.dataset.val === 'true';
              if (bVal === q.answer) b.classList.add('correct');
              else if (b === btn && !isCorrect) b.classList.add('wrong');
            });

            showFeedback(isCorrect, q.explanation);
          });
        });
      } else if (q.type === 'mc') {
        cardEl.querySelectorAll('.rvp-quiz-opt-btn').forEach((btn) => {
          btn.addEventListener('click', () => {
            if (answeredCurrent) return;
            answeredCurrent = true;
            const chosenId = btn.dataset.val;
            const isCorrect = chosenId === q.answer;
            if (isCorrect) score += 25;

            cardEl.querySelectorAll('.rvp-quiz-opt-btn').forEach((b) => {
              b.disabled = true;
              if (b.dataset.val === q.answer) b.classList.add('correct');
              else if (b === btn && !isCorrect) b.classList.add('wrong');
            });

            showFeedback(isCorrect, q.explanation);
          });
        });
      } else if (q.type === 'match') {
        const submitBtn = cardEl.querySelector('#rvpMatchSubmitBtn');
        submitBtn.addEventListener('click', () => {
          if (answeredCurrent) return;
          const selects = Array.from(cardEl.querySelectorAll('.rvp-quiz-select'));
          const allSelected = selects.every(s => s.value !== '');
          if (!allSelected) {
            const fb = cardEl.querySelector('#rvpFeedbackArea');
            fb.innerHTML = `<div class="rvp-quiz-feedback wrong">請先完成所有項目的配對選擇再送出！</div>`;
            return;
          }

          answeredCurrent = true;
          let allCorrect = true;

          q.leftItems.forEach((item) => {
            const row = cardEl.querySelector(`.rvp-quiz-match-row[data-left-id="${item.id}"]`);
            const sel = cardEl.querySelector(`.rvp-quiz-select[data-left-id="${item.id}"]`);
            sel.disabled = true;
            if (sel.value === item.answerKey) {
              row.classList.add('correct');
            } else {
              row.classList.add('wrong');
              allCorrect = false;
            }
          });

          if (allCorrect) score += 25;
          const submitWrap = cardEl.querySelector('#rvpMatchSubmitWrap');
          if (submitWrap) submitWrap.style.display = 'none';

          showFeedback(allCorrect, q.explanation);
        });
      }
    }

    function showFeedback(isCorrect, explanation) {
      const fbArea = cardEl.querySelector('#rvpFeedbackArea');
      fbArea.innerHTML = `
        <div class="rvp-quiz-feedback ${isCorrect ? 'correct' : 'wrong'}">
          <strong>${isCorrect ? '🎉 答對了！（+25 分）' : '💡 再想一下喔！'}</strong><br />
          ${explanation}
        </div>
      `;

      const nextWrap = cardEl.querySelector('#rvpNextWrap');
      if (nextWrap) nextWrap.style.display = 'flex';

      playFeedbackReaction(isCorrect);
    }

    function renderFinalScore() {
      const correctCount = Math.round(score / 25);
      tracker.sendQuizScore(score, correctCount);

      cardEl.innerHTML = `
        <div class="rvp-quiz-result">
          <div class="rvp-quiz-result-title">AI 倫理隨堂測驗完成！</div>
          <div class="rvp-quiz-result-score">${score} 分</div>
          <div class="rvp-quiz-result-detail">
            共 ${questions.length} 題，答對 ${correctCount} 題（每題 25 分，滿分 100 分）
          </div>
          <button type="button" class="rvp-quiz-action-btn" id="rvpRestartQuizBtn">
            重新抽題測驗 ↻
          </button>
        </div>
      `;

      cardEl.querySelector('#rvpRestartQuizBtn').addEventListener('click', () => {
        questions = generateQuizQuestions();
        currentIndex = 0;
        score = 0;
        renderQuestion();
      });
    }

    [...QUIZ_AUDIO.correct, ...QUIZ_AUDIO.wrong].forEach((url) => {
      getEnvelope(url);
    });

    riveCtrl.init(() => {
      startQuizLipSyncLoop();
    });
    renderQuestion();

    return {
      restart: () => {
        questions = generateQuizQuestions();
        currentIndex = 0;
        score = 0;
        renderQuestion();
      }
    };
  }

  function createPlayer(options) {
    const container = typeof options.container === 'string'
      ? document.querySelector(options.container)
      : options.container;

    if (!container) return null;

    if (options.quizMode || container.dataset.quizMode === 'true') {
      return createQuizPlayer(options);
    }
    return createVoicePlayer(options);
  }

  function autoInit() {
    document.querySelectorAll('[data-rive-url]').forEach((el) => {
      if (el.dataset.rvpInitialized) return;
      const isQuiz = el.dataset.quizMode === 'true';
      const hasAudio = Boolean(el.dataset.audioUrl);
      if (!isQuiz && !hasAudio) return;

      el.dataset.rvpInitialized = '1';
      createPlayer({
        container: el,
        riveUrl: el.dataset.riveUrl,
        audioUrl: el.dataset.audioUrl || '',
        vttUrl: el.dataset.vttUrl || '',
        stateMachine: el.dataset.stateMachine || 'character_statemachine',
        quizMode: isQuiz,
        pageId: el.dataset.pageId || '',
        gasUrl: el.dataset.gasUrl || ''
      });
    });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', autoInit);
  } else {
    autoInit();
  }

  global.RiveVoicePlayer = { version: RVP_VERSION, create: createPlayer, init: autoInit };
})(window);
