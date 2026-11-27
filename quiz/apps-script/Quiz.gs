const QUIZ_HEADERS = ['문제', '보기 1', '보기 2', '보기 3', '보기 4', '정답 번호', '배점', '보기 5'];
const ATTEMPT_ID = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;

function doGet() {
  return respond_(book => {
    const exam = readExam_(book);
    if (!exam.ok) return exam;
    return {
      ok: true,
      version: exam.version,
      questions: exam.questions.map(({ prompt, choices, points }) => ({ prompt, choices, points }))
    };
  });
}

function doPost(event) {
  return respond_(book => {
    const body = event.postData?.contents;
    if (!body || body.length > 10000) return { ok: false, error: 'invalid' };
    let request;
    try {
      request = JSON.parse(body);
    } catch {
      return { ok: false, error: 'invalid' };
    }
    if (['adminList', 'adminRedeem', 'adminChangePassword'].includes(request?.action)) {
      return quizAdmin_(book, request);
    }
    if (typeof request?.attempt !== 'string' || !ATTEMPT_ID.test(request.attempt)) {
      return { ok: false, error: 'invalid' };
    }

    return withQuizLock_(() => grade_(book, request));
  });
}

function withQuizLock_(action) {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(12000)) return { ok: false, error: 'busy' };
  try {
    return action();
  } finally {
    lock.releaseLock();
  }
}

function respond_(action) {
  let result;
  try {
    result = action(SpreadsheetApp.openById(QUIZ_SHEET_ID));
  } catch (error) {
    console.error(error.message);
    result = { ok: false, error: 'unavailable' };
  }
  return ContentService.createTextOutput(JSON.stringify(result)).setMimeType(ContentService.MimeType.JSON);
}

function readExam_(book) {
  const status = book.getSheetByName('설정').getRange('B2').getDisplayValue().trim();
  if (status !== '접수 중') return { ok: false, error: status === '마감' ? 'closed' : 'waiting' };

  const sheet = book.getSheetByName('문제');
  const rows = sheet.getRange(1, 1, Math.max(1, sheet.getLastRow()), QUIZ_HEADERS.length).getDisplayValues();
  const [headers, ...entries] = rows;
  if (!QUIZ_HEADERS.slice(0, 7).every((header, index) => header === headers[index]) || (headers[7] && headers[7] !== QUIZ_HEADERS[7])) throw new Error('문제 탭의 제목 행을 확인하세요.');

  const questions = [];
  for (const [index, row] of entries.entries()) {
    const [prompt, first, second, third, fourth, answerText, pointsText, fifth] = row.map(value => value.trim());
    if (!row.some(value => value.trim())) continue;
    const choices = [first, second, third, fourth, fifth];
    while (choices.length && !choices.at(-1)) choices.pop();
    const answer = Number(answerText);
    const points = Number(pointsText);
    if (!prompt || choices.length !== 5 || choices.some(choice => !choice) ||
        !/^[1-5]$/.test(answerText) || answer > choices.length ||
        !/^\d+$/.test(pointsText) || !Number.isSafeInteger(points) || points < 1) {
      throw new Error(`문제 탭의 ${index + 2}행을 확인하세요.`);
    }
    questions.push({ prompt, choices, answer, points });
  }
  if (!questions.length) return { ok: false, error: 'waiting' };

  const maximum = questions.reduce((total, question) => total + question.points, 0);
  if (!Number.isSafeInteger(maximum)) throw new Error('전체 배점이 너무 큽니다.');
  // Key the version so it cannot be used to test guesses about the private answer key.
  const signature = Utilities.computeHmacSha256Signature(JSON.stringify(questions), QUIZ_VERSION_KEY);
  const version = Utilities.base64EncodeWebSafe(signature).replace(/=+$/, '');
  return { ok: true, questions, maximum, version };
}

function grade_(book, request) {
  const sheet = book.getSheetByName('응시 결과');
  const count = sheet.getLastRow() - 1;
  const receipt = count > 0 && sheet.getRange(2, 6, count, 1).createTextFinder(request.attempt)
    .matchEntireCell(true).findNext();
  if (receipt) {
    const [code, score, maximum] = sheet.getRange(receipt.getRow(), 2, 1, 3).getValues()[0];
    return { ok: true, code, score, maximum };
  }

  const exam = readExam_(book);
  if (!exam.ok) return exam;
  if (request.version !== exam.version) return { ok: false, error: 'changed' };
  if (!Array.isArray(request.answers) || request.answers.length !== exam.questions.length ||
      exam.questions.some((question, index) => !Number.isInteger(request.answers[index]) ||
        request.answers[index] < 1 || request.answers[index] > question.choices.length)) {
    return { ok: false, error: 'invalid' };
  }

  const score = exam.questions.reduce((total, question, index) =>
    total + (request.answers[index] === question.answer ? question.points : 0), 0);
  const code = 'YUI-' + Utilities.getUuid().replace(/-/g, '').slice(0, 12).toUpperCase();
  sheet.appendRow([new Date(), code, score, exam.maximum, score === exam.maximum ? '만점' : '', request.attempt]);
  SpreadsheetApp.flush();
  return { ok: true, code, score, maximum: exam.maximum };
}
