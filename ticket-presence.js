(() => {
  const libraryBase = document.currentScript.src;
  const libraries = name => new URL(name, libraryBase).href;
  const idleMs = 60_000;
  const absenceMs = 4_000;
  let model;
  let currentUtterance;
  const synthesis = window.speechSynthesis;
  const isWhale = /\bWhale\b/i.test(navigator.userAgent);

  function stopVoice() {
    currentUtterance = null;
    synthesis?.cancel();
  }

  function speak(text) {
    const status = document.getElementById('voice-status');
    stopVoice();
    status.textContent = '';
    const unavailable = '브라우저에서 한국어 안내 음성을 재생할 수 없어요.';
    if (!synthesis || !window.SpeechSynthesisUtterance) {
      status.textContent = unavailable;
      return;
    }

    const korean = synthesis.getVoices().filter(voice => /^ko(?:[-_]|$)/i.test(voice.lang));
    const preferred = isWhale
      ? korean.find(voice => /whale|naver|웨일|네이버/i.test(voice.name))
      : korean.find(voice => /google/i.test(voice.name));
    const utterance = new SpeechSynthesisUtterance(text);
    const voice = preferred || korean.find(voice => voice.default) || korean[0];
    utterance.lang = 'ko-KR';
    if (voice) utterance.voice = voice;
    utterance.rate = 0.92;
    utterance.pitch = 1.02;
    utterance.onstart = () => {
      if (currentUtterance === utterance) status.textContent = '';
    };
    utterance.onerror = event => {
      if (currentUtterance === utterance && !['canceled', 'interrupted'].includes(event.error)) {
        status.textContent = unavailable;
      }
    };
    currentUtterance = utterance;
    try { synthesis.speak(utterance); }
    catch { status.textContent = unavailable; }
  }


  function loadScript(name) {
    return new Promise((resolve, reject) => {
      const script = document.createElement('script');
      script.src = libraries(name);
      script.onload = resolve;
      script.onerror = () => { script.remove(); reject(new Error('사람 감지 파일을 불러올 수 없어요.')); };
      document.head.append(script);
    });
  }

  function loadModel() {
    if (!model) model = (async () => {
      if (!window.tf) await loadScript('ticket-tf.js');
      if (!window.cocoSsd) await loadScript('ticket-coco.js');
      await window.tf.ready();
      return window.cocoSsd.load({ base: 'lite_mobilenet_v2' });
    })().catch(error => { model = null; throw error; });
    return model;
  }

  async function monitor(video, signal, { onArrival, onIdle, onError, getLastInteraction }) {
    const detector = await loadModel();
    if (signal.aborted) return;

    const frame = document.createElement('canvas');
    const context = frame.getContext('2d');
    const start = performance.now();
    let lastSeen = start;
    let lastInteraction = getLastInteraction();
    let present = false;
    let standby = false;
    let sightings = 0;
    let timer;
    let wakeLock;

    const keepScreenOn = async () => {
      if (signal.aborted || document.hidden || (wakeLock && !wakeLock.released)) return;
      try {
        const lock = await navigator.wakeLock?.request('screen');
        if (signal.aborted) await lock?.release();
        else wakeLock = lock;
      } catch { /* The camera can still operate while the screen stays active. */ }
    };
    document.addEventListener('visibilitychange', keepScreenOn, { signal });
    void keepScreenOn();

    signal.addEventListener('abort', () => {
      clearTimeout(timer);
      void wakeLock?.release().catch(() => {});
    }, { once: true });

    async function check() {
      try {
        if (video.readyState >= 2 && !document.hidden) {
          const scale = Math.min(1, 360 / Math.max(video.videoWidth, video.videoHeight));
          frame.width = Math.round(video.videoWidth * scale);
          frame.height = Math.round(video.videoHeight * scale);
          context.drawImage(video, 0, 0, frame.width, frame.height);
          const predictions = await detector.detect(frame, 10, 0.55);
          if (signal.aborted) return;
          const now = performance.now();
          const interaction = getLastInteraction();
          if (interaction > lastInteraction) {
            lastInteraction = interaction;
            standby = false;
          }
          if (predictions.some(item => item.class === 'person')) {
            lastSeen = now;
            if (++sightings >= 2 && !present) {
              present = true;
              standby = false;
              onArrival();
            }
          } else {
            sightings = 0;
            if (now - lastSeen >= absenceMs) present = false;
            if (now - Math.max(lastSeen, lastInteraction) >= idleMs && !standby) {
              standby = onIdle() !== false;
            }
          }
        }
      } catch {
        if (!signal.aborted) onError();
        return;
      }
      if (!signal.aborted) timer = setTimeout(check, 900);
    }
    void check();
  }

  window.ticketPresence = { monitor, speak, stopVoice };
})();
