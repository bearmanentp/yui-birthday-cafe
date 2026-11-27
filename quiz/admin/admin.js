import { hundredPointScore, receiptPattern, request, scores } from '../api.js';

const select = id => document.getElementById(id);
const loginPanel = select('login-panel');
const loginForm = select('login-form');
const passwordForm = select('password-form');
const dashboard = select('dashboard');
const passwordInput = select('password');
const cameraButton = select('camera');
const fileInput = select('qr-file');
const preview = select('preview');
const manualForm = select('manual-form');
const searchForm = select('search-form');
const claimResult = select('claim-result');
const previous = select('previous');
const next = select('next');
const sessionKey = 'yui-quiz-operator-v2';
writeSession('yui-quiz-operator', null);
const claimKey = 'yui-quiz-pending-claim';
const dates = new Intl.DateTimeFormat('ko-KR', {
  timeZone: 'Asia/Seoul', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit'
});

let password = readSession(sessionKey) || '';
let pendingClaim = readSession(claimKey);
let page = 0;
let searchCode = '';
let listRequest = 0;
let scanner;
let cameraRun = 0;
let scanWork = false;
let redeeming = false;

function readSession(key) {
  try { return JSON.parse(sessionStorage.getItem(key)); } catch { return null; }
}

function writeSession(key, value) {
  try {
    if (value == null) sessionStorage.removeItem(key);
    else sessionStorage.setItem(key, JSON.stringify(value));
  } catch {
    // In-memory state still works when browser storage is unavailable.
  }
}

function setStatus(id, message) {
  const status = select(id);
  status.textContent = message;
  status.hidden = !message;
}

function unseal() {
  loginPanel.hidden = true;
  dashboard.hidden = false;
  passwordInput.value = '';
}

function lock(message = '') {
  password = '';
  writeSession(sessionKey, null);
  stopCamera();
  dashboard.hidden = true;
  loginPanel.hidden = false;
  claimResult.hidden = true;
  select('items').replaceChildren();
  select('pager').hidden = true;
  setStatus('scan-status', '');
  passwordForm.reset();
  select('password-settings').open = false;
  setStatus('password-status', '');
  setStatus('login-status', message);
}

function scoreText(item) {
  const points = scores.format(hundredPointScore(item.score, item.maximum)) + '점';
  return item.maximum === 100 ? points : points + ' (' + scores.format(item.score) + '/' + scores.format(item.maximum) + ')';
}

function renderList(result) {
  const rows = result.items.map(item => {
    const row = document.createElement('li');
    const code = document.createElement('code');
    code.textContent = item.code;
    const score = document.createElement('strong');
    score.textContent = scoreText(item);
    const date = document.createElement('small');
    date.textContent = item.submittedAt ? dates.format(new Date(item.submittedAt)) : '';
    const usage = document.createElement('small');
    usage.textContent = item.usedAt ? '사용 완료' : '미사용';
    row.append(code, score, date, usage);
    return row;
  });
  select('items').replaceChildren(...rows);
  setStatus('list-status', rows.length ? '' : '조회된 응시 결과가 없어요.');
  select('pager').hidden = !result.page && !result.hasMore;
  previous.disabled = result.page === 0;
  next.disabled = !result.hasMore;
}

async function loadList(targetPage = page) {
  const sequence = ++listRequest;
  setStatus('list-status', '점수를 불러오는 중이에요.');
  try {
    const result = await request({ action: 'adminList', password, code: searchCode, page: targetPage });
    if (sequence !== listRequest) return;
    if (result.error === 'unauthorized') {
      lock('운영 비밀번호를 확인해 주세요.');
      location.replace('../../admin.html?view=quiz');
      return;
    }
    if (!result.ok) throw new Error('Result lookup failed');
    page = result.page;
    unseal();
    renderList(result);
  } catch {
    if (sequence !== listRequest) return;
    setStatus('login-status', '연결을 확인한 뒤 다시 로그인해 주세요.');
    setStatus('list-status', '점수를 불러오지 못했어요. 새로고침을 눌러 주세요.');
  }
}

loginForm.addEventListener('submit', async event => {
  event.preventDefault();
  const button = loginForm.querySelector('button');
  button.disabled = true;
  setStatus('login-status', '');
  password = passwordInput.value.trim();
  searchCode = '';
  await loadList(0);
  if (!dashboard.hidden) writeSession(sessionKey, password);
  button.disabled = false;
});

select('logout').addEventListener('click', () => {
  ++listRequest;
  lock();
  location.replace('../../admin.html');
});

passwordForm.addEventListener('submit', async event => {
  event.preventDefault();
  const button = passwordForm.querySelector('button');
  if (button.disabled) return;
  const newPassword = select('new-password').value;
  if (newPassword !== select('confirm-password').value) {
    setStatus('password-status', '새 비밀번호가 서로 달라요.');
    return;
  }
  button.disabled = true;
  setStatus('password-status', '');
  try {
    const result = await request({
      action: 'adminChangePassword',
      password: select('current-password').value.trim(),
      newPassword
    });
    if (result.ok) {
      ++listRequest;
      lock('비밀번호를 변경했어요. 새 비밀번호로 로그인해 주세요.');
      location.replace('../../admin.html?view=quiz&changed=1');
      return;
    }
    const messages = {
      unauthorized: '현재 비밀번호를 확인해 주세요.',
      invalid: '앞뒤 공백 없이 새 비밀번호를 입력해 주세요.',
      unchanged: '현재와 다른 비밀번호를 입력해 주세요.'
    };
    setStatus('password-status', messages[result.error] || '잠시 뒤 다시 시도해 주세요.');
  } catch {
    setStatus('password-status', '변경 결과를 확인하지 못했어요. 새 비밀번호로 로그인해 확인해 주세요.');
  } finally {
    button.disabled = false;
  }
});

