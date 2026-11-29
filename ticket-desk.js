const $ = id => document.getElementById(id);
const video = $('camera');
const canvas = document.createElement('canvas');
const context = canvas.getContext('2d', { willReadFrequently: true });
const number = $('number');
const login = $('login');
const backend = document.querySelector('meta[name="ticket-backend"]')?.content || '';
const sheets = backend.startsWith('https://script.google.com/');
const deskApi = backend === '/' ? '/api/ticket-desk/' : backend + '/api/ticket-desk/';
const authKey = 'yui-ticket-desk';
const fullscreenKey = 'yui-ticket-desk-fullscreen';
const cameraKey = 'yui-ticket-desk-camera';
let token = backend ? sessionStorage.getItem(authKey) : null;
let wantsFullscreen = sessionStorage.getItem(fullscreenKey) === '1';
let stationReady = false;
let screenWakeLock;
let requestingWakeLock = false;
let restoringSession = false;
let holdTimer;
const messages = {
  enter: '입장 완료', reenter: '재입장 완료', exit: '퇴장 완료',
  already_inside: '이미 입장했어요', already_outside: '이미 퇴장했어요', not_entered: '입장 기록을 확인해 주세요'
};
let mode = 'enter';
const { monitor } = window.ticketPresence;
const { play: playVoice, stop: stopVoice, ready: audioReady } = window.ticketAudio;
let activeView = 'home';
let viewVersion = 0;
let processing = false;
let cameraStarting = false;
let cameraVersion = 0;
let presence;
let claimTimer;
let lastInteraction = performance.now();
let lastFrame = 0;
let lastRead = '';
let lastReadAt = 0;
let lastGreeting = -Infinity;

function notice(title, detail = '', kind = '') {
  const primary = document.createElement('strong');
  const secondary = document.createElement('span');
  primary.textContent = title;
  secondary.textContent = detail;
  $('result').replaceChildren(primary, secondary);
  $('result').dataset.kind = kind;
}

