(() => {
  const libraryBase = document.currentScript.src;
  const libraries = name => new URL(name, libraryBase).href;
  const idleMs = 60_000;
  const absenceMs = 4_000;
  let model;
  let voice;
  const synthesis = window.speechSynthesis;

  function updateVoice() {
    const korean = synthesis.getVoices().filter(item => /^ko(?:-|$)/i.test(item.lang));
    voice = korean.find(item => /google/i.test(item.name)) || korean[0];
  }

  if (synthesis) {
    updateVoice();
    synthesis.addEventListener('voiceschanged', updateVoice);
  }

  function speak(text) {
    if (!synthesis) return;
    updateVoice();
    synthesis.cancel();
    const utterance = new SpeechSynthesisUtterance(text);
    utterance.lang = 'ko-KR';
    if (voice) utterance.voice = voice;
    utterance.rate = 0.92;
    utterance.pitch = 1.02;
    synthesis.speak(utterance);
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

  window.ticketPresence = { monitor, speak, stopVoice: () => synthesis?.cancel() };
})();
