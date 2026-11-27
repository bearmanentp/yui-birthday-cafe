import { select, element, setFeedback } from './common.js';
import { request } from './quiz/api.js';

const backend = select('meta[name=moderation-backend]').content;
const login = select('#review-login');
const panel = select('#review-panel');
const feedback = select('#review-feedback');
const status = select('#review-status');
const list = select('#review-list');
const next = select('#review-next');
const previous = select('#review-prev');
const dialog = select('#review-image');
const sessionKey = 'yui-quiz-operator-v2';
sessionStorage.removeItem('yui-quiz-operator');
const params = new URLSearchParams(location.search);
const showSchedule = params.get('view') === 'schedule';
const menu = select('#operator-menu');
const loginFeedback = select('#login-feedback');
let password = JSON.parse(sessionStorage.getItem(sessionKey) || '""') || '';
let offset = 0;
let busy = false;

if (showSchedule) {
  select('#review-section').hidden = true;
  select('#schedule-section').hidden = false;
  select('#review-tab').removeAttribute('aria-current');
  select('#schedule-tab').setAttribute('aria-current', 'page');
}

function setPassword(value) {
  password = value;
  if (value) sessionStorage.setItem(sessionKey, JSON.stringify(value));
  else sessionStorage.removeItem(sessionKey);
  login.hidden = Boolean(value);
  menu.hidden = !value;
  panel.hidden = !value;
  if (!value) { offset = 0; list.replaceChildren(); }
}

async function openMenu(value) {
  const result = await request({ action: 'adminList', password: value, page: 0 });
  if (!result.ok) throw new Error(result.error === 'unauthorized' ? '관리자 비밀번호를 확인해 주세요.' : '잠시 뒤 다시 시도해 주세요.');
  login.reset();
  setFeedback(loginFeedback, '');
  setPassword(value);
  if (params.get('view') === 'quiz') location.replace('./quiz/admin/');
  else if (!showSchedule) await load();
}

async function call(action, fields = {}) {
  const response = await fetch(backend, {
    method: 'POST', body: JSON.stringify({ ...fields, action: 'moderation-' + action, operatorPassword: password }),
    signal: AbortSignal.timeout(40000)
  });
  const data = await response.json();
  if (data.code === 'login') {
    setPassword('');
    setFeedback(loginFeedback, data.error, true);
  }
  if (!response.ok || !data.ok) throw new Error(data.error || '요청을 처리하지 못했어요.');
  return data;
}

async function interact(control, action) {
  if (busy) return;
  busy = true;
  control.disabled = true;
  panel.inert = true;
  setFeedback(feedback, '');
  try { await action(); }
  catch (error) { setFeedback(feedback, error.message, true); }
  finally { control.disabled = false; panel.inert = false; busy = false; }
}
function button(label, handler, primary = false) {
  const node = element('button', primary ? 'action primary' : 'action', label);
  node.type = 'button';
  node.addEventListener('click', () => interact(node, handler));
  return node;
}

async function load() {
  const result = await call('list', { status: status.value, offset });
  if (!result.items.length && offset > 0) { offset -= 30; return load(); }
  list.replaceChildren();
  if (!result.items.length) list.append(element('p', 'status-note', '표시할 접수 항목이 없어요.'));
  for (const item of result.items) {
    const card = element('article', 'record');
    card.append(element('div', 'meta', (item.kind === 'photo' ? '사진' : '편지') + ' · ' + item.created), element('h3', '', item.nickname));
    if (item.message) card.append(element('p', '', item.message));
    const actions = element('div', 'actions');
    if (item.attachment) actions.append(button('첨부 사진 보기', async () => {
      const image = await call('image', { id: item.id });
      if (!['image/jpeg', 'image/png', 'image/webp'].includes(image.type)) throw new Error('사진 형식을 확인해 주세요.');
      select('img', dialog).src = 'data:' + image.type + ';base64,' + image.image;
      dialog.showModal();
    }));
    for (const decision of ['승인', '거절']) {
      if (decision === item.status) continue;
      actions.append(button(decision === '거절' && item.status === '승인' ? '게시 내리기' : decision, async () => {
        await call('review', { id: item.id, status: item.status, decision });
        await load();
        setFeedback(feedback, decision === '승인' ? '승인했어요.' : '게시하지 않도록 처리했어요.');
      }, decision === '승인'));
    }
    card.append(actions);
    list.append(card);
  }
  previous.hidden = offset === 0;
  next.hidden = !result.more;
}

login.addEventListener('submit', event => {
  event.preventDefault();
  interact(event.submitter, async () => {
    try {
      const value = login.elements.password.value.trim();
      await openMenu(value);
    } catch (error) {
      setFeedback(password ? feedback : loginFeedback, error.message, true);
    }
  });
});
select('#review-logout').addEventListener('click', event => interact(event.currentTarget, async () => {
  setPassword('');
}));
select('#schedule-logout').addEventListener('click', () => setPassword(''));
status.addEventListener('change', () => { offset = 0; interact(status, load); });
select('#review-refresh').addEventListener('click', event => interact(event.currentTarget, load));
previous.addEventListener('click', () => interact(previous, async () => { offset = Math.max(0, offset - 30); await load(); }));
next.addEventListener('click', () => interact(next, async () => { offset += 30; await load(); }));
dialog.addEventListener('close', () => select('img', dialog).removeAttribute('src'));
window.addEventListener('pagehide', () => { menu.hidden = true; });
window.addEventListener('pageshow', event => { if (event.persisted) location.reload(); });
if (params.has('changed')) setFeedback(loginFeedback, '비밀번호를 변경했어요. 새 비밀번호로 로그인해 주세요.');
if (password) {
  openMenu(password).catch(error => {
    if (menu.hidden) {
      setPassword('');
      setFeedback(loginFeedback, error.message, true);
    } else setFeedback(feedback, error.message, true);
  });
} else setPassword('');