function request(path, body) {
  if (sheets) {
    const action = path === 'tickets/issue' ? 'claim' : path.replace(/^tickets\//, '');
    return fetch(backend, {
      method: 'POST', body: JSON.stringify({ ...body, action: 'portal-ticket-' + action, session: token }),
      signal: AbortSignal.timeout(35_000)
    });
  }
  const headers = new Headers();
  if (token && path !== 'login') headers.set('Authorization', 'Bearer ' + token);
  if (body) headers.set('Content-Type', 'application/json');
  const url = backend ? deskApi + path.replace(/^tickets\//, '') : '/api/admin/' + path;
  return fetch(url, body ? { method: 'POST', headers, body: JSON.stringify(body) } : { headers });
}

async function api(path, body) {
  const response = await request(path, body);
  const data = await response.json();
  if (!response.ok || data.ok === false) {
    const error = new Error(data.error);
    error.status = data.status || response.status;
    throw error;
  }
  return data;
}

function view(id) {
  clearInterval(claimTimer);
  viewVersion += 1;
  activeView = id;
  $('station').dataset.view = id;
  $('home').hidden = id !== 'home';
  $('scan-view').hidden = !['camera-view', 'keypad'].includes(id);
  for (const panel of ['camera-view', 'claim-view', 'keypad']) $(panel).hidden = panel !== id;
  if (id === 'home') number.value = '';
  if (id === 'keypad') number.focus({ preventScroll: true });
}

function home() {
  stopVoice();
  view('home');
}

async function keepScreenOn() {
  if (!stationReady || document.hidden || requestingWakeLock ||
      (screenWakeLock && !screenWakeLock.released) || !navigator.wakeLock) return;
  requestingWakeLock = true;
  try {
    const lock = await navigator.wakeLock.request('screen');
    if (stationReady && !document.hidden) screenWakeLock = lock;
    else await lock.release();
  } catch {
    // The browser can deny the lock in power-saving mode. Try again on interaction.
  } finally {
    requestingWakeLock = false;
  }
}

document.addEventListener('visibilitychange', keepScreenOn);
$('station').addEventListener('pointerdown', keepScreenOn);

function wake() {
  void keepScreenOn();
  $('standby').hidden = true;
  updateFullscreen();
  if ($('resume').hidden && !$('operator-dialog').open && performance.now() - lastGreeting > 4000) {
    lastGreeting = performance.now();
    void announce('greeting');
  }
}

async function announce(clip, test = false) {
  const played = await playVoice(clip);
  if (played && video.srcObject?.active && presence && !cameraStarting) $('start-camera').hidden = true;
  if (test && played !== null) {
    $('voice-status').textContent = played ? '안내 음성을 재생했어요.' : '안내 음성을 재생할 수 없어요.';
  }
}

$('station').addEventListener('pointerdown', () => { lastInteraction = performance.now(); });
$('station').addEventListener('keydown', () => { lastInteraction = performance.now(); });
$('standby').addEventListener('click', () => { lastInteraction = performance.now(); });
$('standby').addEventListener('click', wake);

function setMode(next) {
  mode = next;
  $('scan-title').textContent = next === 'enter' ? '입장 · 재입장' : '퇴장';
  notice(next === 'enter' ? '입장 QR을 보여 주세요' : '퇴장 QR을 보여 주세요');
  view('camera-view');
  void announce(next);
}
for (const id of ['enter', 'exit']) $(id).addEventListener('click', () => setMode(id));

function showLogin() {
  stationReady = false;
  void screenWakeLock?.release().catch(() => {});
  screenWakeLock = undefined;
  restoringSession = false;
  if (backend) sessionStorage.removeItem(authKey);
  token = null;
  cameraVersion += 1;
  presence?.abort();
  presence = null;
  video.srcObject?.getTracks().forEach(track => track.stop());
  video.srcObject = null;
  home();
  $('standby').hidden = true;
  if ($('operator-dialog').open) $('operator-dialog').close();
  $('start-camera').hidden = false;
  $('start-camera').textContent = '카메라 · 음성 시작';
  $('scan-camera').hidden = false;
  $('reticle').hidden = true;
  $('station').hidden = true;
  login.hidden = false;
  updateFullscreen();
}

function showStation() {
  stationReady = true;
  void keepScreenOn();
  restoringSession = false;
  login.hidden = true;
  $('station').hidden = false;
  view('home');
  updateFullscreen();
  $('home-status').textContent = '사람 감지를 켜려면 카메라를 허용해 주세요.';
  void restoreCamera(cameraVersion);
}

async function restoreCamera(version) {
  const permission = await navigator.permissions?.query({ name: 'camera' }).catch(() => null);
  if (!stationReady || version !== cameraVersion) return;
  if (permission?.state === 'granted' || (!permission && sessionStorage.getItem(cameraKey) === '1')) {
    void startCamera();
  }
}

function saveToken(result) {
  if (!backend) return;
  token = result.token;
  sessionStorage.setItem(authKey, token);
}

login.addEventListener('submit', async event => {
  event.preventDefault();
  const input = login.querySelector('input');
  try {
    const result = await api('login', { password: input.value });
    saveToken(result);
    input.value = '';
    $('login-error').textContent = '';
    showStation();
  } catch (error) { $('login-error').textContent = error.message; }
});
function updateFullscreen() {
  const fullscreen = Boolean(document.fullscreenElement);
  const resume = restoringSession || (stationReady && wantsFullscreen && !fullscreen);
  $('fullscreen').hidden = !stationReady || fullscreen || resume || !document.fullscreenEnabled;
  $('operator-controls').disabled = !stationReady || !fullscreen;
  $('resume').hidden = !resume;
  $('resume-fullscreen').textContent = restoringSession ? '연결 다시 확인' : '입장 데스크 계속';
  $('station').inert = resume || !$('standby').hidden;
}

async function enterFullscreen() {
  try {
    await document.documentElement.requestFullscreen();
    wantsFullscreen = true;
    sessionStorage.setItem(fullscreenKey, '1');
    $('resume-error').textContent = '';
    updateFullscreen();
  } catch {
    const message = '전체 화면을 열 수 없어요. 브라우저 설정을 확인해 주세요.';
    if ($('resume').hidden) $('home-status').textContent = message;
    else $('resume-error').textContent = message;
  }
}

$('fullscreen').addEventListener('click', enterFullscreen);
$('resume-fullscreen').addEventListener('click', () => {
  if (restoringSession) void restoreSession();
  else {
    lastGreeting = performance.now();
    void announce('greeting');
    void enterFullscreen();
  }
});
document.addEventListener('fullscreenchange', updateFullscreen);

const logo = $('operator-controls');
function openOperator() {
  if (!stationReady || !document.fullscreenElement || $('operator-dialog').open) return;
  stopVoice();
  $('unlock-error').textContent = '';
  $('operator-unlock').reset();
  $('voice-status').textContent = '';
  $('operator-dialog').showModal();
}
function startHold() {
  if (!logo.disabled) holdTimer = setTimeout(openOperator, 1400);
}
function clearHold() { clearTimeout(holdTimer); }
logo.addEventListener('pointerdown', startHold);
for (const event of ['pointerup', 'pointerleave', 'pointercancel']) logo.addEventListener(event, clearHold);
logo.addEventListener('contextmenu', event => event.preventDefault());
logo.addEventListener('keydown', event => {
  if (['Enter', ' '].includes(event.key) && !event.repeat) startHold();
});
logo.addEventListener('keyup', clearHold);
$('close-operator').addEventListener('click', () => $('operator-dialog').close());
$('test-voice').addEventListener('click', () => {
  $('voice-status').textContent = '';
  void announce('greeting', true);
});
$('operator-unlock').addEventListener('submit', async event => {
  event.preventDefault();
  const form = event.currentTarget;
  const button = form.querySelector('button[type=submit]');
  button.disabled = true;
  try {
    const result = await api('login', { password: form.querySelector('input').value });
    if (!$('operator-dialog').open) return;
    saveToken(result);
    wantsFullscreen = false;
    sessionStorage.removeItem(fullscreenKey);
    if (document.fullscreenElement) await document.exitFullscreen();
    $('operator-dialog').close();
    updateFullscreen();
  } catch (error) {
    $('unlock-error').textContent = error.status ? error.message : '운영 비밀번호를 확인할 수 없어요.';
  } finally {
    button.disabled = false;
    form.querySelector('input').value = '';
  }
});

async function scan(value) {
  if (processing) return false;
  processing = true;
  const version = viewVersion;
  try {
    const result = await api('tickets/scan', { value, mode });
    if (version !== viewVersion) return false;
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
  if (now - lastReadAt > 800) lastRead = '';
  if (activeView !== 'camera-view' || processing || video.readyState < 2 || now - lastFrame < 160) return;
  lastFrame = now;
  const scale = Math.min(1, 720 / Math.max(video.videoWidth, video.videoHeight));
  canvas.width = Math.round(video.videoWidth * scale);
  canvas.height = Math.round(video.videoHeight * scale);
  context.drawImage(video, 0, 0, canvas.width, canvas.height);
  const pixels = context.getImageData(0, 0, canvas.width, canvas.height);
  const decoded = window.jsQR(pixels.data, pixels.width, pixels.height, { inversionAttempts: 'dontInvert' })?.data;
  if (!decoded || !/^YUI-TICKET:[a-f0-9]{64}$/.test(decoded)) return;
  lastReadAt = now;
  if (decoded === lastRead) return;
  lastRead = decoded;
  void scan(decoded);
}
async function startCamera() {
  if (cameraStarting) return;
  cameraStarting = true;
  const version = cameraVersion;
  const status = $('home-status');
  function detectionError() {
    presence?.abort();
    presence = null;
    const message = '사람 감지를 시작할 수 없어요. 카메라 · 음성 시작을 다시 눌러 주세요.';
    status.textContent = message;
    $('start-camera').hidden = false;
    $('start-camera').textContent = '카메라 · 음성 시작';
    if (!$('standby').hidden) {
      $('standby').hidden = true;
      updateFullscreen();
    }
  }
  try {
    if (!navigator.mediaDevices?.getUserMedia) throw new Error('카메라를 쓰려면 HTTPS로 열어 주세요');
    if (!video.srcObject?.active) {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: 'user' }, width: { ideal: 1280 }, height: { ideal: 720 } }, audio: false
      });
      if (version !== cameraVersion) {
        stream.getTracks().forEach(track => track.stop());
        return;
      }
      video.srcObject = stream;
      sessionStorage.setItem(cameraKey, '1');
      const [track] = stream.getVideoTracks();
      track.addEventListener('ended', () => {
        if (video.srcObject !== stream) return;
        detectionError();
        $('scan-camera').hidden = false;
        $('reticle').hidden = true;
      }, { once: true });
      requestAnimationFrame(readFrame);
    }
    await video.play();
    if (version !== cameraVersion) return;
    $('start-camera').hidden = audioReady();
    $('scan-camera').hidden = true;
    $('reticle').hidden = false;
    if (!presence) {
      presence = new AbortController();
      const { signal } = presence;
      status.textContent = '사람 감지 준비 중';
      await monitor(video, signal, {
        getLastInteraction: () => lastInteraction,
        onArrival() {
          if (activeView === 'home') wake();
        },
        onIdle() {
          if (processing || !$('resume').hidden || $('operator-dialog').open) return false;
          home();
          $('standby').hidden = false;
          updateFullscreen();
          return true;
        },
        onError: detectionError
      }).catch(() => { if (!signal.aborted) detectionError(); });
      if (!signal.aborted) status.textContent = '';
    }
  } catch (error) {
    if (version !== cameraVersion) return;
    const message = error.name === 'Error' ? error.message : '카메라 권한과 연결을 확인해 주세요.';
    status.textContent = message;
    if (activeView === 'camera-view') notice(message, '', 'error');
  } finally {
    cameraStarting = false;
    if (video.srcObject?.active && presence) {
      $('start-camera').hidden = audioReady();
      $('start-camera').textContent = '안내 음성 시작';
    }
  }
}
$('start-camera').addEventListener('click', () => {
  lastGreeting = performance.now();
  void announce('greeting');
  void startCamera();
});
$('scan-camera').addEventListener('click', () => {
  void announce(mode);
  void startCamera();
});

