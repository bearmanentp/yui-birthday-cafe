(() => {
  const libraryBase = document.currentScript.src;
  const libraries = name => new URL(name, libraryBase).href;
  const idleMs = 60_000;
  const absenceMs = 4_000;
  const dwellMs = 650;
  const sampleIntervalMs = 240;
  const maxDetectionGapMs = 2_000;
  const maxSidewaysMovement = 0.045;
  const maxVerticalMovement = 0.10;
  let model;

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
    let visitor;
    let frameUnavailableSince;
    let timer;
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) return;
      if (video.paused && video.srcObject?.active) void video.play().catch(onError);
    }, { signal });

    signal.addEventListener('abort', () => {
      clearTimeout(timer);
    }, { once: true });

    async function check() {
      const sampledAt = performance.now();
      try {
        if (!document.hidden && (video.paused || video.readyState < 2)) {
          frameUnavailableSince ??= performance.now();
          if (performance.now() - frameUnavailableSince >= 5000) {
            onError();
            return;
          }
        } else if (!document.hidden) {
          frameUnavailableSince = undefined;
          const scale = Math.min(1, 360 / Math.max(video.videoWidth, video.videoHeight));
          frame.width = Math.round(video.videoWidth * scale);
          frame.height = Math.round(video.videoHeight * scale);
          context.drawImage(video, 0, 0, frame.width, frame.height);
          const predictions = await detector.detect(frame, 10, 0.36);
          if (signal.aborted) return;
          const now = performance.now();
          const interaction = getLastInteraction();
          if (interaction > lastInteraction) {
            lastInteraction = interaction;
            standby = false;
          }
          const nearby = predictions.filter(({ class: label, bbox: [x, , width, height] }) => {
            if (label !== 'person') return false;
            const center = (x + width / 2) / frame.width;
            return center >= 0.30 && center <= 0.70 &&
              (height / frame.height >= 0.36 || width / frame.width >= 0.30);
          }).map(({ bbox: [x, y, width, height] }) => ({
            x: (x + width / 2) / frame.width,
            y: (y + height / 2) / frame.height
          }));

          if (visitor && sampledAt - visitor.last > maxDetectionGapMs) visitor = undefined;
          const match = visitor && nearby.find(({ x, y }) =>
            Math.abs(x - visitor.x) <= maxSidewaysMovement && Math.abs(y - visitor.y) <= maxVerticalMovement
          );
          if (match) {
            visitor.last = sampledAt;
            if (sampledAt - visitor.since >= dwellMs) {
              lastSeen = now;
              if (!present) {
                present = true;
                standby = false;
                onArrival();
              }
            }
          } else if (nearby.length) {
            visitor = { ...nearby[0], since: sampledAt, last: sampledAt };
          } else if (visitor && sampledAt - visitor.last >= 750) {
            visitor = undefined;
          }

          if (now - lastSeen >= absenceMs) present = false;
          if (now - Math.max(lastSeen, lastInteraction) >= idleMs && !standby) {
            standby = onIdle() !== false;
          }
        }
      } catch {
        if (!signal.aborted) onError();
        return;
      }
      if (!signal.aborted) {
        const delay = Math.max(40, sampleIntervalMs - (performance.now() - sampledAt));
        timer = setTimeout(check, delay);
      }
    }
    void check();
  }

  window.ticketPresence = { monitor };
})();
