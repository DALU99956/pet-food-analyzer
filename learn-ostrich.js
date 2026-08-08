// 把用户确认的鲜鸵鸟肉入库（ING153）
const fs = require('fs'), path = require('path');
const dictPath = path.join(__dirname, 'data', 'ingredient_dict.json');
const logPath = path.join(__dirname, 'data', 'unrecognized.log');
const dict = JSON.parse(fs.readFileSync(dictPath, 'utf8'));

let maxNum = 0;
const existingNames = new Set();
for (const ing of dict.ingredients) {
  const n = parseInt(ing.id.replace('ING', ''));
  if (n > maxNum) maxNum = n;
  existingNames.add(ing.name);
}
if (existingNames.has('鲜鸵鸟肉')) {
  console.log('⏭️ 鲜鸵鸟肉已存在于字典（ING153），无需重复入库');
  process.exit(0);
}
maxNum++;
const id = 'ING' + String(maxNum).padStart(3, '0');
dict.ingredients.push({
  id,
  name: '鲜鸵鸟肉',
  name_en: 'Ostrich Meat',
  aliases: ['鸵鸟肉'],
  category: 'protein_animal',
  protein_pct: 22,
  risk_level: 'safe',
  advantage: '低脂低胆固醇高蛋白，富含铁锌，低致敏（适合过敏犬猫），易消化',
  disadvantage: '新型蛋白源，供应链成本较高；单独长期喂需搭配内脏骨骼平衡营养',
  score_impact: 3,
  learned: true
});

const v = dict.meta.version.split('.').map(Number);
v[1]++; dict.meta.version = v.join('.');
fs.writeFileSync(dictPath, JSON.stringify(dict, null, 2) + '\n', 'utf8');

// 清理 log 里的鲜鸵鸟肉
let logContent = ''; try { logContent = fs.readFileSync(logPath, 'utf8'); } catch (e) {}
const lines = logContent.split('\n').filter(Boolean);
const newLines = [];
for (const line of lines) {
  const idx = line.indexOf('|');
  if (idx < 0) continue;
  const prefix = line.substring(0, idx + 1);
  const names = line.substring(idx + 1).split(',').map(s => s.trim()).filter(Boolean);
  const remaining = names.filter(n => n !== '鲜鸵鸟肉');
  if (remaining.length > 0) newLines.push(prefix + ' ' + remaining.join(', '));
}
fs.writeFileSync(logPath, newLines.length > 0 ? newLines.join('\n') + '\n' : '', 'utf8');

console.log('✅ 已入库', id, '鲜鸵鸟肉 | 版本', dict.meta.version, '| 成分总数', dict.ingredients.length);
console.log('log 剩余:', newLines.length > 0 ? newLines.join('; ') : '空');
