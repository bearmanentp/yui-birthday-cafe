const youtubeShell = document.querySelector('#youtube-shell');
let youtubeLibrary;

function loadYoutube() {
  if (window.YT?.Player) return Promise.resolve(window.YT);
  youtubeLibrary ??= new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = 'https://www.youtube.com/iframe_api';
    const timeout = setTimeout(() => fail(new Error('유튜브 연결 시간이 초과됐어요.')), 12_000);
    function fail(error) {
      clearTimeout(timeout);
      script.remove();
      reject(error);
    }
    window.onYouTubeIframeAPIReady = () => {
      clearTimeout(timeout);
      resolve(window.YT);
    };
    script.addEventListener('error', () => fail(new Error('유튜브 연결을 확인해 주세요.')), { once: true });
    document.head.append(script);
  }).catch(error => { youtubeLibrary = undefined; throw error; });
  return youtubeLibrary;
}

export class ScreenAudio {
  constructor(report) {
    this.report = report;
    this.music = new Audio();
    this.voice = new Audio();
    this.voice.preload = 'auto';
    this.tracks = [];
    this.repeat = true;
    this.volume = .55;
    this.failed = new Set();
    this.sequence = 0;
    this.music.addEventListener('ended', () => this.next());
    this.music.addEventListener('error', () => {
      if (this.current?.type === 'file' && this.music.getAttribute('src')) this.fail('음악 파일을 재생할 수 없어요.');
    });
  }

  update({ tracks, repeat, volume }) {
    this.tracks = tracks;
    this.repeat = repeat;
    this.volume = volume / 100;
    this.applyVolume();
    if (this.current && !tracks.some(track => track.id === this.current.id)) {
      this.clear();
    }
    if (!this.current && this.enabled && this.playing && tracks.length) {
      this.start(tracks.find(track => track.id === this.requested) || tracks[0]);
      this.requested = null;
    }
  }

  applyVolume() {
    const volume = this.volume * (this.speaking ? .18 : 1);
    this.music.volume = volume;
    this.player?.setVolume?.(Math.round(volume * 100));
  }

  enable() {
    this.enabled = true;
    this.failed.clear();
    this.playing = true;
    const track = this.tracks.find(item => item.id === this.requested) || this.current || this.tracks[0];
    this.requested = null;
    if (!track) return this.report('안내 음성 켜짐');
    this.play(track);
  }

  async play(track) {
    this.playing = true;
    if (!this.enabled) {
      this.requested = track?.id;
      this.report('스크린에서 현장 소리를 켜 주세요.');
      return;
    }
    if (!track) return;
    if (this.current?.id !== track.id) return this.start(track);
    if (track.type === 'youtube') this.player?.playVideo?.();
    else {
      if (this.music.ended) this.music.currentTime = 0;
      await this.playFile();
    }
  }

  pause() {
    this.playing = false;
    this.requested = null;
    this.music.pause();
    this.player?.pauseVideo?.();
    this.report('음악 일시정지');
  }

  clear() {
    this.sequence += 1;
    this.current = null;
    this.music.pause();
    this.music.removeAttribute('src');
    this.music.load();
    if (!this.player) return;
    this.player.destroy();
    this.player = null;
    youtubeShell.hidden = true;
  }

  async start(track) {
    this.clear();
    this.current = track;
    this.report(track.title);
    if (track.type === 'file') {
      this.music.src = track.url;
      return this.playFile();
    }

    const sequence = this.sequence;
    try {
      const YT = await loadYoutube();
      if (sequence !== this.sequence) return;
      youtubeShell.hidden = false;
      const target = document.createElement('div');
      youtubeShell.replaceChildren(target);
      this.player = new YT.Player(target, {
        width: '100%', height: '100%', videoId: track.video,
        playerVars: { autoplay: 0, playsinline: 1, origin: location.origin, rel: 0 },
        events: {
          onReady: event => {
            this.applyVolume();
            event.target.getIframe().allow = 'autoplay; encrypted-media; picture-in-picture; fullscreen';
            if (sequence === this.sequence && this.playing) event.target.playVideo();
          },
          onStateChange: event => {
            if (sequence !== this.sequence) return;
            if (event.data === YT.PlayerState.ENDED && this.playing) this.next();
            if (event.data === YT.PlayerState.PLAYING) this.report(track.title);
          },
          onAutoplayBlocked: () => this.report('유튜브 영상의 ▶ 버튼을 눌러 주세요.'),
          onError: () => { if (sequence === this.sequence) this.fail('이 유튜브 영상은 스크린에서 재생할 수 없어요.'); }
        }
      });
    } catch (error) {
      if (sequence === this.sequence) this.fail(error.message);
    }
  }

  async playFile() {
    try {
      await this.music.play();
      if (this.current) this.report(this.current.title);
    } catch (error) {
      if (error.name === 'AbortError') return;
      if (error.name === 'NotAllowedError') this.report('현장 소리 버튼을 다시 눌러 주세요.');
      else if (this.current?.type === 'file' && !this.music.error) this.fail('음악 파일을 재생할 수 없어요.');
    }
  }

  fail(message) {
    if (this.current) this.failed.add(this.current.id);
    this.next(message);
  }

  next(message = '') {
    const index = this.tracks.findIndex(track => track.id === this.current?.id);
    const ordered = this.tracks.slice(index + 1);
    if (this.repeat && index >= 0) ordered.push(...this.tracks.slice(0, index + 1));
    const nextTrack = ordered.find(track => !this.failed.has(track.id));
    if (nextTrack) {
      if (this.current?.id === nextTrack.id && this.current.type === 'youtube') this.player.seekTo(0, true);
      return this.play(nextTrack);
    }
    this.clear();
    this.pause();
    this.report(message || '대기열 재생이 끝났어요.');
  }

  async announce(url, fallback) {
    if (!this.enabled || this.speaking) return false;
    this.speaking = true;
    this.applyVolume();
    try {
      this.voice.src = url;
      await new Promise((resolve, reject) => {
        const timeout = setTimeout(() => done(new Error('음성 연결 시간이 초과됐어요.')), 20_000);
        const done = error => {
          clearTimeout(timeout);
          this.voice.onended = null;
          this.voice.onerror = null;
          if (error) { this.voice.pause(); reject(error); } else resolve();
        };
        this.voice.onended = () => done();
        this.voice.onerror = () => done(new Error('음성을 불러올 수 없어요.'));
        this.voice.play().catch(done);
      });
      return true;
    } catch {
      if (!('speechSynthesis' in window)) {
        this.report('안내 음성을 재생할 수 없어요.');
        return false;
      }
      return await new Promise(resolve => {
        const speech = new SpeechSynthesisUtterance(fallback);
        speech.lang = 'ko-KR';
        const voice = speechSynthesis.getVoices().find(item => item.lang.startsWith('ko'));
        if (voice) speech.voice = voice;
        const timeout = setTimeout(() => { speechSynthesis.cancel(); resolve(false); }, 15_000);
        speech.onend = () => { clearTimeout(timeout); resolve(true); };
        speech.onerror = () => { clearTimeout(timeout); resolve(false); };
        speechSynthesis.speak(speech);
      });
    } finally {
      this.speaking = false;
      this.applyVolume();
    }
  }
}


