const enable = document.querySelector('#enable-broadcast');
const status = document.querySelector('#broadcast-status');
const endpoint = document.querySelector('meta[name=broadcast-backend]').content;
const tts = window.speechSynthesis;
const notes = {
  start: [[523,.0,.15],[659,.14,.16],[784,.28,.17],[1047,.44,.44]],
  end: [[784,.0,.21],[659,.2,.21],[523,.43,.48]],
  correct: [[784,.0,.14],[1047,.12,.17],[1319,.25,.35]],
  wrong: [[262,.0,.23],[196,.2,.42]]
};
let context;
let output;
let speaking;
let playbackTimer;
let cursor = 0;
let enabled = false;
let connected = false;

function stop() {
  clearTimeout(playbackTimer);
  if (speaking) tts.cancel();
  speaking = null;
  output?.disconnect();
  output = null;
}

async function play(command) {
  stop();
  if (command.kind === 'stop') return;
  if (command.kind === 'speech') {
    if (!tts) throw new Error('한국어 음성을 사용할 수 없어요.');
    speaking = new SpeechSynthesisUtterance(command.text);
    speaking.lang = 'ko-KR';
    speaking.rate = .96;
    const voice = tts.getVoices().find(item => /^ko(?:-|_|$)/i.test(item.lang));
    if (voice) speaking.voice = voice;
    speaking.onerror = event => {
      if (!['canceled', 'interrupted'].includes(event.error)) status.textContent = '방송 음성을 재생할 수 없어요.';
    };
    tts.speak(speaking);
    return;
  }
  if (!Object.hasOwn(notes, command.cue) && command.cue !== 'roll') return;
  await context.resume();
  const start = context.currentTime + .035;
  output = context.createGain();
  output.gain.value = .62;
  output.connect(context.destination);
  let length;
  if (command.cue === 'roll') length = roll(output, start);
  else {
    const cue = notes[command.cue];
    for (const [frequency, offset, duration] of cue) {
      tone(output, start + offset, frequency, duration, command.cue === 'wrong' ? 'triangle' : 'sine', .32);
      if (command.cue !== 'wrong') tone(output, start + offset, frequency * 2, duration, 'sine', .045);
    }
    length = Math.max(...cue.map(([, offset, duration]) => offset + duration));
  }
  playbackTimer = setTimeout(stop, (length + .1) * 1000);
}

function tone(destination, start, frequency, duration, type, amplitude) {
  const oscillator = context.createOscillator();
  const envelope = context.createGain();
  oscillator.type = type;
  oscillator.frequency.setValueAtTime(frequency, start);
  envelope.gain.setValueAtTime(.0001, start);
  envelope.gain.linearRampToValueAtTime(amplitude, start + .012);
  envelope.gain.exponentialRampToValueAtTime(.0001, start + duration);
  oscillator.connect(envelope).connect(destination);
  oscillator.start(start);
  oscillator.stop(start + duration);
}
function roll(destination, start) {
  const buffer = context.createBuffer(1, Math.floor(context.sampleRate * .11), context.sampleRate);
  const samples = buffer.getChannelData(0);
  for (let i = 0; i < samples.length; i++) samples[i] = Math.random() * 2 - 1;
  let beat = start;
  for (let hit = 0; hit < 25; hit++) {
    const drum = context.createBufferSource();
    const filter = context.createBiquadFilter();
    const envelope = context.createGain();
    drum.buffer = buffer;
    filter.type = 'bandpass';
    filter.frequency.value = 1800;
    envelope.gain.setValueAtTime(.17 + hit * .013, beat);
    envelope.gain.exponentialRampToValueAtTime(.001, beat + .1);
    drum.connect(filter).connect(envelope).connect(destination);
    drum.start(beat);
    tone(destination, beat, 122, .075, 'sine', .08);
    beat += .18 - hit * .0054;
  }
  tone(destination, beat, 105, .35, 'triangle', .22);
  return beat - start + .4;
}
async function poll() {
  let delay = 1500;
  try {
    const url = new URL(endpoint);
    url.searchParams.set('action', 'screen-broadcast');
    const reply = await fetch(url, { cache:'no-store', signal:AbortSignal.timeout(6000) });
    const data = await reply.json();
    if (!reply.ok || !data.ok || !Array.isArray(data.commands)) throw new Error('Broadcast unavailable');
    if (!connected) {
      cursor = data.latest;
      connected = true;
    } else {
      for (const command of data.commands) {
        if (command.seq <= cursor) continue;
        cursor = command.seq;
        await play(command);
      }
      cursor = Math.max(cursor, data.latest);
    }
    if (!status.textContent.includes('재생할 수 없어요')) status.textContent = '방송 소리 켜짐';
  } catch {
    delay = 3000;
    status.textContent = '방송 연결을 다시 확인 중이에요.';
  } finally {
    if (enabled) setTimeout(poll, delay);
  }
}
enable.addEventListener('click', async () => {
  if (enabled) return;
  try {
    context ??= new AudioContext();
    await context.resume();
    enabled = true;
    enable.hidden = true;
    status.textContent = '방송 연결 중…';
    poll();
  } catch { status.textContent = '이 기기의 소리 설정을 확인해 주세요.'; }
});
window.addEventListener('pagehide', stop);
