function sharedOperatorMatches_(password) {
  const expected = SpreadsheetApp.openById(QUIZ_SHEET_ID).getSheetByName('설정').getRange('B8').getDisplayValue().trim();
  if (expected.length < 12 || typeof password !== 'string' || password.length !== expected.length) return false;
  let difference = 0;
  for (let index = 0; index < expected.length; index++) difference |= expected.charCodeAt(index) ^ password.charCodeAt(index);
  return difference === 0;
}
