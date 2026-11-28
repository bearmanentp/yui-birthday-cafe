import { select, setFeedback } from './common.js';

const form = select('#broadcast-form');
const feedback = select('#broadcast-feedback');
const endpoint = select('meta[name=moderation-backend]').content;

let sending = false;
async function send(kind, payload = {}) {
  if (sending) return;
  sending = true;
  form.inert = true;
  setFeedback(feedback, '스크린으로 보내는 중이에요…');
  try {
    const operatorPassword = JSON.parse(sessionStorage.getItem('yui-quiz-operator-v2') || '""');
    const response = await fetch(endpoint, {
      method:'POST', body:JSON.stringify({ action:'broadcast-command', operatorPassword, kind, ...payload }),
      signal:AbortSignal.timeout(12000)
    });
    const result = await response.json();
    if (!response.ok || !result.ok) throw new Error(result.error || '방송을 보내지 못했어요.');
    setFeedback(feedback, kind === 'stop' ? '스크린으로 정지 요청을 보냈어요.' : '스크린으로 방송을 보냈어요.');
  } catch (error) {
    setFeedback(feedback, error.message, true);
  } finally {
    form.inert = false;
    sending = false;
  }
}

form.addEventListener('submit', event => {
  event.preventDefault();
  const text = form.elements.message.value.trim();
  if (!text) return setFeedback(feedback, '읽을 문구를 입력해 주세요.', true);
  void send('speech', { text });
});
for (const button of form.querySelectorAll('[data-cue]')) {
  button.addEventListener('click', () => void send('cue', { cue:button.dataset.cue }));
}
form.querySelector('[data-stop]').addEventListener('click', () => void send('stop'));
