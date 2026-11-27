const endpoint = 'https://script.google.com/macros/s/AKfycbxnAeMtwoFNxCVexqmdnEcTpbhRmyIfx8w_5W2VzVw8E8iW-Fz6PscHiU9aH9jOC8NSMQ/exec';

export const scores = new Intl.NumberFormat('ko-KR');
export const receiptPattern = /^YUI-[A-F0-9]{12}$/;

export async function request(body) {
  const options = body ? { method: 'POST', body: JSON.stringify(body) } : {};
  const response = await fetch(endpoint, { ...options, signal: AbortSignal.timeout(30000), cache: 'no-store' });
  if (!response.ok) throw new Error('Quiz request failed');
  return response.json();
}

export function hundredPointScore(score, maximum) {
  if (score === maximum) return 100;
  return Math.min(99.9, Math.floor((score / maximum) * 1000) / 10);
}
