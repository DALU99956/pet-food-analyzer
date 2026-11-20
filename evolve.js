// 一键自我迭代 — 数据库不断积累的本地闭环
// 流程：记录学习前状态 → 跑 learn-batch --apply（自动入库确定性别名 + 生成待确认清单）
//       → 跑字典审计 → 跑冒烟测试 → 输出增长报告 → 归档学习历史
// 用法:
//   node evolve.js             # 完整迭代：学习 + 审计 + 冒烟 + 报告
//   node evolve.js --learn-only # 只学习不跑测试（快速积累）
const { execSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const ROOT = __dirname;
const DICT_PATH = path.join(ROOT, 'data', 'ingredient_dict.json');
const HISTORY_PATH = path.join(ROOT, 'data', 'learn-history.json');
const LEARN_ONLY = process.argv.includes('--learn-only');

const dictBefore = JSON.parse(fs.readFileSync(DICT_PATH, 'utf8'));
const countBefore = dictBefore.ingredients.length;
const versionBefore = dictBefore.meta.version;
const aliasBefore = dictBefore.ingredients.reduce((s, e) => s + (e.aliases || []).length, 0);

console.log('🐾 宠粮字典自我迭代开始');
console.log(`   迭代前：${countBefore} 条成分 · 版本 ${versionBefore} · ${aliasBefore} 个别名\n`);

// ── 1. 学习（消费 unrecognized.log，自动入库确定性别名）──
console.log('── 第 1 步：学习未识别成分 ──');
execSync('node learn-batch.js --apply', { cwd: ROOT, stdio: 'inherit' });

const dictAfter = JSON.parse(fs.readFileSync(DICT_PATH, 'utf8'));
const countAfter = dictAfter.ingredients.length;
const versionAfter = dictAfter.meta.version;
const aliasAfter = dictAfter.ingredients.reduce((s, e) => s + (e.aliases || []).length, 0);

// 计算本次新增（对比迭代前后）
const newIngredients = dictAfter.ingredients.filter(
  e => !dictBefore.ingredients.some(b => b.id === e.id) || (e.aliases || []).length > (dictBefore.ingredients.find(b => b.id === e.id)?.aliases || []).length
);

// ── 2. 待确认清单 ──
const pending = JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'pending-ingredients.json'), 'utf8'));
const pendingCount = (pending.items || []).length;

console.log('\n── 第 2 步：字典审计 ──');
let auditOk = true;
try { execSync('node audit-dict.js', { cwd: ROOT, stdio: 'inherit' }); }
catch (e) { auditOk = false; }

if (!LEARN_ONLY) {
  console.log('\n── 第 3 步：冒烟测试 ──');
  try { execSync('node smoke-test.js', { cwd: ROOT, stdio: 'inherit' }); }
  catch (e) { console.log('❌ 冒烟测试未通过，字典可能被污染，请回滚检查'); process.exit(1); }
}

// ── 3. 增长报告 ──
console.log('\n════════ 自我迭代报告 ════════');
console.log(`  成分数：${countBefore} → ${countAfter}  (${countAfter - countBefore >= 0 ? '+' : ''}${countAfter - countBefore})`);
console.log(`  别名数：${aliasBefore} → ${aliasAfter}  (${aliasAfter - aliasBefore >= 0 ? '+' : ''}${aliasAfter - aliasBefore})`);
console.log(`  版本号：${versionBefore} → ${versionAfter}`);
console.log(`  待人工确认新成分：${pendingCount} 个（见 data/pending-ingredients.json）`);
console.log(`  审计：${auditOk ? '✅ 通过' : '⚠️ 有警告（见上方，多为无影响项）'}`);

// ── 4. 学习历史归档 ──
const history = fs.existsSync(HISTORY_PATH) ? JSON.parse(fs.readFileSync(HISTORY_PATH, 'utf8')) : { entries: [] };
history.entries.push({
  date: new Date().toISOString(),
  countBefore, countAfter,
  delta: countAfter - countBefore,
  aliasBefore, aliasAfter,
  versionBefore, versionAfter,
  pendingCount
});
// 只保留最近 100 次
if (history.entries.length > 100) history.entries = history.entries.slice(-100);
fs.writeFileSync(HISTORY_PATH, JSON.stringify(history, null, 2) + '\n', 'utf8');
console.log(`\n📈 学习历史已归档（共 ${history.entries.length} 次迭代）→ data/learn-history.json`);
console.log('✅ 自我迭代完成');