$('issue-onsite').addEventListener('click', async () => {
  stopVoice();
  $('claim-qr').hidden = $('claim-link').hidden = true;
  $('claim-status').textContent = '발급 QR 준비 중';
  view('claim-view');
  void announce('issue');
  const version = viewVersion;
  try {
    const { image, url } = await api('tickets/issue', {});
    if (version !== viewVersion) return;
    const qr = $('claim-qr');
    qr.src = sheets ? await window.ticketQr.toDataURL(url, { width: 480, margin: 4 }) : image;
    await qr.decode();
    if (version !== viewVersion) return;
    const address = $('claim-link');
    address.textContent = url;
    qr.hidden = address.hidden = false;
    $('claim-status').textContent = '';
    const deadline = Date.now() + 15_000;
    claimTimer = setInterval(() => {
      const remaining = Math.ceil((deadline - Date.now()) / 1000);
      if (remaining <= 0) home();
      else if (remaining <= 10) $('claim-status').textContent = remaining + '초 후 처음 화면';
    }, 200);
  } catch (error) {
    if (error.status === 401) showLogin();
    if (version === viewVersion) $('claim-status').textContent = error.status ? error.message : '발급 화면을 열 수 없어요.';
  }
});
$('open-keypad').addEventListener('click', () => view('keypad'));
$('back-keypad').addEventListener('click', () => view('camera-view'));
for (const id of ['back-claim', 'back-scan']) $(id).addEventListener('click', home);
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
async function restoreSession() {
  $('resume-fullscreen').disabled = true;
  try {
    await api('session');
    $('resume-error').textContent = '';
    showStation();
  } catch (error) {
    if (error.status === 401) showLogin();
    else {
      restoringSession = true;
      login.hidden = true;
      $('resume-error').textContent = '입장 데스크 연결을 확인해 주세요.';
      updateFullscreen();
    }
  } finally { $('resume-fullscreen').disabled = false; }
}
void restoreSession();
