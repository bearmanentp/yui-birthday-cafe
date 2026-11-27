const form = document.querySelector('#issue');
const card = document.querySelector('#ticket');
const status = document.querySelector('#status');
const souvenir = document.querySelector('#souvenir');
const backend = document.querySelector('meta[name="ticket-backend"]')?.content || '';
const apiUrl = path => backend + '/api/ticket/' + path;
const claimToken = new URLSearchParams(location.hash.slice(1)).get('claim');
const storageKey = 'yui-ticket-token';
const stored = localStorage.getItem(storageKey);
const token = /^[a-f0-9]{64}$/.test(stored || '') ? stored :
  Array.from(crypto.getRandomValues(new Uint8Array(32)), value => value.toString(16).padStart(2, '0')).join('');
localStorage.setItem(storageKey, token);
let polling;
let previousVisits;

async function request(action, fields = {}) {
  const response = await fetch(apiUrl(action), {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ token, ...fields })
  });
  const data = await response.json();
  if (!response.ok) {
    const error = new Error(data.error);
    error.status = response.status;
    throw error;
  }
  return data;
}

function show(ticket) {
  if (claimToken) history.replaceState(null, '', location.pathname);
  if (card.hidden) {
    document.querySelector('#qr').src = apiUrl('qr/' + token);
    document.querySelector('#code').textContent = ticket.code;
    souvenir.href = apiUrl('souvenir/' + token);
  }
  form.hidden = true;
  card.hidden = false;
  status.textContent = { issued: '입장 대기', inside: '입장 완료', outside: '퇴장 완료' }[ticket.state];
  souvenir.hidden = ticket.visits === 0;
  if (previousVisits === 0 && ticket.visits > 0 && !document.hidden) souvenir.click();
  previousVisits = ticket.visits;
  if (!polling) polling = setInterval(() => {
    if (!document.hidden) void refresh();
  }, 2500);
}

async function refresh() {
  try { show(await request('status')); }
  catch (error) {
    if (error.status !== 404) status.textContent = '연결을 확인하고 다시 시도해 주세요.';
  }
}

form.addEventListener('submit', async event => {
  event.preventDefault();
  const button = form.querySelector('button');
  button.disabled = true;
  status.textContent = '';
  try { show(await request('issue', { ...Object.fromEntries(new FormData(form)), claimToken })); }
  catch (error) { status.textContent = error.status ? error.message : '연결을 확인하고 다시 시도해 주세요.'; }
  finally { button.disabled = false; }
});
document.addEventListener('visibilitychange', () => { if (!document.hidden) void refresh(); });
if (stored) void refresh();