searchForm.addEventListener('submit', event => {
  event.preventDefault();
  const input = select('search-input').value.trim().toUpperCase();
  if (input && !receiptPattern.test(input)) {
    setStatus('list-status', 'YUI-로 시작하는 확인 코드를 입력해 주세요.');
    return;
  }
  searchCode = input;
  loadList(0);
});
previous.addEventListener('click', () => loadList(Math.max(0, page - 1)));
next.addEventListener('click', () => loadList(page + 1));
select('refresh').addEventListener('click', () => loadList());

function showClaim(result) {
  const { item, alreadyUsed } = result;
  claimResult.dataset.state = alreadyUsed ? 'used' : item.perfect ? 'reward' : 'done';
  select('claim-message').textContent = alreadyUsed ? '이미 사용 처리된 QR입니다.' :
    item.perfect ? '방문 특전 1세트 더 지급' : '사용 처리 완료';
  select('claim-score').textContent = scoreText(item);
  select('claim-code').textContent = item.code + (item.usedAt ? ' · ' + dates.format(new Date(item.usedAt)) : '');
  claimResult.hidden = false;
  claimResult.focus();
}

function stopCamera() {
  ++cameraRun;
  scanner?.destroy();
  scanner = undefined;
  cameraButton.textContent = '카메라로 스캔';
  select('camera-preview').hidden = true;
}

async function redeem(value) {
  if (redeeming) return;
  claimResult.hidden = true;
  const code = value.trim().toUpperCase();
  if (!receiptPattern.test(code)) {
    setStatus('scan-status', '유이덕력고사 QR 또는 확인 코드를 사용해 주세요.');
    return;
  }
  stopCamera();
  redeeming = true;
  select('claim-input').value = code;
  setStatus('scan-status', '사용 처리 중이에요.');
  if (pendingClaim?.code !== code) {
    pendingClaim = { code, claim: crypto.randomUUID() };
    writeSession(claimKey, pendingClaim);
  }
  try {
    const result = await request({ action: 'adminRedeem', password, ...pendingClaim });
    if (dashboard.hidden) return;
    if (result.error === 'unauthorized') {
      lock('운영 비밀번호를 확인해 주세요.');
      location.replace('../../admin.html?view=quiz');
      return;
    }
    if (result.error === 'not_found') {
      setStatus('scan-status', '등록된 응시 결과가 없어요.');
      return;
    }
    if (!result.ok) throw new Error('Redemption failed');
    pendingClaim = null;
    writeSession(claimKey, null);
    select('claim-input').value = '';
    setStatus('scan-status', '');
    showClaim(result);
    loadList();
  } catch {
    setStatus('scan-status', '처리 결과를 확인하지 못했어요. 같은 코드로 사용 처리를 다시 눌러 주세요.');
  } finally {
    redeeming = false;
  }
}

cameraButton.addEventListener('click', async () => {
  if (scanner) {
    stopCamera();
    setStatus('scan-status', '');
    return;
  }
  if (redeeming || scanWork) return;
  const run = ++cameraRun;
  scanWork = true;
  claimResult.hidden = true;
  setStatus('scan-status', '카메라를 여는 중이에요.');
  try {
    const { default: QrScanner } = await import('../vendor/qr-scanner.min.js');
    if (run !== cameraRun) return;
    // QrScanner collapses videos that are hidden when it initializes.
    select('camera-preview').hidden = false;
    scanner = new QrScanner(preview, result => redeem(result.data), {
      preferredCamera: 'environment',
      returnDetailedScanResult: true,
      onDecodeError: () => {}
    });
    cameraButton.textContent = '카메라 닫기';
    await scanner.start();
    if (run === cameraRun) setStatus('scan-status', '참가자의 QR을 화면에 비춰 주세요.');
  } catch {
    if (run !== cameraRun) return;
    stopCamera();
    setStatus('scan-status', '카메라를 열 수 없어요. 브라우저의 카메라 접근을 허용하거나 QR 사진 또는 확인 코드를 사용해 주세요.');
  } finally {
    scanWork = false;
  }
});

select('select-image').addEventListener('click', () => fileInput.click());
fileInput.addEventListener('change', async () => {
  const file = fileInput.files[0];
  fileInput.value = '';
  if (!file || redeeming) return;
  stopCamera();
  claimResult.hidden = true;
  setStatus('scan-status', 'QR 사진을 읽는 중이에요.');
  try {
    const { default: QrScanner } = await import('../vendor/qr-scanner.min.js');
    const result = await QrScanner.scanImage(file, { returnDetailedScanResult: true });
    if (!dashboard.hidden) await redeem(result.data);
  } catch {
    setStatus('scan-status', '사진에서 QR을 읽지 못했어요. 확인 코드를 직접 입력해 주세요.');
  }
});

manualForm.addEventListener('submit', event => {
  event.preventDefault();
  redeem(select('claim-input').value);
});
window.addEventListener('pagehide', () => {
  dashboard.hidden = true;
  stopCamera();
});
window.addEventListener('pageshow', event => { if (event.persisted) location.reload(); });
if (password) loadList();
else location.replace('../../admin.html?view=quiz');
