(() => {
  const base = new URL('assets/ticket-voice/', document.currentScript.src);
  const clips = ['greeting', 'issue', 'enter', 'exit'];
  const AudioContext = window.AudioContext || window.webkitAudioContext;
  const player = new Audio();
  const buffers = new Map();
  let context;
  let source;
  let request = 0;
  let mediaStarted = false;

  const url = clip => new URL(clip + '.wav', base).href;

  function load(clip) {
    if (!buffers.has(clip)) {
      buffers.set(clip, fetch(url(clip)).then(response => {
        if (!response.ok) throw new Error('음성 파일을 열 수 없어요.');
        return response.arrayBuffer();
      }).then(bytes => context.decodeAudioData(bytes)).catch(error => {
        buffers.delete(clip);
        throw error;
      }));
    }
    return buffers.get(clip);
  }

  function warm() {
    if (!AudioContext) return;
    try {
      context ||= new AudioContext();
      if (context.state !== 'running' && navigator.userActivation?.isActive) {
        void context.resume().catch(() => {});
      }
      void Promise.allSettled(clips.map(load));
    } catch { /* The same clips can play through a media element. */ }
  }

  function stop() {
    request += 1;
    if (source) {
      source.stop();
      source.disconnect();
      source = null;
    }
    player.pause();
  }

  async function play(clip) {
    stop();
    const version = request;
    warm();
    if (context && (context.state === 'running' || navigator.userActivation?.isActive)) {
      try {
        const buffer = await load(clip);
        if (version !== request) return null;
        if (context.state === 'running') {
          const node = context.createBufferSource();
          node.buffer = buffer;
          node.connect(context.destination);
          node.onended = () => {
            node.disconnect();
            if (source === node) source = null;
          };
          node.start();
          source = node;
          return true;
        }
      } catch { /* Use the media element if Web Audio cannot start. */ }
    }
    if (version !== request) return null;
    try {
      player.src = url(clip);
      await player.play();
      if (version !== request) return null;
      mediaStarted = true;
      return true;
    } catch { return version === request ? false : null; }
  }

  window.ticketAudio = { play, stop, ready: () => context?.state === 'running' || mediaStarted };
})();
