import { select, request, setFeedback } from './common.js';

const backend = select('meta[name=submission-backend]')?.content || '';
const appsScript = backend.startsWith('https://script.google.com/macros/s/');
const form = select('#join-form');
const feedback = select('#feedback');
const directJoin = select('#direct-join');
if (backend && !appsScript) select('a', directJoin).href = backend + '/join';
const success = select('#success');
const button = select('button[type=submit]', form);
form.addEventListener('submit', async event => {
  event.preventDefault();
  button.disabled = true;
  directJoin.hidden = true;
  setFeedback(feedback, '보내는 중이에요…');
  try {
    const data = new FormData(form);
    if (appsScript) {
      const message = String(data.get('message') || '').trim();
      if (!message) throw new Error('편지 내용을 입력해 주세요.');
      const response = await fetch(backend, {
        method: 'POST', body: JSON.stringify({
          action: 'submit', kind: 'letter', message,
          nickname: String(data.get('nickname') || ''), consent: data.get('consent')
        }), signal: AbortSignal.timeout(50_000)
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok || !result.ok) throw new Error(result.error || '접수를 완료하지 못했어요.');
    } else {
      await request(backend + '/api/submissions', { method: 'POST', data, signal: AbortSignal.timeout(50_000) });
    }
    form.reset();
    setFeedback(feedback, '');
    form.hidden = true;
    success.hidden = false;
    select('h2', success).focus();
  } catch (error) {
    if (backend && !appsScript && error instanceof TypeError) directJoin.hidden = false;
    setFeedback(feedback, error.name === 'TimeoutError' ? '응답 시간이 길어졌어요. 연결을 확인해 주세요.' : error instanceof TypeError ? '서버에 연결하지 못했어요. 작성한 편지를 그대로 두고 다시 보내 주세요.' : error.message, true);
  } finally { button.disabled = false; }
});
select('#send-again').addEventListener('click', () => {
  success.hidden = true;
  form.hidden = false;
  form.elements.message.focus();
});



