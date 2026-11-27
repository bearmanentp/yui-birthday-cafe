import { select, element } from './common.js';

const letterWalls = ['#letters', '#letters-left'].map(selector => select(selector));
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
const letterLifetime = 12 * 60_000;
const visibleLetters = new Map();

function letterCard(item) {
  const card = element('article', 'note');
  const length = 315;
  const message = Array.from(item.message);
  const excerpt = message.length > length ? message.slice(0, length).join('').trimEnd() + '…' : item.message;
  card.append(element('blockquote', '', excerpt));
  card.append(element('cite', '', '— ' + item.nickname));
  return card;
}

export function renderLetters(wall, now) {
  const approved = new Set(wall.map(item => item.id));
  const active = wall.filter(item => item.kind === 'letter' && now - item.published < letterLifetime).slice(0, 6);
  const activeIds = new Set(active.map(item => item.id));
  for (const [index, letters] of letterWalls.entries()) {
    const count = active.filter((_, position) => position % 2 === index).length;
    const empty = select('.letter-empty', letters);
    letters.dataset.count = count;
    empty.classList.toggle('empty-hidden', count > 0);
    empty.setAttribute('aria-hidden', String(count > 0));
  }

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
      visibleLetters.set(item.id, slot);
    }
    const letters = letterWalls[index % 2];
    if (slot.parentNode !== letters) letters.append(slot);
    slot.dataset.slot = Math.floor(index / 2);
    slot.removeAttribute('aria-hidden');
    slot.classList.remove('leaving');
  });
}


