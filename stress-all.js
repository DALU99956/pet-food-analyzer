// 全量配料表压测 — 汇总产品库 + TOP10文件 + IMPORTED品牌 + 语料库，逐款统计未识别成分与缺陷
// 用法: node stress-all.js
const fs = require('fs');
const path = require('path');
const { analyze } = require('./engine');

const cases = [];

// ① 产品库 64 款（内嵌配料文本）
const lib = require('./engine').productLib || [];
for (const p of lib) {
  if (!p.ingredients) continue;
  cases.push({ species: p.species === '猫' ? '猫' : '犬', title: '库·' + p.name, text: p.ingredients });
}

// ② TOP10 文件（5 猫 + 5 狗，完整详情页文本）
const top10Path = 'D:/workbyyd/四大平台热销猫粮狗粮TOP10成分表_2026年8月.txt';
if (fs.existsSync(top10Path)) {
  const top10 = fs.readFileSync(top10Path, 'utf8');
  for (const sec of top10.split(/^## /gm)) {
    const m = sec.match(/^(猫粮|狗粮)[①②③④⑤]/);
    if (!m) continue;
    cases.push({ text: sec, species: m[1] === '猫粮' ? '猫' : '犬', title: 'TOP10·' + sec.split('\n')[0].trim() });
  }
}

// ③ 语料库 9 款畅销产品
const corpus = fs.readFileSync(path.join(__dirname, 'data', 'corpus', '2026-08-07-9款畅销产品.txt'), 'utf8');
for (const sec of corpus.split(/^## /gm)) {
  const m = sec.match(/^(狗粮|猫粮)[①②③④⑤]/);
  if (!m) continue;
  cases.push({ text: sec, species: m[1] === '猫粮' ? '猫' : '犬', title: '语料·' + sec.split('\n')[0].trim() });
}

// ④ edge-test 里 IMPORTED 品牌（真实配料表，此处不重复，用 node 引 edge 数组太重，直接读文件解析）
const edgeSrc = fs.readFileSync(path.join(__dirname, 'edge-test.js'), 'utf8');
const importedBlock = edgeSrc.match(/const IMPORTED = \[([\s\S]*?)\];/);
if (importedBlock) {
  // 逐条 { species:..., title:..., text:... } 解析
  const entries = importedBlock[1].split(/\n\s*},\s*\n/);
  for (let e of entries) {
    const sp = e.match(/species:\s*['"](猫|犬)['"]/);
    const ti = e.match(/title:\s*['"]([^'"]+)['"]/);
    const tx = e.match(/text:\s*['"]([\s\S]+)['"]\s*$/);
    if (sp && ti && tx) {
      cases.push({ species: sp[1], title: '进口·' + ti[1], text: tx[1].replace(/\\n/g, '\n') });
    }
  }
}

console.log(`====== 全量配料表压测（共 ${cases.length} 个文本） ======\n`);

const allUnmatched = new Map();      // 词 -> 频次
const issues = [];                   // 缺陷清单
let matchedTotal = 0, parsedTotal = 0;

for (const c of cases) {
  const r = analyze(c.text, { species: c.species });
  const un = r.ingredients.unmatched || [];
  matchedTotal += r.ingredients.matched;
  parsedTotal += r.ingredients.total;

  for (const u of un) allUnmatched.set(u, (allUnmatched.get(u) || 0) + 1);

  // 缺陷检测
  const red = r.redLines.find(x => x.rule === '猫粮牛磺酸缺失');
  const hasTaurine = /牛磺酸/.test(c.text) || r.ingredients.all.some(i => i.matched && i.dictName === '牛磺酸');
  if (red && hasTaurine) issues.push(`❌ 牛磺酸缺失误报: ${c.title}`);

  if (c.species === '猫' && r.ingredients.matched > 0 && r.ingredients.matched === r.ingredients.total && r.ingredients.matched < 3) {
    issues.push(`⚠️ 猫粮匹配过少(${r.ingredients.matched}): ${c.title}`);
  }
  if (r.ingredients.total >= 3 && r.ingredients.matched === 0 && !r.notIngredients) {
    issues.push(`⚠️ 匹配为0但未判无效: ${c.title}`);
  }

  if (un.length > 0) {
    console.log(`🔍 ${c.title} | ${c.species} | ${r.score.total}${r.score.grade} | 匹配${r.ingredients.matched}/${r.ingredients.total} | 未识别[${un.length}]: ${un.join('、')}`);
  }
}

console.log(`\n====== 汇总 ======`);
console.log(`总匹配 ${matchedTotal}/${parsedTotal}（${(matchedTotal / Math.max(1, parsedTotal) * 100).toFixed(1)}%）`);
console.log(`未识别不同词 ${allUnmatched.size} 个，总出现 ${[...allUnmatched.values()].reduce((a, b) => a + b, 0)} 次\n`);

console.log(`── 未识别成分频次排行（Top 60）──`);
const sorted = [...allUnmatched.entries()].sort((a, b) => b[1] - a[1]);
sorted.slice(0, 60).forEach(([w, n], i) => console.log(`${String(i + 1).padStart(3)}. ${n}×  ${w}`));

console.log(`\n── 缺陷清单（${issues.length}）──`);
issues.forEach(x => console.log(x));

// 落盘未识别清单供 learn-batch 消费
fs.writeFileSync(path.join(__dirname, 'data', 'unrecognized.log'), '', 'utf8'); // 不覆盖，仅占位
console.log('\n完成');
