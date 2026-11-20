// 半自动学习流水线 — 消费 unrecognized.log，对未识别词做三分类：
//   1) 已覆盖   → 日志直接清理（后续解析已能识别）
//   2) 别名候选 → 编辑距离 ≤1 于字典名/别名（OCR 错字、后缀变体），--apply 时自动入库
//   3) 新成分候选 → 频次 ≥2 的未知词，输出待确认清单 data/pending-ingredients.json 供人工核对
//   噪音       → 营销词/碎片，输出列表（可回写 IGNORE 词表）
// 用法:
//   node learn-batch.js            # 只出报告，不动字典
//   node learn-batch.js --apply    # 自动入库别名候选 + 生成待确认清单 + 清理日志
const fs = require('fs');
const path = require('path');

const DICT_PATH = path.join(__dirname, 'data', 'ingredient_dict.json');
const LOG_PATH = path.join(__dirname, 'data', 'unrecognized.log');
const PENDING_PATH = path.join(__dirname, 'data', 'pending-ingredients.json');
const APPLY = process.argv.includes('--apply');

const dict = JSON.parse(fs.readFileSync(DICT_PATH, 'utf8'));

// 噪音词表（营销/标签碎片，与 engine.js IGNORE_RE 同源，此处独立维护以便离线运行）
const NOISE_WORDS = [
  '好评','评价','京东','天猫','淘宝','抖音','销量','旗舰','畅销','款式',
  '系列','升级款','新包装','试吃装','净含量','保质期',
  '精选原料','0谷物','0麸质','来源','肌肉','带骨肉','内脏','平衡营养素','比例','制成','以及',
  '另含','另添加','原料组成','配料表','添加剂','成分分析保证值','霸弗','丛林','食谱',
  // 结构/营销词（2026-08-26 强化）
  '全价','配方','首位','核心成分','产品','包装','公告','消费者','渠道','公开','月销',
  '完整','及','未','披露','品牌','价格','精选','金榜','热销','适用','阶段','全犬','全猫',
  '成犬','幼犬','成猫','幼猫','全价成犬粮','全价猫粮','冻干双拼','无谷','多重禽肉',
  '长毛','短毛','室内','成年','通用','专为','适合','本品','本产品','额外','添加','辅料',
  '主要原料','仅标注','标注','线上','京东自营','旗舰店','官方','扫码','溯源','检测报告',
  '等等','等。','以及','制成','比例','信息','变更','感谢','您好','长期','支持','新批次','整体','不变',
  '益肠草本组方','组方','生骨肉','BARF','配方：','盐酸','B族','钙磷锌铁','卫塔','某某牌子',
  '历史最低','随机','发货','亲爱',
  // OCR 碎片/语义不完整词（2026-08-26 二轮，仅滤乱码碎片，不误伤真实成分）
  '果蔬','颗粒','啤酒','酶解','葡萄','库尔勒','二村','红故','木评','高丽菜'
];
const NOISE_RE = new RegExp(NOISE_WORDS.join('|'));
// 注意：不能用 \W（Unicode 下匹配所有中文）；只匹配纯数字/单位/标点符号
const NOISE_PAT = /^[\d.]+%?$|^(mg|g|kg|cfu|iu|亿)$|^[\p{P}\p{S}\s]+$/u;
// 结构词判定：含价格/百分比/纯英文编号/品牌词 → 噪音（2026-08-26 强化）
const STRUCT_NOISE_RE = /(¥|￥|\d+元|\d+\.?\d*%|^[A-Z]{1,4}$|^\d+$|品牌[:：]|价格[:：]|I27|LILANG|^wy$|^CN$|^-|^GAAS$)/;
// 品牌名（字典 meta.brands）也不该当成分——从字典读取，保持同步
const BRAND_NOISE_RE = new RegExp(((dict.meta && dict.meta.brands) || []).join('|'));

// 字符级编辑距离（Levenshtein）
function editDist(a, b) {
  const m = a.length, n = b.length;
  const dp = Array.from({ length: m + 1 }, (_, i) => [i, ...Array(n).fill(0)]);
  for (let j = 0; j <= n; j++) dp[0][j] = j;
  for (let i = 1; i <= m; i++) for (let j = 1; j <= n; j++)
    dp[i][j] = Math.min(dp[i-1][j] + 1, dp[i][j-1] + 1, dp[i-1][j-1] + (a[i-1] === b[j-1] ? 0 : 1));
  return dp[m][n];
}

// 字典查询辅助
function findEntry(name) {
  return dict.ingredients.find(e => e.name === name || (e.aliases || []).includes(name));
}

