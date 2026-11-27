import { request, scores } from './api.js';

const storageKey = 'yui-birthday-quiz-2026';
const select = id => document.getElementById(id);
const form = select('exam');
const results = select('result');
const questions = select('questions');
const notice = select('notice');
const noticeTitle = select('notice-title');
const noticeDetail = select('notice-detail');
const retry = select('retry');
const feedback = select('feedback');
const submit = select('submit');
const progress = select('progress');
const cover = select('cover');
const start = select('start');
const messages = {
  waiting: ['시험 준비 중이에요', '접수가 시작되면 이곳에서 문제를 풀 수 있어요.'],
  closed: ['시험이 마감됐어요', '참여해 주셔서 감사합니다.'],
  changed: ['시험지가 바뀌었어요', '새로 불러온 문제를 확인하고 답안을 제출해 주세요.'],
  unavailable: ['시험지를 불러오지 못했어요', '잠시 뒤 다시 확인해 주세요.']
};
let saved = loadSaved();
let exam;

function loadSaved() {
  try {
    const value = JSON.parse(localStorage.getItem(storageKey));
    if (typeof value?.attempt === 'string') return value;
  } catch {
    // The quiz still works when browser storage is unavailable.
  }
  return { attempt: crypto.randomUUID() };
}

function save() {
  try {
    localStorage.setItem(storageKey, JSON.stringify(saved));
  } catch {
    // Keep the current attempt in memory.
  }
}

function showNotice(title, detail = '', canRetry = false) {
  cover.hidden = false;
  notice.hidden = false;
  form.hidden = true;
  noticeTitle.textContent = title;
  noticeDetail.textContent = detail;
  noticeDetail.hidden = !detail;
  retry.hidden = !canRetry;
}

function showResult(result) {
  notice.hidden = true;
  cover.hidden = true;
  form.hidden = true;
  results.hidden = false;
  select('score').textContent = scores.format(result.score) + '점 / ' + scores.format(result.maximum) + '점';
  select('receipt').textContent = result.code;
  select('reward').hidden = result.score !== result.maximum;
  showReceiptQr(result.code);
  select('result-title').focus();
}

async function showReceiptQr(code) {
  try {
    const { default: makeQr } = await import('./vendor/qrcode-generator.mjs');
    const qr = makeQr(0, 'M');
    qr.addData(code, 'Alphanumeric');
    qr.make();

    const canvas = select('receipt-qr');
    const cell = 12;
    const quietZone = 4;
    const size = qr.getModuleCount();
    canvas.width = canvas.height = (size + quietZone * 2) * cell;
    const context = canvas.getContext('2d');
    context.fillStyle = '#fff';
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.fillStyle = '#000';
    for (let row = 0; row < size; row++) {
      for (let column = 0; column < size; column++) {
        if (qr.isDark(row, column)) {
          context.fillRect((column + quietZone) * cell, (row + quietZone) * cell, cell, cell);
        }
      }
    }
    const download = select('receipt-download');
    download.href = canvas.toDataURL('image/png');
    download.download = '유이덕력고사-' + code + '.png';
    select('qr-panel').hidden = false;
  } catch {
    select('receipt-instructions').textContent = '스태프에게 아래 확인 코드를 보여 주세요.';
  }
}
function questionCard(question, index, chosen) {
  const card = document.createElement('div');
  card.className = 'question';
  const fieldset = document.createElement('fieldset');
  const legend = document.createElement('legend');
  const number = document.createElement('span');
  number.className = 'question-number';
  number.textContent = (index + 1) + '.';
  const prompt = document.createElement('span');
  prompt.className = 'question-text';
  prompt.textContent = question.prompt;
  const points = document.createElement('span');
  points.className = 'question-points';
  points.textContent = '[' + scores.format(question.points) + '점]';
  legend.append(number, prompt, points);
  fieldset.append(legend);

  question.choices.forEach((choice, choiceIndex) => {
    const label = document.createElement('label');
    label.className = 'choice';
    const input = document.createElement('input');
    input.type = 'radio';
    input.name = 'q' + index;
    input.value = String(choiceIndex + 1);
    input.required = true;
    input.checked = chosen === choiceIndex + 1;
    const text = document.createElement('span');
    text.textContent = choice;
    const mark = document.createElement('span');
    mark.className = 'choice-mark';
    mark.setAttribute('aria-hidden', 'true');
    mark.textContent = ['①', '②', '③', '④', '⑤'][choiceIndex];
    label.append(input, mark, text);
    fieldset.append(label);
  });
  card.append(fieldset);
  return card;
}

function getAnswers() {
  const data = new FormData(form);
  return exam.questions.map((_, index) => Number(data.get('q' + index)) || null);
}

function updateProgress() {
  const answered = getAnswers().filter(Boolean).length;
  progress.textContent = exam.questions.length + '문항 중 ' + answered + '문항 응답';
}

async function loadExam(changed = false) {
  start.disabled = true;
  showNotice('시험지를 불러오는 중이에요');
  let response;
  try {
    response = await request();
  } catch {
    response = { ok: false, error: 'unavailable' };
  }
  if (!response.ok) {
    showNotice(...(messages[response.error] || messages.unavailable), true);
    return;
  }

  exam = response;
  const draft = saved.version === exam.version ? saved.answers || [] : [];
  questions.replaceChildren(...exam.questions.map((question, index) => questionCard(question, index, draft[index])));
  notice.hidden = true;
  results.hidden = true;
  feedback.textContent = changed ? messages.changed[1] : '';
  feedback.hidden = !changed;
  select('question-count').textContent = exam.questions.length + '문항';
  start.disabled = false;
  if (changed) startExam();
}

function startExam() {
  cover.hidden = true;
  notice.hidden = true;
  form.hidden = false;
  updateProgress();
  select('exam-title').focus();
}

start.addEventListener('click', startExam);
retry.addEventListener('click', () => loadExam());
form.addEventListener('change', () => {
  saved = { attempt: saved.attempt, version: exam.version, answers: getAnswers() };
  save();
  updateProgress();
});

form.addEventListener('submit', async event => {
  event.preventDefault();
  if (submit.disabled) return;
  saved = { attempt: saved.attempt, version: exam.version, answers: getAnswers() };
  save();
  submit.disabled = true;
  questions.inert = true;
  submit.textContent = '채점 중이에요';
  feedback.hidden = true;
  try {
    const result = await request(saved);
    if (result.ok) {
      saved = { attempt: saved.attempt, result };
      save();
      showResult(result);
    } else if (result.error === 'changed') {
      await loadExam(true);
    } else if (['closed', 'waiting'].includes(result.error)) {
      showNotice(...messages[result.error], true);
      noticeTitle.focus();
    } else {
      throw new Error('Grading failed');
    }
  } catch {
    feedback.textContent = '제출 결과를 확인하지 못했어요. 답안 제출하기를 다시 눌러 주세요.';
    feedback.hidden = false;
  } finally {
    submit.disabled = false;
    questions.inert = false;
    submit.textContent = '답안 제출하기';
  }
});

save();
if (saved.result) showResult(saved.result);
else loadExam();
