const QUIZ_RECEIPT = /^YUI-[A-F0-9]{12}$/;
const QUIZ_LIST_SIZE = 30;

function quizAdmin_(book, request) {
  if (request.action === 'adminChangePassword') {
    return withQuizLock_(() => changeQuizPassword_(book, request));
  }
  const expected = book.getSheetByName('설정').getRange('B8').getDisplayValue().trim();
  if (!quizPasswordMatches_(expected, request.password)) {
    return { ok: false, error: 'unauthorized' };
  }

  const sheet = book.getSheetByName('응시 결과');
  if (request.action === 'adminList') return listQuizResults_(sheet, request);
  if (typeof request.code !== 'string' || !QUIZ_RECEIPT.test(request.code) ||
      typeof request.claim !== 'string' || !ATTEMPT_ID.test(request.claim)) {
    return { ok: false, error: 'invalid' };
  }
  return withQuizLock_(() => redeemQuizResult_(sheet, request));
}

function quizPasswordMatches_(expected, password) {
  if (expected.length < 12 || typeof password !== 'string' || password.length !== expected.length) return false;
  let difference = 0;
  for (let index = 0; index < expected.length; index++) difference |= expected.charCodeAt(index) ^ password.charCodeAt(index);
  return difference === 0;
}

function changeQuizPassword_(book, request) {
  const cell = book.getSheetByName('설정').getRange('B8');
  const current = cell.getDisplayValue().trim();
  if (!quizPasswordMatches_(current, request.password)) return { ok: false, error: 'unauthorized' };
  const next = request.newPassword;
  if (typeof next !== 'string' || next.length < 12 || next.length > 128 ||
      next !== next.trim() || /[\u0000-\u001f\u007f]/.test(next)) return { ok: false, error: 'invalid' };
  if (next === current) return { ok: false, error: 'unchanged' };
  cell.setRichTextValue(SpreadsheetApp.newRichTextValue().setText(next).build());
  SpreadsheetApp.flush();
  return { ok: true };
}

function findQuizResult_(sheet, code) {
  const count = sheet.getLastRow() - 1;
  return count > 0 && sheet.getRange(2, 2, count, 1).createTextFinder(code).matchEntireCell(true).findNext();
}

function quizResult_([submitted, code, score, maximum, , , usedAt]) {
  return {
    code, score, maximum,
    submittedAt: submitted instanceof Date ? submitted.toISOString() : null,
    usedAt: usedAt instanceof Date ? usedAt.toISOString() : (usedAt ? String(usedAt) : null),
    perfect: maximum > 0 && score === maximum
  };
}

function listQuizResults_(sheet, request) {
  if (request.code) {
    if (typeof request.code !== 'string' || !QUIZ_RECEIPT.test(request.code)) return { ok: false, error: 'invalid' };
    const match = findQuizResult_(sheet, request.code);
    const items = match ? sheet.getRange(match.getRow(), 1, 1, 7).getValues().map(quizResult_) : [];
    return { ok: true, items, page: 0, hasMore: false };
  }

  const count = Math.max(0, sheet.getLastRow() - 1);
  const page = Number.isSafeInteger(request.page) && request.page >= 0 ? request.page : 0;
  const end = count - page * QUIZ_LIST_SIZE;
  const size = Math.max(0, Math.min(end, QUIZ_LIST_SIZE));
  const items = size ? sheet.getRange(end - size + 2, 1, size, 7).getValues().reverse()
    .filter(row => row[1]).map(quizResult_) : [];
  return { ok: true, items, page, hasMore: end > QUIZ_LIST_SIZE };
}

function redeemQuizResult_(sheet, request) {
  const match = findQuizResult_(sheet, request.code);
  if (!match) return { ok: false, error: 'not_found' };

  const rowNumber = match.getRow();
  const row = sheet.getRange(rowNumber, 1, 1, 8).getValues()[0];
  if (row[6]) {
    return { ok: true, item: quizResult_(row), alreadyUsed: row[7] !== request.claim };
  }

  const now = new Date();
  sheet.getRange(rowNumber, 7, 1, 2).setValues([[now, request.claim]]);
  SpreadsheetApp.flush();
  row[6] = now;
  return { ok: true, item: quizResult_(row), alreadyUsed: false };
}
