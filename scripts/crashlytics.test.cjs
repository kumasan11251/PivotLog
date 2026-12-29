const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const ts = require('typescript');

test('Crashlytics の手動報告はログ・例外文・パスを除外し、発生位置を残す', () => {
  const source = fs.readFileSync(__dirname + '/../src/services/firebase/crashlytics.ts', 'utf8');
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  });
  const sent = [];
  const sdk = {
    getCrashlytics: () => ({}),
    log: (_, message) => sent.push(message),
    recordError: (_, error, name) => sent.push([error.message, error.stack, name]),
  };
  const service = {};
  const logger = { error() {} };
  new Function('exports', 'require', '__DEV__', 'console', outputText)(service, () => sdk, false, logger);
  service.initCrashlytics();
  service.initCrashlytics();
  const error = new Error('非公開の日記');
  error.name = 'user@example.com';
  error.stack = error.toString() + '\n    at save (address at /users/private/index.android.bundle:1:42)';
  logger.error('秘密の見出し', error);
  logger.error(new Error('Network request failed'));
  logger.error('文字列のみ');
  assert.deepEqual(sent, [['Handled exception', 'Error: Handled exception\n    at anonymous (index.android.bundle:1:42)', 'Error']]);
});
