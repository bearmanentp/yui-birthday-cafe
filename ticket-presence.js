(() => {
  const libraryBase = document.currentScript.src;
  const libraries = name => new URL(name, libraryBase).href;
  const idleMs = 60_000;
  const absenceMs = 4_000;
  let model;
  let voice;
  const synthesis = window.speechSynthesis;
  const buffers = new Map();
  let audioContext;
  let playing;
  let voiceTimer;
  let announcement = 0;

  function updateVoice() {
    const korean = synthesis.getVoices().filter(item => /^ko(?:-|$)/i.test(item.lang));
    voice = korean.find(item => /google/i.test(item.name)) || korean[0];
  }

  if (synthesis) {
    updateVoice();
    synthesis.addEventListener('voiceschanged', updateVoice);
  }

  function loadClip(name) {
    const url = libraries('assets/ticket-voice/' + name + '.wav');
    if (!buffers.has(name)) buffers.set(name, fetch(url).then(response => {
      if (!response.ok) throw new Error('안내 음성을 불러올 수 없어요.');
      return response.arrayBuffer();
    }).then(bytes => audioContext.decodeAudioData(bytes)).catch(error => {
      buffers.delete(name);
      throw error;
    }));
    return buffers.get(name);
  }

  function unlockAudio() {
    const AudioContext = window.AudioContext || window.webkitAudioContext;
    if (!AudioContext) return;
    try {
      audioContext ||= new AudioContext();
      void audioContext.resume().catch(() => {});
      void Promise.allSettled(['greeting', 'issue', 'enter', 'exit'].map(loadClip));
    } catch { /* Audio elements are available as a fallback. */ }
  }

  async function playClip(name, version) {
    if (audioContext) {
      try {
        const buffer = await loadClip(name);
        if (version !== announcement) return;
        if (audioContext.state === 'running') {
          const source = audioContext.createBufferSource();
          source.buffer = buffer;
          source.connect(audioContext.destination);
          source.start();
          const stop = () => source.stop();
          playing = stop;
          source.onended = () => {
            source.disconnect();
            if (playing === stop) playing = null;
          };
          return;
        }
      } catch { /* Try an audio element if Web Audio is unavailable. */ }
    }
    if (version !== announcement) return;
    const audio = new Audio(libraries('assets/ticket-voice/' + name + '.wav'));
    playing = () => audio.pause();
    await audio.play();
  }

  function stopVoice() {
    announcement += 1;
    clearTimeout(voiceTimer);
    synthesis?.cancel();
    playing?.();
    playing = null;
  }

  function speak(name, text) {
    stopVoice();
    const version = announcement;
    let usingClip = false;
    const fallback = () => {
      if (version !== announcement || usingClip) return;
      usingClip = true;
      clearTimeout(voiceTimer);
      synthesis?.cancel();
      void playClip(name, version).catch(() => {});
    };
    if (!synthesis || !window.SpeechSynthesisUtterance) { fallback(); return; }
    updateVoice();
    if (!voice) { fallback(); return; }
    const utterance = new SpeechSynthesisUtterance(text);
    utterance.lang = 'ko-KR';
    if (voice) utterance.voice = voice;
    utterance.rate = 0.92;
    utterance.pitch = 1.02;
    utterance.onstart = () => { if (version === announcement) clearTimeout(voiceTimer); };
    utterance.onerror = fallback;
    voiceTimer = setTimeout(fallback, 1800);
    try { synthesis.speak(utterance); } catch { fallback(); }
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

  window.ticketPresence = { monitor, speak, stopVoice, unlockAudio };
})();
