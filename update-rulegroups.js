// 一次性迁移脚本：把评分规则的 ID 分组写入 dict.meta.ruleGroups（数据驱动）
// 之后新增成分只需在字典里把 ID 加进对应分组，无需改 engine.js
// 用法: node update-rulegroups.js（可重复执行，幂等）
const fs = require('fs');
const path = require('path');

const dictPath = path.join(__dirname, 'data', 'ingredient_dict.json');
const dict = JSON.parse(fs.readFileSync(dictPath, 'utf8'));

// 校验：所有分组引用的 ID 必须存在于字典
const ruleGroups = {
  // ── 蛋白质量 ──
  freshProtein:        ['ING001','ING004','ING007','ING011','ING012','ING110','ING111','ING112','ING114','ING163','ING175'], // 鲜肉/冻肉/冻干生骨肉（第一位 +15）
  namedMeal:           ['ING002','ING005','ING006','ING008','ING147'],   // 明确来源肉粉（第一位 +10）
  organMeat:           ['ING148','ING149'],                              // 器官肉（含 +4）
  badProtein:          ['ING003','ING010','ING142','ING150'],            // 不明来源副产品粉（第一位 -10）
  plantProteinFill:    ['ING020','ING021','ING187'],                              // 植物蛋白填充（前5位 -8）
  // ── 碳水质量 ──
  grainTop:            ['ING032','ING033','ING118'],                     // 玉米/小麦/大豆（前3位 -5）
  cornWheat:           ['ING032','ING033'],                              // 玉米/小麦（前5位占比 ≥8% -4）
  grainAll:            ['ING030','ING031','ING032','ING033','ING115','ING116','ING117','ING118'], // 全部谷物
  // ── 添加剂安全 ──
  bhaBht:              ['ING060','ING061'],                              // 合成抗氧化剂（-10）
  naturalPreservative: ['ING064','ING065','ING103'],                     // 天然防腐体系（+3）
  vagueFlavor:         ['ING050','ING051','ING138'],                     // 模糊诱食剂/焦糖色素（-4）
  ethoxyquin:          ['ING062'],                                       // 乙氧基喹啉（-4）
  sucrose:             ['ING136'],                                       // 蔗糖（-5）
  carrageenan:         ['ING070'],                                       // 卡拉胶（-2）
  banned:              ['ING084','ING085'],                              // 禁用成分（-20；猫 -25）
  propyleneGlycol:     ['ING084'],                                       // 丙二醇（猫粮额外扣分）
  // ── 透明度 ──
  vagueSource:         ['ING010','ING120','ING138'],                     // 不标来源模糊成分（-7）
  boneMealUnspecified: ['ING142','ING150'],                              // 不标动物来源肉骨粉（-3）
  fatLabeled:          ['ING040','ING041'],                              // 脂肪来源明确（+3）
  animalFatUnspecified:['ING120'],                                       // 未标来源动物脂肪（抑制上分项）
  // ── 功能性 ──
  taurine:             ['ING080'],                                       // 牛磺酸（+2；猫粮必需，缺失一票否决）
  omega3:              ['ING041','ING044','ING166','ING177'],              // Omega-3 来源（+2）
  prebiotic:           ['ING097','ING098'],                              // 益生元（+1）
  probiotic:           ['ING131','ING132'],                              // 益生菌（+1）
  jointGlucosamine:    ['ING082'],                                       // 氨糖
  jointChondroitin:    ['ING083','ING102'],                              // 软骨素/MSM
  jointGreenLipped:    ['ING133'],                                       // 绿唇贻贝
  lCarnitine:          ['ING130']                                        // 左旋肉碱（+1）
};

const ids = new Set(dict.ingredients.map(i => i.id));
let missing = 0;
for (const [group, list] of Object.entries(ruleGroups)) {
  for (const id of list) {
    if (!ids.has(id)) { console.error(`⚠️ 分组 ${group} 引用了不存在的 ${id}`); missing++; }
  }
}
if (missing > 0) { console.error(`共 ${missing} 个悬空引用，已中止`); process.exit(1); }

dict.meta.ruleGroups = ruleGroups;
fs.writeFileSync(dictPath, JSON.stringify(dict, null, 2) + '\n', 'utf8');
console.log('✅ ruleGroups 已写入 dict.meta，共', Object.keys(ruleGroups).length, '个分组');
console.log('字典版本:', dict.meta.version, '| 条目数:', dict.ingredients.length);
