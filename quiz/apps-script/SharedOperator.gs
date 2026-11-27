function sharedOperatorMatches_(password) {
  const expected = SpreadsheetApp.openById(QUIZ_SHEET_ID).getSheetByName('설정').getRange('B8').getDisplayValue().trim();
  return operatorPasswordAllowed_(expected, password);
}

function operatorPasswordAllowed_(expected, password, alreadyLocked = false) {
  if (!expected) return false;
  if (expected.length >= 12 && !/^\d+$/.test(expected)) return operatorPasswordEquals_(expected, password);
  const check = () => {
    const properties = PropertiesService.getScriptProperties();
    const key = 'QUIZ_PIN_ATTEMPTS';
    const now = Date.now();
    let { expires = 0, count = 0 } = JSON.parse(properties.getProperty(key) || '{}');
    if (expires <= now) { expires = now + 900000; count = 0; }
    if (count >= 5) return false;
    if (operatorPasswordEquals_(expected, password)) return true;
    properties.setProperty(key, JSON.stringify({ expires, count: count + 1 }));
    return false;
  };
  if (alreadyLocked) return check();
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(5000)) return false;
  try { return check(); } finally { lock.releaseLock(); }
}

function operatorPasswordEquals_(expected, password) {
  if (typeof password !== 'string' || password.length !== expected.length) return false;
  let difference = 0;
  for (let index = 0; index < expected.length; index++) difference |= expected.charCodeAt(index) ^ password.charCodeAt(index);
  return difference === 0;
}
