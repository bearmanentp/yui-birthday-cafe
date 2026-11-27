import { select, element } from './common.js';

const gallery = select('#gallery');
const letters = select('#letters');
const empty = select('.letter-empty', letters);
const galleryArt = [...gallery.querySelectorAll('.picture')].map(node => node.cloneNode(true));
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
const letterLifetime = 12 * 60_000;
const letterLimit = 3;
let galleryPage = 0;
let galleryVersion = 0;
let photoKey = '';
let requestedPhotoKey = '';
const visibleLetters = new Map();

const imageLoads = new WeakMap();

function image(url, alt, fallback, loadImage) {
  const node = element('img');
  if (loadImage) {
    imageLoads.set(node, loadImage().then(source => { node.src = source; }, () => {}));
  } else {
    node.src = url;
  }
  node.alt = alt;
  if (fallback) node.addEventListener('error', () => { node.src = fallback; }, { once: true });
  return node;
}

function galleryCard(item) {
  const card = element('figure', 'picture');
  card.dataset.id = item.id;
  card.append(image(item.image, item.nickname + '의 사진', item.fallbackImage, item.loadImage), element('figcaption', '', item.nickname));
  return card;
}

function letterCard(item) {
  const card = element('article', 'note' + (item.image ? ' with-image' : ''));
  const length = item.image ? 120 : 315;
  const message = Array.from(item.message);
  const excerpt = message.length > length ? message.slice(0, length).join('').trimEnd() + '…' : item.message;
  card.append(element('blockquote', '', excerpt));
  if (item.image) card.append(image(item.image, '편지에 첨부된 사진', item.fallbackImage, item.loadImage));
  card.append(element('cite', '', '— ' + item.nickname));
  return card;
}

export function renderLetters(wall, now) {
  const approved = new Set(wall.map(item => item.id));
  const active = wall.filter(item => item.kind === 'letter' && now - item.published < letterLifetime).slice(0, letterLimit);
  const activeIds = new Set(active.map(item => item.id));
  letters.dataset.count = active.length;
  empty.classList.toggle('empty-hidden', active.length > 0);
  empty.setAttribute('aria-hidden', String(active.length > 0));

  for (const [id, slot] of visibleLetters) {
    if (activeIds.has(id)) continue;
    if (!approved.has(id) || reducedMotion.matches) {
      slot.remove();
      visibleLetters.delete(id);
      continue;
    }
    if (slot.classList.contains('leaving')) continue;
    slot.classList.add('leaving');
    slot.setAttribute('aria-hidden', 'true');
    setTimeout(() => {
      if (!slot.classList.contains('leaving')) return;
      slot.remove();
      if (visibleLetters.get(id) === slot) visibleLetters.delete(id);
    }, 1200);
  }

  active.forEach((item, index) => {
    let slot = visibleLetters.get(item.id);
    if (!slot) {
      slot = element('div', 'note-slot');
      slot.dataset.id = item.id;
      slot.append(letterCard(item));
      letters.append(slot);
      visibleLetters.set(item.id, slot);
    }
    slot.dataset.slot = index;
    slot.removeAttribute('aria-hidden');
    slot.classList.remove('leaving');
  });
}

export async function renderGallery(wall, { advance = false, reset = false } = {}) {
  if (reset) galleryPage = 0;
  if (advance) galleryPage += 1;
  const photos = wall.filter(item => item.kind === 'photo' && item.image);
  const start = photos.length <= 2 ? 0 : (galleryPage * 2) % photos.length;
  const items = photos.length ? [photos[start], photos[(start + 1) % photos.length]] : [];
  if (photos.length === 1) items.pop();
  const key = items.map(item => item.id + ':' + item.image).join('/');
  const approved = new Set(photos.map(item => item.id));
  for (const old of gallery.querySelectorAll('.picture[data-id]')) {
    if (!approved.has(old.dataset.id)) old.remove();
  }
  if (key === requestedPhotoKey) return;
  requestedPhotoKey = key;
  const version = ++galleryVersion;
  if (key === photoKey) return;
  const incoming = element('div', 'gallery-slide');
  if (items.length) {
    incoming.append(...items.map(galleryCard));
    if (items.length === 1) incoming.append(galleryArt[1].cloneNode(true));
  } else {
    incoming.append(...galleryArt.map(card => card.cloneNode(true)));
  }
  await Promise.allSettled([...incoming.querySelectorAll('img')].map(async img => {
    await imageLoads.get(img);
    await img.decode();
  }));
  if (version !== galleryVersion) return;
  photoKey = key;
  const previous = gallery.lastElementChild;
  for (const slide of gallery.children) {
    if (slide !== previous) slide.remove();
  }
  gallery.append(incoming);
  if (reducedMotion.matches || !previous?.childElementCount) {
    previous?.remove();
    return;
  }
  const timing = { duration: 1000, easing: 'cubic-bezier(.24,.74,.26,1)', fill: 'both' };
  previous.setAttribute('aria-hidden', 'true');
  const outgoing = previous.animate([{ opacity: 1, transform: 'translateX(0)' }, { opacity: 0, transform: 'translateX(-24%)' }], timing);
  incoming.animate([{ opacity: 0, transform: 'translateX(24%)' }, { opacity: 1, transform: 'translateX(0)' }], timing);
  outgoing.finished.then(() => previous.remove(), () => previous.remove());
}

