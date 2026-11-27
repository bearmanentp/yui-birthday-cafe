const $ = id => document.getElementById(id);
const video = $('camera');
const canvas = document.createElement('canvas');
const context = canvas.getContext('2d', { willReadFrequently: true });
const number = $('number');
const login = $('login');
const backend = document.querySelector('meta[name="ticket-backend"]')?.content || '';
const authKey = 'yui-ticket-desk';
let token = backend ? sessionStorage.getItem(authKey) : null;
const messages = {
  enter: '입장 완료', reenter: '재입장 완료', exit: '퇴장 완료',
  already_inside: '이미 입장했어요', already_outside: '이미 퇴장했어요', not_entered: '입장 기록을 확인해 주세요'
};
let mode = 'enter';
let activeView = 'camera-view';
let processing = false;
let lastFrame = 0;
let lastRead = '';
let lastReadAt = 0;
let syncTimer;

function notice(title, detail = '', kind = '') {
  const primary = document.createElement('strong');
  const secondary = document.createElement('span');
  primary.textContent = title;
  secondary.textContent = detail;
  $('result').replaceChildren(primary, secondary);
  $('result').dataset.kind = kind;
}

function request(path, body) {
  const headers = new Headers();
  if (token && path !== 'login') headers.set('Authorization', 'Bearer ' + token);
  if (body) headers.set('Content-Type', 'application/json');
  const url = backend ? backend + '/api/ticket-desk/' + path.replace(/^tickets\//, '') : '/api/admin/' + path;
  return fetch(url, body ? { method: 'POST', headers, body: JSON.stringify(body) } : { headers });
}

async function api(path, body) {
  const response = await request(path, body);
  const data = await response.json();
  if (!response.ok) {
    const error = new Error(data.error);
    error.status = response.status;
    throw error;
  }
  return data;
}

function view(id) {
  activeView = id;
  for (const panel of ['camera-view', 'claim-view', 'keypad']) $(panel).hidden = panel !== id;
  if (id === 'keypad') number.focus({ preventScroll: true });
}

function setMode(next) {
  mode = next;
  for (const id of ['enter', 'exit']) $(id).setAttribute('aria-pressed', String(id === next));
  notice(next === 'enter' ? '입장 QR을 보여 주세요' : '퇴장 QR을 보여 주세요');
}
for (const id of ['enter', 'exit']) $(id).addEventListener('click', () => setMode(id));

function showLogin() {
  if (backend) sessionStorage.removeItem(authKey);
  token = null;
  video.srcObject?.getTracks().forEach(track => track.stop());
  video.srcObject = null;
  $('start-camera').hidden = false;
  $('reticle').hidden = true;
  $('station').hidden = $('footer').hidden = true;
  login.hidden = false;
  clearInterval(syncTimer);
}

async function refreshSync() {
  try {
    const { connected, delayed, pending } = await api('tickets/sync');
    $('sync').textContent = !connected ? '시트 미연결 · PC에 저장' :
      delayed ? '시트 연결 재시도 · 대기 ' + pending + '건' :
      pending ? '시트 전송 대기 ' + pending + '건' : '구글 시트 동기화 완료';
  } catch (error) {
    if (error.status === 401) showLogin();
    else $('sync').textContent = '서버 연결을 확인해 주세요';
  }
}

function showStation() {
  login.hidden = true;
  $('station').hidden = $('footer').hidden = false;
  view('camera-view');
  setMode('enter');
  void refreshSync();
  syncTimer = setInterval(refreshSync, 4000);
}

login.addEventListener('submit', async event => {
  event.preventDefault();
  const input = login.querySelector('input');
  try {
    const result = await api('login', { password: input.value });
    if (backend) {
      token = result.token;
      sessionStorage.setItem(authKey, token);
    }
    input.value = '';
    $('login-error').textContent = '';
    showStation();
  } catch (error) { $('login-error').textContent = error.message; }
});
$('fullscreen').addEventListener('click', async () => {
  try {
    if (document.fullscreenElement) await document.exitFullscreen();
    else await document.documentElement.requestFullscreen();
  } catch { notice('전체 화면을 열 수 없어요'); }
});
document.addEventListener('fullscreenchange', () => { $('fullscreen').textContent = document.fullscreenElement ? '전체 화면 닫기' : '전체 화면'; });

async function scan(value) {
  if (processing) return false;
  processing = true;
  try {
    const result = await api('tickets/scan', { value, mode });
    notice(messages[result.action], result.code, ['enter', 'reenter', 'exit'].includes(result.action) ? 'success' : '');
    return true;
  } catch (error) {
    if (error.status === 401) showLogin();
    notice(error.status ? error.message : '서버 연결을 확인해 주세요', '', 'error');
    return false;
  } finally { processing = false; }
}

function readFrame(now) {
  if (!video.srcObject?.active) return;
  requestAnimationFrame(readFrame);
  if (activeView !== 'camera-view' || processing || video.readyState < 2 || now - lastFrame < 160) return;
  lastFrame = now;
  const scale = Math.min(1, 720 / Math.max(video.videoWidth, video.videoHeight));
  canvas.width = Math.round(video.videoWidth * scale);
  canvas.height = Math.round(video.videoHeight * scale);
  context.drawImage(video, 0, 0, canvas.width, canvas.height);
  const pixels = context.getImageData(0, 0, canvas.width, canvas.height);
  const decoded = window.jsQR(pixels.data, pixels.width, pixels.height, { inversionAttempts: 'dontInvert' })?.data;
  if (!decoded || !/^YUI-TICKET:[a-f0-9]{64}$/.test(decoded)) {
    if (now - lastReadAt > 800) lastRead = '';
    return;
  }
  lastReadAt = now;
  if (decoded === lastRead) return;
  lastRead = decoded;
  void scan(decoded);
}
$('start-camera').addEventListener('click', async () => {
  $('start-camera').disabled = true;
  try {
    if (!navigator.mediaDevices?.getUserMedia) throw new Error('카메라를 쓰려면 HTTPS로 열어 주세요');
    video.srcObject = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: { ideal: 'user' }, width: { ideal: 1280 }, height: { ideal: 720 } }, audio: false
    });
    $('start-camera').hidden = true;
    $('reticle').hidden = false;
    requestAnimationFrame(readFrame);
  } catch (error) { notice(error.name === 'Error' ? error.message : '카메라 권한을 확인해 주세요', '', 'error'); }
  finally { $('start-camera').disabled = false; }
});

