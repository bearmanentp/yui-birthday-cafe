export const select = (selector, scope = document) => scope.querySelector(selector);
export function element(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text != null) node.textContent = text;
  return node;
}
export async function request(url, { method = 'GET', data, signal } = {}) {
  const isForm = data instanceof FormData;
  const response = await fetch(url, {
    method, signal, cache: 'no-store',
    ...(data == null ? {} : { body: isForm ? data : JSON.stringify(data) }),
    ...(data == null || isForm ? {} : { headers: { 'Content-Type': 'application/json' } })
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) throw Object.assign(new Error(payload.error || '요청을 완료하지 못했어요.'), { status: response.status });
  return payload;
}
export const seoulTime = new Intl.DateTimeFormat('ko-KR', { timeZone: 'Asia/Seoul', hour12: false, hour: '2-digit', minute: '2-digit' });
export function setFeedback(node, message, error = false) {
  node.hidden = !message;
  node.textContent = message;
  node.classList.toggle('error', error);
}
