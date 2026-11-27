import { select, request, setFeedback } from './common.js';

const backend = select('meta[name=submission-backend]')?.content || '';
const appsScript = backend.startsWith('https://script.google.com/macros/s/');
const form = select('#join-form');
const image = form.elements.image;
const preview = select('#preview');
const feedback = select('#feedback');
const directJoin = select('#direct-join');
if (backend && !appsScript) select('a', directJoin).href = backend + '/join';
const success = select('#success');
const button = select('button[type=submit]', form);
let previewUrl;

function updateType() {
  const letter = form.elements.kind.value === 'letter';
  select('#message-field').hidden = !letter;
  form.elements.message.required = letter;
  form.elements.message.disabled = !letter;
  image.required = !letter;
  select('#file-label').textContent = letter ? '사진 첨부 (선택)' : '유이 또는 케이온 사진';
}
function updatePreview() {
  if (previewUrl) URL.revokeObjectURL(previewUrl);
  const file = image.files[0];
  preview.hidden = true;
  preview.removeAttribute('src');
  if (!file) return;
  previewUrl = URL.createObjectURL(file);
  preview.src = previewUrl;
}
preview.addEventListener('load', () => { preview.hidden = false; });
preview.addEventListener('error', () => { preview.hidden = true; });
form.addEventListener('change', event => {
  if (event.target.name === 'kind') updateType();
  if (event.target === image) updatePreview();
  setFeedback(feedback, '');
});

async function imageForUpload(file) {
  if (!file || !(/hei[cf]|\.hei[cf]$/i.test(file.type + file.name))) return file;
  try {
    const bitmap = await createImageBitmap(file);
    const factor = Math.min(1, 1500 / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(bitmap.width * factor));
    canvas.height = Math.max(1, Math.round(bitmap.height * factor));
    canvas.getContext('2d').drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    bitmap.close();
    const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/jpeg', .9));
    return blob ? new File([blob], 'photo.jpg', { type: 'image/jpeg' }) : file;
  } catch { return file; }
}

form.addEventListener('submit', async event => {
  event.preventDefault();
  button.disabled = true;
  directJoin.hidden = true;
  setFeedback(feedback, '보내는 중이에요…');
  try {
    const data = new FormData(form);
    const file = await imageForUpload(image.files[0]);
    if (file?.size > (appsScript ? 5 : 12) * 1024 * 1024) throw new Error('사진 용량을 ' + (appsScript ? 5 : 12) + 'MB 이하로 줄여 주세요.');
    if (file) data.set('image', file);
    else data.delete('image');
    if (appsScript) {
      const values = Object.fromEntries(data);
      values.image = file ? await new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result).split(',')[1]);
        reader.onerror = () => reject(new Error('사진을 읽을 수 없어요.'));
        reader.readAsDataURL(file);
      }) : '';
      const response = await fetch(backend, {
        method: 'POST', body: JSON.stringify({ ...values, action: 'submit' }), signal: AbortSignal.timeout(50_000)
      });
      const result = await response.json();
      if (!response.ok || !result.ok) throw new Error(result.error || '접수를 완료하지 못했어요.');
    } else {
      await request(backend + '/api/submissions', { method: 'POST', data, signal: AbortSignal.timeout(50_000) });
    }
    form.reset();
    updateType();
    updatePreview();
    setFeedback(feedback, '');
    form.hidden = true;
    success.hidden = false;
    select('h2', success).focus();
  } catch (error) {
    if (backend && !appsScript && error instanceof TypeError) directJoin.hidden = false;
    setFeedback(feedback, error.name === 'TimeoutError' ? '응답 시간이 길어졌어요. 연결을 확인해 주세요.' : error.message, true);
  } finally { button.disabled = false; }
});
select('#send-again').addEventListener('click', () => {
  success.hidden = true;
  form.hidden = false;
  select('input[name=kind]:checked', form).focus();
});
updateType();