$('issue-onsite').addEventListener('click', async () => {
  const button = $('issue-onsite');
  button.disabled = true;
  try {
    const { image } = await api('tickets/issue', {});
    $('claim-qr').src = image;
    view('claim-view');
  } catch (error) {
    if (error.status === 401) showLogin();
    notice(error.message, '', 'error');
  } finally { button.disabled = false; }
});
$('open-keypad').addEventListener('click', () => view('keypad'));
$('back-keypad').addEventListener('click', () => view('camera-view'));
$('back-claim').addEventListener('click', () => view('camera-view'));
for (const key of '0123456789ABCDEF'.split('').concat('erase')) {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'secondary';
  button.dataset.key = key;
  button.textContent = key === 'erase' ? '지우기' : key;
  button.addEventListener('click', () => {
    if (key === 'erase') number.value = number.value.slice(0, -1);
    else if (number.value.length < 10) number.value += key;
  });
  $('keys').append(button);
}
number.addEventListener('input', () => { number.value = number.value.toUpperCase().replace(/[^0-9A-F]/g, ''); });
$('keypad').addEventListener('submit', async event => {
  event.preventDefault();
  if (await scan('YUI-' + number.value)) {
    number.value = '';
    view('camera-view');
  }
});
if (backend) $('history').addEventListener('click', async event => {
  event.preventDefault();
  try {
    const response = await request('tickets/history.csv');
    if (response.status === 401) { showLogin(); return; }
    if (!response.ok) throw new Error();
    const url = URL.createObjectURL(await response.blob());
    const link = document.createElement('a');
    link.href = url;
    link.download = 'yui-ticket-history.csv';
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
  } catch { notice('기록을 내려받을 수 없어요', '', 'error'); }
});
void api('session').then(showStation, showLogin);
