import { select, setFeedback } from './common.js';

const form = select('#broadcast-form');
const feedback = select('#broadcast-feedback');
const voice = form.elements.voice;
const tts = window.speechSynthesis;
const notes = {
  start: [[523,.0,.15],[659,.14,.16],[784,.28,.17],[1047,.44,.44]],
  end: [[784,.0,.21],[659,.2,.21],[523,.43,.48]],
  correct: [[784,.0,.14],[1047,.12,.17],[1319,.25,.35]],
  wrong: [[262,.0,.23],[196,.2,.42]]
};
const channel = typeof BroadcastChannel === 'function' ? new BroadcastChannel('yui-local-broadcast') : null;
let current;
let speaking;
let context;

function report(message, error = false) {
  setFeedback(feedback, message, error);
}
function stop() {
  const previous = current;
  current = null;
  speaking = null;
  tts?.cancel();
  if (previous?.gain) previous.gain.disconnect();
  if (previous) {
    clearInterval(previous.heartbeat);
    clearTimeout(previous.timer);
    channel?.postMessage({ id: previous.id, active: false });
  }
}
function begin() {
  stop();
  const job = { id: Math.random().toString(36).slice(2) };
  current = job;
  const keepQuiet = () => channel?.postMessage({ id: job.id, active: true });
  keepQuiet();
  job.heartbeat = setInterval(keepQuiet, 1000);
  return job;
}
function complete(job, message, error = false) {
  if (current !== job) return;
  stop();
  report(message, error);
}

function updateVoices() {
  const selection = voice.value;
  voice.options.length = 1;
  for (const item of tts?.getVoices().filter(item => /^ko(?:-|_|$)/i.test(item.lang)) || []) {
    voice.add(new Option(item.name, item.voiceURI));
  }
  if ([...voice.options].some(option => option.value === selection)) voice.value = selection;
}
updateVoices();
tts?.addEventListener('voiceschanged', updateVoices);

form.addEventListener('submit', event => {
  event.preventDefault();
  const message = form.elements.message.value.trim();
  if (!message) return report('읽을 문구를 입력해 주세요.', true);
  if (!tts || !window.SpeechSynthesisUtterance) return report('이 브라우저에서 음성 읽기를 사용할 수 없어요.', true);
  const job = begin();
  const utterance = new SpeechSynthesisUtterance(message);
  utterance.lang = 'ko-KR';
  utterance.rate = .96;
  const voices = tts.getVoices();
  const selected = voices.find(item => item.voiceURI === voice.value) || voices.find(item => /^ko(?:-|_|$)/i.test(item.lang));
  if (selected) utterance.voice = selected;
  utterance.onend = () => complete(job, '방송을 마쳤어요.');
  utterance.onerror = () => complete(job, '음성을 재생할 수 없어요. 기기의 한국어 음성 설정을 확인해 주세요.', true);
  speaking = utterance;
  report('안내 음성을 재생 중이에요.');
  try { tts.speak(speaking); }
  catch { complete(job, '음성을 재생할 수 없어요.', true); }
});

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
for (const button of form.querySelectorAll('[data-cue]')) {
  button.addEventListener('click', async () => {
    const job = begin();
    try {
      context ??= new AudioContext();
      await context.resume();
      if (current !== job) return;
      const start = context.currentTime + .035;
      job.gain = context.createGain();
      job.gain.gain.value = .62;
      job.gain.connect(context.destination);
      const cue = button.dataset.cue;
      let length;
      if (cue === 'roll') length = roll(job.gain, start);
      else {
        for (const [frequency, offset, duration] of notes[cue]) {
          tone(job.gain, start + offset, frequency, duration, cue === 'wrong' ? 'triangle' : 'sine', .32);
          if (cue !== 'wrong') tone(job.gain, start + offset, frequency * 2, duration, 'sine', .045);
        }
        length = Math.max(...notes[cue].map(([, offset, duration]) => offset + duration));
      }
      report(button.textContent + ' 재생 중');
      job.timer = setTimeout(() => complete(job, '효과음 재생을 마쳤어요.'), length * 1000 + 90);
    } catch { complete(job, '효과음을 재생할 수 없어요.', true); }
  });
}
form.querySelector('[data-stop]').addEventListener('click', () => { stop(); report('방송을 멈췄어요.'); });
window.addEventListener('pagehide', stop);
