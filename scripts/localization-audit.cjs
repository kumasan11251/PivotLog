// Translation candidates only. Review identifiers, fixtures and persisted values before editing.
const ts = require('typescript');
const fs = require('node:fs');
const path = require('node:path');
const roots = ['App.tsx', 'app.config.js', 'src', 'functions/src', 'website/src/pages/legal'];
const counts = new Map();
function scan(file) {
  if (fs.statSync(file).isDirectory()) {
    for (const child of fs.readdirSync(file).sort()) scan(path.join(file, child));
    return;
  }
  if (!/\.[jt]sx?$/.test(file) || file === 'src/i18n/messages.ts') return;
  const tree = ts.createSourceFile(file, fs.readFileSync(file, 'utf8'), ts.ScriptTarget.Latest);
  function visit(node) {
    if (ts.isCallExpression(node) && node.expression.getText(tree).startsWith('console.')) return;
    if (ts.isStringLiteralLike(node) || ts.isJsxText(node) || ts.isTemplateLiteralToken(node)) {
      if (/[ぁ-ヿ一-龥]/u.test(node.text)) {
        const line = tree.getLineAndCharacterOfPosition(node.getStart(tree)).line + 1;
        counts.set(file, (counts.get(file) ?? 0) + 1);
        if (process.argv.includes('--list')) console.log(file + ':' + line, node.text.trim().slice(0, 50));
      }
    }
    ts.forEachChild(node, visit);
  }
  visit(tree);
}
roots.forEach(scan);
for (const [file, n] of [...counts].sort((a, b) => b[1] - a[1])) console.log(n, file);
console.log('Candidates:', [...counts.values()].reduce((a, b) => a + b, 0), 'Files:', counts.size);
