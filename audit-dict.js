// 字典审计脚本 — 一致性/完整性检查
// 用法: node audit-dict.js   （输出报告，exit 0 通过 / 1 有问题）
const fs = require('fs');
const path = require('path');

const dict = JSON.parse(fs.readFileSync(path.join(__dirname, 'data', 'ingredient_dict.json'), 'utf8'));
const CATEGORIES = ['protein_animal','protein_plant','carbohydrate','fat_oil','preservative','additive_color','additive_thickener','vitamin_mineral','other'];
const RISKS = ['safe','caution','warning','banned'];
const REQUIRED = ['id','name','name_en','category','risk_level','score_impact'];
const problems = [];
const stats = { total: 0, missingStandardLimits: 0, missingAllergen: 0, missingSpecies: 0, missingAliases: 0, reconstructed: 0 };

const ings = dict.ingredients;
stats.total = ings.length;

// ID / 名称唯一性
const idSet = new Set(), nameSet = new Set();
for (const e of ings) {
  if (idSet.has(e.id)) problems.push(`ID 重复: ${e.id}`);
  idSet.add(e.id);
  if (nameSet.has(e.name)) problems.push(`名称重复: ${e.name}`);
  nameSet.add(e.name);

  // 必填字段
  for (const f of REQUIRED) if (e[f] === undefined || e[f] === null || e[f] === '') problems.push(`${e.id} 缺字段: ${f}`);

  // category / risk_level 合法性
  if (!CATEGORIES.includes(e.category)) problems.push(`${e.id} 非法 category: ${e.category}`);
  if (!RISKS.includes(e.risk_level)) problems.push(`${e.id} 非法 risk_level: ${e.risk_level}`);

  // score_impact 范围
  if (typeof e.score_impact !== 'number' || e.score_impact < -3 || e.score_impact > 3) problems.push(`${e.id} score_impact 越界: ${e.score_impact}`);

  // 描述文字含 ASCII 双引号（坑3：会破坏 JSON 可读性/转义混乱）
  for (const f of ['description','advantage','disadvantage','usage','note']) {
    if (e[f] && /"/.test(String(e[f]))) problems.push(`${e.id} ${f} 含 ASCII 双引号`);
  }

  // 统计
  if (e.reconstructed) stats.reconstructed++;
  if (!e.standard_limits || e.standard_limits === '待补全') stats.missingStandardLimits++;
  if (!e.allergen_potential) stats.missingAllergen++;
  if (!e.suitable_species || e.suitable_species.length === 0) stats.missingSpecies++;
  if (!e.aliases || e.aliases.length === 0) stats.missingAliases++;
}

// 别名冲突（两个条目共用同一别名）+ 别名冗余（等于自身 name）
const aliasOwner = new Map();
for (const e of ings) {
  for (const a of (e.aliases || [])) {
    if (a === e.name) { problems.push(`${e.id} 别名冗余（等于自身名称）: ${a}`); continue; }
    if (aliasOwner.has(a)) problems.push(`别名冲突「${a}」被 ${aliasOwner.get(a)} 与 ${e.id} 共用`);
    else aliasOwner.set(a, e.id);
  }
}

// ruleGroups 悬空引用
const ruleGroups = dict.meta && dict.meta.ruleGroups;
if (ruleGroups) {
  for (const [g, list] of Object.entries(ruleGroups)) {
    for (const id of list) if (!idSet.has(id)) problems.push(`ruleGroups.${g} 引用不存在 ID: ${id}`);
  }
}

// 版本号
const v = (dict.meta && dict.meta.version) || '?';

console.log(`字典审计报告 — v${v}，共 ${stats.total} 条`);
console.log(`  重建条目: ${stats.reconstructed} | 法规字段待补全: ${stats.missingStandardLimits} | 缺过敏等级: ${stats.missingAllergen} | 缺适用物种: ${stats.missingSpecies} | 无别名: ${stats.missingAliases}`);
console.log(`  ruleGroups: ${ruleGroups ? Object.keys(ruleGroups).length : '无'} 组`);

if (problems.length === 0) {
  console.log('\n✅ 未发现问题，字典一致性良好');
  process.exit(0);
}
console.log(`\n❌ 发现 ${problems.length} 个问题:`);
for (const p of problems) console.log('  - ' + p);
process.exit(1);
