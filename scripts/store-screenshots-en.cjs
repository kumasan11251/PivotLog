// 英語のストア用スクリーンショットを、アプリの画面（assets/aso-en-US/source）から合成する。
// 使い方: node scripts/store-screenshots-en.cjs（Google Chrome が必要）
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const root = path.join(__dirname, '..');
const base = path.join(root, 'assets/aso-en-US');
const fonts = path.join(root, 'node_modules/@expo-google-fonts/noto-sans-jp');
const CHROME = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const url = file => 'file://' + encodeURI(file);

const SHOTS = [
  { file: '01-weeks', tag: 'Life countdown + journal', lines: ['2,245 weeks left.', 'What matters most?'], note: 'Time left until the age you choose', sky: ['#0d3140', '#2f6f68', '#79c3a1'], accent: '#a5efc9' },
  { file: '02-journal', tag: 'Three questions', lines: ['Look back on today,', 'one line at a time.'], note: 'What went well, what to change, tomorrow', sky: ['#1b2a4a', '#6d6675', '#dfae8c'], accent: '#ffd6a3' },
  { file: '03-ai', tag: 'AI reflection', lines: ['Write a few words.', 'Get one good question.'], note: 'A short AI reflection on your entry', sky: ['#231f4f', '#55509a', '#a9a0e6'], accent: '#d6ccff' },
  { file: '04-wish', tag: 'Life Notes', lines: ['Turn “someday”', 'into a next step.'], note: 'What do you want to do, and by what age?', sky: ['#0b2b3e', '#1f6a66', '#54c79f'], accent: '#93f2cb' },
  { file: '05-week', tag: 'Weekly reflection', lines: ['See what made', 'your week good.'], note: 'Then pick small goals for the next one', sky: ['#1b2440', '#5c5f74', '#c9a384'], accent: '#ffdca6' },
];
const SIZES = [['app-store', 1320, 2868], ['google-play', 1080, 1920]];

// 毎回同じ絵になるように、星と木は乱数の種を固定する
function random(seed) {
  let value = seed;
  return () => (value = (value * 16807) % 2147483647) / 2147483647;
}
function scenery(width, height, seed) {
  const next = random(seed);
  const ridge = (y, amplitude, color) => {
    let d = `M0 ${height}`;
    const phase = next() * 6;
    for (let x = 0; x <= width; x += 8) {
      const wave = Math.sin(x / width * 7 + phase) + 0.45 * Math.sin(x / width * 19 + phase * 2) + 0.15 * Math.sin(x / width * 53);
      d += ` L${x} ${(y - wave * amplitude).toFixed(1)}`;
    }
    return `<path d="${d} L${width} ${height}Z" fill="${color}"/>`;
  };
  let stars = '';
  for (let i = 0; i < 90; i++) {
    stars += `<circle cx="${(next() * width).toFixed()}" cy="${(next() * height * 0.55).toFixed()}" r="${(0.8 + next() * 2).toFixed(1)}" fill="#fff" opacity="${(0.15 + next() * 0.5).toFixed(2)}"/>`;
  }
  let trees = '';
  for (let x = -10; x < width + 10; x += 16) {
    const tall = height * (0.022 + next() * 0.03);
    const y = height * 0.955;
    trees += `<path d="M${x} ${y} L${x + 13} ${y - tall} L${x + 26} ${y}Z" fill="#071b2a"/>`;
  }
  return `<svg width="${width}" height="${height}" style="position:absolute;inset:0">${stars}`
    + ridge(height * 0.83, height * 0.014, '#0a263880') + ridge(height * 0.885, height * 0.012, '#0a2638b0')
    + ridge(height * 0.93, height * 0.008, '#0a2233') + trees
    + `<rect y="${height * 0.95}" width="${width}" height="${height * 0.05}" fill="#071b2a"/></svg>`;
}

function page(shot, width, height, seed) {
  const u = Math.min(width, height / 1.95) / 100; // 縦が短い Google Play では全体を少し小さくする
  return `<!doctype html><meta charset="utf-8"><style>
@font-face{font-family:N;font-weight:700;src:url("${url(path.join(fonts, '700Bold/NotoSansJP_700Bold.ttf'))}")}
@font-face{font-family:N;font-weight:500;src:url("${url(path.join(fonts, '500Medium/NotoSansJP_500Medium.ttf'))}")}
*{box-sizing:border-box;margin:0}
body{width:${width}px;height:${height}px;overflow:hidden;position:relative;font-family:N;color:#fff;text-align:center;
background:linear-gradient(${shot.sky[0]},${shot.sky[1]} 48%,${shot.sky[2]} 82%)}
main{position:absolute;inset:0;display:flex;flex-direction:column;align-items:center;padding-top:${7 * u}px}
.tag{font-size:${3.9 * u}px;font-weight:700;color:${shot.accent};letter-spacing:.02em}
h1{font-size:${8.3 * u}px;line-height:1.28;font-weight:700;margin-top:${3 * u}px;white-space:nowrap;letter-spacing:-.015em}
h1 b{color:${shot.accent}}
.stage{flex:1;display:flex;align-items:center;min-height:0}
.card{width:${90 * u}px;border-radius:${5 * u}px;overflow:hidden;box-shadow:0 ${2 * u}px ${5 * u}px #0007;display:block}
.note{background:#0b2233;border-radius:99px;padding:${2 * u}px ${5 * u}px;font-size:${3.7 * u}px;font-weight:700;white-space:nowrap;margin-bottom:${height * 0.075}px}
</style>${scenery(width, height, seed)}<main><div class="tag">${shot.tag}</div><h1>${shot.lines[0]}<br><b>${shot.lines[1]}</b></h1>
<div class="stage"><img class="card" src="${url(path.join(base, 'source', shot.file + '.png'))}"></div><div class="note">${shot.note}</div></main>`;
}

const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'pivotlog-shots-'));
try {
  for (const [store, width, height] of SIZES) {
    fs.mkdirSync(path.join(base, store), { recursive: true });
    SHOTS.forEach((shot, index) => {
      const html = path.join(temp, `${store}-${shot.file}.html`);
      const output = path.join(base, store, shot.file + '.png');
      fs.writeFileSync(html, page(shot, width, height, 41 + index * 97));
      execFileSync(CHROME, ['--headless=new', '--disable-gpu', '--hide-scrollbars', '--allow-file-access-from-files',
        '--force-device-scale-factor=1', `--user-data-dir=${path.join(temp, 'profile')}`,
        `--window-size=${width},${height}`, `--screenshot=${output}`, url(html)], { stdio: 'ignore', timeout: 30000 });
      console.log(path.relative(root, output));
    });
  }
} finally {
  fs.rmSync(temp, { recursive: true, force: true });
}