// 引擎同款预处理后的二次识别检查：
// 历史日志里的粘连碎片（解析器修复前记录），用当前规则应能命中——判为「已覆盖」而非新成分
function resolveViaPreprocess(word) {
  const pieces = word.split(/以及|和|等/).map(s => s.trim()).filter(Boolean);
  for (let p of pieces) {
    p = p.replace(/^(kg|mg|g|cfu|iu)\s*/, '').replace(/[（(][^）)]*[）)]/g, '');
    if (findEntry(p)) return p;
    for (const suf of ['益生菌', '提取物', '粉末', '干粉', '颗粒', '粉剂']) {
      if (p.length > suf.length + 1 && p.endsWith(suf)) {
        const core = p.slice(0, -suf.length).trim();
        if (findEntry(core)) return core;
      }
    }
  }
  return null;
}

// 确定性别名规则：核心词与字典条目完全相同，仅差加工后缀/前缀（自动入库安全）
const SUFFIXES = ['提取物', '粉末', '粉剂', '干', '粉', '块', '粒', '片', '油'];
const PREFIXES = ['鲜', '冻', '脱水', '风干'];
function coreOf(word) {
  for (const suf of SUFFIXES) if (word.length > suf.length + 1 && word.endsWith(suf)) return word.slice(0, -suf.length);
  return null;
}
function stripKnownPrefix(word) {
  for (const p of PREFIXES) if (word.length > p.length + 1 && word.startsWith(p)) return word.slice(p.length);
  return null;
}

// ── 1. 解析日志，聚合词频 ──
const counts = new Map();
let logLines = [];
try { logLines = fs.readFileSync(LOG_PATH, 'utf8').split('\n').filter(Boolean); } catch (e) {}
for (const line of logLines) {
  const idx = line.indexOf(' | ');
  if (idx < 0) continue;
  const words = line.slice(idx + 3).split(',').map(s => s.trim()).filter(Boolean);
  for (const w of words) counts.set(w, (counts.get(w) || 0) + 1);
}

// ── 2. 清洗与分类 ──
const cleaned = [];
const noiseRemoved = new Set(); // 清洗阶段命中的营销/碎片词（清理日志时一并移除）
for (const [w, n] of counts) {
  let word = w.replace(/[。！？!?（）()。]$/g, '').trim();
  if (!word || word.length < 2) { noiseRemoved.add(w); continue; }
  if (NOISE_PAT.test(word)) { noiseRemoved.add(w); continue; }
  if (NOISE_RE.test(word)) { noiseRemoved.add(w); continue; }
  if (STRUCT_NOISE_RE.test(word)) { noiseRemoved.add(w); continue; }
  if (BRAND_NOISE_RE.test(word)) { noiseRemoved.add(w); continue; }
  cleaned.push({ word, n });
}
cleaned.sort((a, b) => b.n - a.n);

const alreadyCovered = [], aliasCandidates = [], suggestedAliases = [], newCandidates = [], noise = [];
for (const { word, n } of cleaned) {
  // 剂量残留（100mg / 200mg / 110亿CFU）→ 噪音
  if (/^\d+(\.\d+)?\s*(亿|万)?\s*(mg|g|kg|μg|iu|cfu|亿cfu)/i.test(word)) { noise.push({ word, n }); continue; }
  if (findEntry(word)) { alreadyCovered.push({ word, n }); continue; }
  // 解析修复前的粘连残留（当前引擎已能识别）→ 已覆盖
  const preResolved = resolveViaPreprocess(word);
  if (preResolved) { alreadyCovered.push({ word, n, resolvedAs: preResolved }); continue; }

  // 确定性别名：核心词（去加工后缀）或去前缀后 == 字典名/别名 → 自动入库安全
  let autoTarget = null;
  const core = coreOf(word);
  if (core && findEntry(core)) autoTarget = findEntry(core);
  if (!autoTarget) {
    const core2 = stripKnownPrefix(word);
    if (core2 && findEntry(core2)) autoTarget = findEntry(core2);
  }
  if (autoTarget) { aliasCandidates.push({ word, n, target: autoTarget, rule: '确定性' }); continue; }

  // 编辑距离 ≤1 命中但语义存疑（中文换字/加工变体）→ 人工建议清单
  let best = null, bestD = 2;
  for (const e of dict.ingredients) {
    for (const cand of [e.name, ...(e.aliases || [])]) {
      if (Math.abs(cand.length - word.length) > 1) continue;
      const d = editDist(word, cand);
      if (d < bestD) { bestD = d; best = { id: e.id, name: e.name, cand }; }
    }
  }
  if (best && bestD <= 1) suggestedAliases.push({ word, n, target: best, dist: bestD });
  else if (n >= 2) newCandidates.push({ word, n });
  else noise.push({ word, n });
}

