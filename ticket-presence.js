(() => {
  const libraryBase = document.currentScript.src;
  const libraries = name => new URL(name, libraryBase).href;
  const idleMs = 60_000;
  const absenceMs = 4_000;
  let model;
  let currentUtterance;
  let startTimer;
  let voiceRequest = 0;
  const synthesis = window.speechSynthesis;
  const isWhale = /\bWhale\b/i.test(navigator.userAgent);
  const isAndroid = /\bAndroid\b/i.test(navigator.userAgent);
  const voiceKey = 'yui-ticket-desk-korean-voice';
  const voiceChoice = document.getElementById('voice-choice');
  const voiceId = voice => voice.voiceURI || voice.name;
  const koreanVoices = () => (synthesis?.getVoices() || []).filter(voice => /^ko(?:[-_]|$)/i.test(voice.lang));

  function refreshVoices() {
    const selected = localStorage.getItem(voiceKey) || '';
    const options = koreanVoices().map(voice => new Option(voice.name, voiceId(voice)));
    voiceChoice.replaceChildren(new Option('기기 기본 음성', ''), ...options);
    if (options.some(option => option.value === selected)) voiceChoice.value = selected;
  }
  synthesis?.addEventListener('voiceschanged', refreshVoices);
  voiceChoice.addEventListener('change', () => localStorage.setItem(voiceKey, voiceChoice.value));

  function stopVoice() {
    voiceRequest += 1;
    clearTimeout(startTimer);
    const wasActive = Boolean(currentUtterance);
    currentUtterance = null;
    if (wasActive) synthesis.cancel();
  }

  function speak(text, test = false) {
    const status = document.getElementById('voice-status');
    stopVoice();
    status.textContent = '';
    const unavailable = '브라우저에서 한국어 안내 음성을 재생할 수 없어요.';
    if (!synthesis || !window.SpeechSynthesisUtterance) {
      status.textContent = unavailable;
      return;
    }

    const korean = koreanVoices();
    const selected = korean.find(voice => voiceId(voice) === localStorage.getItem(voiceKey));
    const preferred = isWhale
      ? korean.find(voice => /whale|naver|웨일|네이버/i.test(voice.name))
      : korean.find(voice => /google/i.test(voice.name));
    const samsung = korean.find(voice => /samsung|삼성/i.test(voice.name + ' ' + voiceId(voice)));
    const defaultVoice = korean.find(voice => voice.default) || korean[0];
    const candidates = isAndroid && isWhale
      ? [samsung, null, defaultVoice, preferred, ...korean]
      : [preferred, defaultVoice, ...korean, null];
    const voices = [...new Set((test ? [selected || null] : [selected, ...candidates]).filter(voice => voice !== undefined))];
    const request = voiceRequest;
    let failure = '재생 신호 없음';

    function tryVoice(index) {
      if (request !== voiceRequest) return;
      if (index >= voices.length) {
        currentUtterance = null;
        status.textContent = test ? unavailable + ' (' + failure + ')' : unavailable;
        return;
      }
      const utterance = new SpeechSynthesisUtterance(text);
      const voice = voices[index];
      utterance.lang = voice?.lang.replace('_', '-') || 'ko-KR';
      if (voice) utterance.voice = voice;
      utterance.volume = 1;
      utterance.rate = 0.92;
      utterance.pitch = 1.02;
      let startedAt;
      const retry = () => {
        if (currentUtterance !== utterance) return;
        clearTimeout(startTimer);
        currentUtterance = null;
        synthesis.cancel();
        tryVoice(index + 1);
      };
      utterance.onstart = () => {
        if (currentUtterance !== utterance) return;
        clearTimeout(startTimer);
        startedAt = performance.now();
        if (test) status.textContent = '음성 재생 시작 · ' + (voice?.name || '기기 기본 음성');
      };
      utterance.onend = () => {
        if (currentUtterance !== utterance) return;
        clearTimeout(startTimer);
        if (startedAt === undefined || performance.now() - startedAt < 250) retry();
        else {
          currentUtterance = null;
          if (test) status.textContent = '브라우저 재생 완료 · ' + (voice?.name || '기기 기본 음성');
        }
      };
      utterance.onerror = event => {
        failure = event.error || '재생 오류';
        if (event.error === 'not-allowed' && currentUtterance === utterance) {
          clearTimeout(startTimer);
          currentUtterance = null;
          status.textContent = '화면을 눌러 안내 음성을 다시 테스트해 주세요.';
          return;
        }
        retry();
      };
      currentUtterance = utterance;
      startTimer = setTimeout(retry, 2400);
      try {
        if (synthesis.paused) synthesis.resume();
        synthesis.speak(utterance);
      } catch { retry(); }
    }

    tryVoice(0);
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

  window.ticketPresence = { monitor, refreshVoices, speak, stopVoice };
})();
