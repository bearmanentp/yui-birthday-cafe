import { select, request, seoulTime } from './common.js';
import { ScreenAudio } from './screen-audio.js';
import { renderGallery, renderLetters } from './screen-wall.js?v=f27eb78e4d50';

const approvedFeed = select('meta[name=approved-feed]')?.content;
const staticScreen = Boolean(select('meta[name=static-screen]'));
const audio = new ScreenAudio(message => { select('#sound-status').textContent = message; });
const mutedMotion = matchMedia('(prefers-reduced-motion: reduce)');
const frame = select('#announcement');
const sample = '잠시 후, 유이의 생일 파티를 시작합니다. 모두 함께 즐겨 주세요!';
let wall = [];
let schedule = [];
let offset = 0;
let refreshTime = 0;
let joinUrl;
let commandKey;
let announcing;
const announced = new Set(JSON.parse(sessionStorage.getItem('yui-announced') || '[]'));
const demo = new URLSearchParams(location.search).get('demo') === '1';

function updateWall(items, now) {
  const before = wall.filter(item => item.kind === 'photo').map(item => item.id).join('/');
  wall = items;
  const after = wall.filter(item => item.kind === 'photo').map(item => item.id).join('/');
  void renderGallery(wall, { reset: before !== after });
  renderLetters(wall, now);
}

let initialLetterIds;
const initialWallTime = Date.now();
async function refreshApproved() {
  try {
    const result = await request(approvedFeed + '?action=approved', { signal: AbortSignal.timeout(10000) });
    if (!result.ok || !Array.isArray(result.approved)) throw new Error('Invalid approved feed');
    initialLetterIds ??= new Set(result.approved.filter(item => item.kind === 'letter').slice(0, 3).map(item => item.id));
    const items = result.approved.map(item => ({
      ...item,
      published: initialLetterIds.has(item.id) ? Math.max(item.published, initialWallTime) : item.published,
      ...(item.image === 'drive' ? { loadImage: () => loadApprovedPhoto(item.id) } : {})
    }));
    updateWall(items, Date.now());
    select('#sound-status').textContent = '';
  } catch {
    select('#sound-status').textContent = '승인 목록을 불러오는 중이에요.';
  } finally {
    setTimeout(refreshApproved, 10000);
  }
}

const approvedImages = new Map();
function loadApprovedPhoto(id) {
  if (!approvedImages.has(id)) {
    const pending = request(approvedFeed + '?action=image&id=' + encodeURIComponent(id), { signal: AbortSignal.timeout(12000) })
      .then(result => {
        if (!result.ok || !['image/jpeg', 'image/png', 'image/webp'].includes(result.type)) throw new Error('Invalid approved image');
        return 'data:' + result.type + ';base64,' + result.image;
      }).catch(error => {
        approvedImages.delete(id);
        throw error;
      });
    approvedImages.set(id, pending);
  }
  return approvedImages.get(id);
}

async function refresh() {
  try {
    const state = await request('/api/screen', { signal: AbortSignal.timeout(5500) });
    offset = state.now - Date.now();
    if (!refreshTime) refreshTime = state.now;
    schedule = state.schedule;
    updateWall(state.approved, state.now);
    audio.update(state);
    if (state.joinUrl !== joinUrl) {
      joinUrl = state.joinUrl;
      select('#join-link').href = joinUrl;
      select('#qr').src = '/api/qr?url=' + encodeURIComponent(joinUrl);
    }
    const command = state.command;
    if (command && command.key !== commandKey) {
      commandKey = command.key;
      if (command.action === 'play') audio.play(state.tracks.find(track => track.id === command.id) || audio.current || state.tracks[0]);
      if (command.action === 'pause') audio.pause();
      if (command.action === 'next' && audio.enabled && command.at > refreshTime - 8000) audio.next();
      if (command.action === 'test' && command.at > refreshTime - 8000) {
        if (audio.enabled) audio.announce('/api/voice/sample', sample);
        else audio.report('안내 음성을 테스트하려면 현장 소리를 켜 주세요.');
      }
    }
    showSchedule();
  } catch {
    if (!refreshTime) select('#sound-status').textContent = '현장 서버 연결을 확인해 주세요.';
  } finally {
    setTimeout(refresh, 3500);
  }
}

function showSchedule() {
  const now = Date.now() + offset;
  const active = schedule.find(item => now >= item.starts && now < (item.ends || item.starts + 90_000));
  const soon = schedule.find(item => now < item.starts && now >= item.starts - item.lead * 60_000);
  const demoEvent = demo && !soon && !active ? schedule.find(item => item.id === '28-1') : null;
  const event = soon || active || demoEvent;
  frame.hidden = !event;
  if (!event) return;
  select('#announcement-tag').textContent = soon || demoEvent ? '곧 시작' : '지금 진행';
  select('#announcement-title').textContent = event.title;
  select('#announcement-time').textContent = seoulTime.format(event.starts);

  const spoken = soon || (active && now - active.starts < 30_000 ? active : null);
  if (!spoken || !audio.enabled) return;
  const key = spoken.id + ':' + spoken.starts;
  if (announced.has(key) || announcing === key || audio.speaking) return;
  announcing = key;
  const title = spoken.title.replaceAll('&', ' 및 ');
  const speech = '잠시 후, ' + title + (title === '마감' ? '입니다.' : ' 일정이 시작됩니다.');
  audio.announce('/api/voice/' + encodeURIComponent(spoken.id), speech).then(success => {
    if (success) {
      announced.add(key);
      sessionStorage.setItem('yui-announced', JSON.stringify([...announced].slice(-100)));
    }
  }).finally(() => { announcing = null; });
}

const poses = [...document.querySelectorAll('.pose')];
let portrait = 0;
let visible = 0;
let swapping = false;
setInterval(async () => {
  if (mutedMotion.matches || swapping) return;
  swapping = true;
  const next = (portrait + 1) % 5;
  const incoming = poses[1 - visible];
  incoming.src = (staticScreen ? './' : '/') + 'assets/yui-' + next + '.webp';
  try {
    await incoming.decode();
    incoming.classList.add('shown');
    poses[visible].classList.remove('shown');
    visible = 1 - visible;
    portrait = next;
  } catch { /* Keep the previous frame if the new artwork cannot be loaded. */ }
  finally { swapping = false; }
}, 28_000);

select('#sound')?.addEventListener('click', () => {
  audio.enable();
  select('#sound').textContent = '소리 켜짐 · 재생';
  showSchedule();
});
select('#full').addEventListener('click', async () => {
  if (document.fullscreenElement) await document.exitFullscreen();
  else await document.body.requestFullscreen();
});
document.addEventListener('fullscreenchange', () => {
  select('#full').textContent = document.fullscreenElement ? '전체 화면 종료' : '전체 화면';
  if (document.fullscreenElement) document.activeElement?.blur();
});
setInterval(() => void renderGallery(wall, { advance: true }), 12_000);
setInterval(() => { showSchedule(); renderLetters(wall, Date.now() + offset); }, 1000);
if (staticScreen) {
  if (approvedFeed) refreshApproved();
  request('./schedule.json').then(items => {
    schedule = items;
    showSchedule();
  }).catch(() => { select('#sound-status').textContent = '행사 일정을 불러올 수 없어요.'; });
} else {
  refresh();
}