// ── 3. 报告 ──
console.log(`未识别日志分析 — ${logLines.length} 行，去重后 ${counts.size} 个词`);
console.log(`  已覆盖(后续解析已能识别): ${alreadyCovered.length} 个`);
console.log(`  别名自动入库候选(确定性规则): ${aliasCandidates.length} 个`);
for (const a of aliasCandidates) console.log(`    「${a.word}」x${a.n} → ${a.target.name}(${a.target.id}) [${a.rule}]`);
console.log(`  别名建议(编辑距离命中，需人工判断): ${suggestedAliases.length} 个`);
for (const a of suggestedAliases) console.log(`    「${a.word}」x${a.n} → 疑似 ${a.target.name}(${a.target.id}) 距离${a.dist}`);
console.log(`  新成分候选(频次≥2): ${newCandidates.length} 个`);
for (const c of newCandidates) console.log(`    「${c.word}」x${c.n}`);
console.log(`  噪音/低频: ${noise.length} 个`);

if (!APPLY) {
  console.log('\n(报告模式) 使用 --apply 自动入库「确定性别名」+ 生成待确认清单');
  process.exit(0);
}

// ── 4. --apply：别名入库 ──
let added = 0;
for (const a of aliasCandidates) {
  const entry = dict.ingredients.find(e => e.id === a.target.id);
  if (!entry) continue;
  entry.aliases = entry.aliases || [];
  if (entry.aliases.includes(a.word)) continue;
  entry.aliases.push(a.word);
  added++;
}
if (added > 0) {
  const v = dict.meta.version.split('.').map(Number);
  v[1] += 1;
  dict.meta.version = v.join('.');
  fs.writeFileSync(DICT_PATH, JSON.stringify(dict, null, 2) + '\n', 'utf8');
  console.log(`\n✅ 已入库 ${added} 个别名，字典版本 → ${dict.meta.version}`);
}

// ── 5. 待确认清单（新成分 + 存疑别名建议，人工核对） ──
const pendingItems = [
  ...newCandidates.map(c => ({
    word: c.word,
    frequency: c.n,
    suggested: { category: 'other', risk_level: 'caution', score_impact: 0 },
    note: '新成分，待人工核对：分类/风险/评分/法规字段'
  })),
  ...suggestedAliases.map(a => ({
    word: a.word,
    frequency: a.n,
    suggested: { type: 'alias', target: a.target.name, targetId: a.target.id },
    note: '疑似别名（编辑距离命中但语义存疑）：核对是否同源，或应新建条目'
  }))
];
if (pendingItems.length > 0) {
  const prev = fs.existsSync(PENDING_PATH) ? JSON.parse(fs.readFileSync(PENDING_PATH, 'utf8')) : { meta: { generated: null }, items: [] };
  const existing = new Set(prev.items.map(i => i.word));
  for (const p of pendingItems) if (!existing.has(p.word)) prev.items.push(p);
  prev.meta = { generated: new Date().toISOString(), version: dict.meta.version };
  fs.writeFileSync(PENDING_PATH, JSON.stringify(prev, null, 2) + '\n', 'utf8');
  console.log(`待确认清单已更新: ${PENDING_PATH}（${prev.items.length} 项）`);
}

// ── 6. 日志清理：移除已覆盖/已入库/噪音；保留待人工确认项（新成分+存疑别名） ──
const handled = new Set([
  ...alreadyCovered.map(c => c.word),
  ...aliasCandidates.map(a => a.word),
  ...noise.map(c => c.word),
  ...noiseRemoved
]);
const keepWords = new Set([
  ...newCandidates.map(c => c.word),
  ...suggestedAliases.map(a => a.word)
]);
const newLines = [];
for (const line of logLines) {
  const idx = line.indexOf(' | ');
  if (idx < 0) { newLines.push(line); continue; }
  const prefix = line.slice(0, idx + 3);
  const words = line.slice(idx + 3).split(',').map(s => s.trim()).filter(w => {
    const wc = w.replace(/[。！？!?（）()。]$/g, '').trim(); // 与清洗阶段同规则
    return !handled.has(w) && !handled.has(wc);
  });
  if (words.length > 0) newLines.push(prefix + words.join(', '));
}
fs.writeFileSync(LOG_PATH, newLines.length > 0 ? newLines.join('\n') + '\n' : '', 'utf8');
console.log(`日志已清理：保留 ${keepWords.size} 个新成分候选词，剩余 ${newLines.length} 行`);
