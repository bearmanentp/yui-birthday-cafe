const form = document.querySelector('#issue');
const card = document.querySelector('#ticket');
const status = document.querySelector('#status');
const souvenir = document.querySelector('#souvenir');
const backend = document.querySelector('meta[name="ticket-backend"]')?.content || '';
const sheets = backend.startsWith('https://script.google.com/');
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
  const response = await fetch(sheets ? backend : apiUrl(action), {
    method: 'POST', headers: sheets ? undefined : { 'Content-Type': 'application/json' },
    body: JSON.stringify({ token, ...fields, action: 'portal-ticket-' + action }),
    signal: AbortSignal.timeout(35_000)
  });
  const data = await response.json();
  if (!response.ok || data.ok === false) {
    const error = new Error(data.error);
    error.status = data.status || response.status;
    throw error;
  }
  return data;
}

async function show(ticket) {
  if (claimToken) history.replaceState(null, '', location.pathname);
  if (card.hidden) {
    document.querySelector('#qr').src = sheets ? await window.ticketQr.toDataURL('YUI-TICKET:' + token, { width: 480, margin: 4 }) : apiUrl('qr/' + token);
    document.querySelector('#code').textContent = ticket.code;
    souvenir.href = sheets ? '#' : apiUrl('souvenir/' + token);
  }
  form.hidden = true;
  card.hidden = false;
  status.textContent = { issued: '입장 대기', inside: '입장 완료', outside: '퇴장 완료' }[ticket.state];
  souvenir.hidden = ticket.visits === 0;
  if (previousVisits === 0 && ticket.visits > 0 && !document.hidden) souvenir.click();
  previousVisits = ticket.visits;
  if (!polling) polling = setInterval(() => {
    if (!document.hidden) void refresh();
  }, sheets ? 5000 : 2500);
}

let refreshing = false;
async function refresh() {
  if (refreshing) return;
  refreshing = true;
  try { await show(await request('status')); }
  catch (error) {
    if (error.status !== 404) status.textContent = '연결을 확인하고 다시 시도해 주세요.';
  } finally { refreshing = false; }
}

let downloading = false;
if (sheets) souvenir.addEventListener('click', async event => {
  event.preventDefault();
  if (downloading) return;
  downloading = true;
  try {
    const { image } = await request('souvenir');
    const bytes = Uint8Array.from(atob(image), character => character.charCodeAt(0));
    const url = URL.createObjectURL(new Blob([bytes], { type: 'image/png' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = '유이-생일파티-기념-일러스트.png';
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 30_000);
  } catch {
    status.textContent = '기념 일러스트를 저장할 수 없어요. 다시 눌러 주세요.';
  } finally { downloading = false; }
});

form.addEventListener('submit', async event => {
  event.preventDefault();
  const button = form.querySelector('button');
  button.disabled = true;
  status.textContent = '';
  try { await show(await request('issue', { ...Object.fromEntries(new FormData(form)), claimToken })); }
  catch (error) { status.textContent = error.status ? error.message : '연결을 확인하고 다시 시도해 주세요.'; }
  finally { button.disabled = false; }
});
document.addEventListener('visibilitychange', () => { if (!document.hidden) void refresh(); });
if (stored) void refresh();
