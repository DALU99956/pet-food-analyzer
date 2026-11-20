// 采集数据入库：去重 → 推断物种 → 生成产品库条目 → 插入 engine.js 的 PRODUCT_LIB
// 用法: node merge-collected.js [--dry]   --dry 只统计不写入
const fs = require('fs');
const path = require('path');

let toSimplified = s => s;
try { const eng = require('./engine.js'); if (typeof eng.toSimplified === 'function') toSimplified = eng.toSimplified; } catch (e) { /* 降级 */ }

const DRY = process.argv.includes('--dry');
const DATA = path.join(__dirname, 'data');

// 1. 汇总所有采集文件
const files = fs.readdirSync(DATA).filter(f => f.startsWith('collected-') && f.endsWith('.json'));
let all = [];
for (const f of files) {
  try {
    const d = JSON.parse(fs.readFileSync(path.join(DATA, f), 'utf8'));
    for (const p of (d.products || [])) { p._src = f; all.push(p); }
  } catch (e) { console.log('跳过', f, e.message); }
}
console.log('读取采集文件', files.length, '个，原始记录', all.length);

// 2. 已知品牌识别（进口品牌名常出现在产品名开头，用于分组）
const KNOWN_BRANDS = ['渴望', '爱肯拿', '巅峰', '纽顿', '卡比', '荒野盛宴', '百利', '素力高', '美士', '希尔思',
  '冠能', '皇家', '麻利', '纽翠斯', '法米娜', '蓝馔', '欧恩焙', '耐吉斯', '莫比', '海洋之星', 'GO!', 'Now',
  'K9', 'Feline', 'Ziwi', 'Orijen', 'Acana', 'Nutram', 'Canidae', 'Instinct', 'Solid Gold', 'Nutro',
  'Taste of Wild', 'Farmina', 'Hill', 'North Paw', 'Pro Plan', 'Royal Canin', 'Purina', 'Wellness',
  'Blue Buffalo', 'Nulo', 'Iams', 'Eukanuba', 'AvoDerm', 'Natural Balance', 'Feringa', 'Monge', 'Josera',
  'Bosch', 'Happy Dog', 'Belcando', 'Almo Nature', 'Schesir', 'Applaws', 'Miamor', 'Ciao', 'Sheba', 'Whiskas'];
function detectBrand(name) {
  const n = String(name || '');
  for (const b of KNOWN_BRANDS) if (n.indexOf(b) >= 0) return b;
  return null;
}

// 3. 推断物种：名称优先（猫/犬狗），配料表辅助
// 非食品页过滤（港台电商常混猫砂/零食/罐头进商品列表）
const NON_FOOD_RE = /(猫砂|貓砂|狗砂|尿垫|尿墊|清洁|清潔|消毒|玩具|牵引|牽引|项圈|項圈|零食|罐头|罐頭|湿粮|濕糧|洁齿|潔齒|咬胶|咬膠|梳|洗毛|护理|護理|营养膏|營養膏|驱虫|驅蟲|疫苗|保健品|餐具|飲水|饮水机|饮水器|猫抓|貓抓|睡窝|睡窩|服饰|項鍊|項圈|牽繩|牽引繩)/;
// 产品名清洗：去站点标题/面包屑残留
// （皇仕官网 title 形如「迈蒂全价幼年期犬粮_迈蒂系列_产品家族_河北皇仕宠物食品有限公司|犬猫粮|宠物口粮」）
function cleanName(s) {
  let n = toSimplified(String(s || ''));
  n = n.split(/[|｜]/)[0];                                    // 去「|犬猫粮|宠物口粮」标签
  n = n.replace(/_[^_\s]{0,12}系列_.*$/, '');                 // 去「_迈蒂系列_产品家族_…」
  n = n.replace(/_(产品家族|产品中心|官网|首页|关于我们|新闻资讯|视频中心).*$/, '');
  n = n.replace(/(官方网站|官网|首页)\s*$/, '');
  n = n.replace(/[-–—_]{2,}/g, ' ');
  n = n.replace(/\s*[-–—_]\s*$/, '');
  n = n.replace(/\s{2,}/g, ' ').trim();
  return n;
}
function inferSpecies(name, ing) {
  const n = String(name || '');
  // 按「猫 / 犬狗」在名称中首次出现的位置判定（先出现者更可能指主体，避免被后缀词带偏）
  const judge = (s) => {
    const ci = s.indexOf('猫'), di = s.search(/[犬狗]/);
    if (ci >= 0 && (di < 0 || ci < di)) return '猫';
    if (di >= 0) return '犬';
    return null;
  };
  const head = judge(n.slice(0, 30));   // 产品正名通常在前 30 字
  if (head) return head;
  const whole = judge(n);
  if (whole) return whole;
  if (/猫/.test(String(ing || ''))) return '猫';
  return '犬';
}

// 3. 清洗配料表：HTML 实体解码 + 下标/希腊字母归一 + 去说明尾巴
const HTML_ENT = {
  alpha: 'α', beta: 'β', gamma: 'γ', delta: 'δ', epsilon: 'ε', theta: 'θ', mu: 'μ', sigma: 'σ',
  times: '×', div: '÷', plusmn: '±', deg: '°', micro: 'μ', nbsp: ' ', amp: '&', lt: '<', gt: '>',
  quot: '"', apos: "'", sup2: '²', sup3: '³', frac12: '½', hellip: '…', mdash: '—', ndash: '–',
  rsquo: '\u2019', lsquo: '\u2018', ldquo: '\u201c', rdquo: '\u201d'
};
function decodeEntities(s) {
  return String(s).replace(/&([a-zA-Z][a-zA-Z0-9]*);?/g, function (m, name) {
    const v = HTML_ENT[name.toLowerCase()];
    return v !== undefined ? v : '';
  });
}
// 下标数字 → 常规数字（维生素D₃ → 维生素D3）；上标保留（科学计数法 10¹⁰ 需保持）
function normSubscript(s) {
  return String(s).replace(/[\u2080-\u2089]/g, function (c) { return String(c.charCodeAt(0) - 0x2080); });
}
// 希腊字母变体归一（U+0251 ɑ → α，U+1D45 ᵅ → α）
function normGreek(s) {
  return String(s).replace(/[\u0251\u1d45\u03ac]/g, 'α');
}

function cleanIng(s) {
  if (!s) return '';
  let t = toSimplified(decodeEntities(s));
  t = normSubscript(t);
  t = normGreek(t);
  return t
    // 统一方括号/全角括号，避免残留 "[" "〕"
    .replace(/[〔【\[]/g, '（').replace(/[〕】\]]/g, '）')
    // 剥离科学计数法菌数剂量（1×1010CFU/kg、2*10^10 CFU、5x109CFU/kg）
    .replace(/\d+(?:\.\d+)?\s*[×xX*]\s*10\s*\^?\s*(?:[\u2070-\u2079]+|\d{1,3})\s*(?:CFU|cfu)(?:\s*\/\s*kg)?/gi, ' ')
    // 剥离普通剂量与千分号
    .replace(/\d+(?:\.\d+)?\s*(?:亿|万)?\s*(?:mg|g|kg|μg|iu|cfu)(?:\s*\/\s*(?:kg|g|mg))?/gi, ' ')
    .replace(/‰/g, ' ')
    // 剥离计数/检测类注释（非成分）
    .replace(/[（(][^）)]*(?:所注数值|复水后|菌株编号|CCTCC|CFU|占比值|额外添加|注[：:])[^）)]*[）)]/g, ' ')
    .replace(/(?:产品成分表|Composition|tables|所注数值为复水后占比值)/gi, ' ')
    .replace(/\s+/g, ' ')
    .replace(/^(原料组成|配料表|配料)\s*[：:]\s*/, '')
    // 截断页面页脚/导航噪音（采集边界溢出）
    .split(/(上一页|下一页|走进|核心优势|视频中心|新闻资讯|招贤纳士|联系我们|合作热线|Copyright|版权所有|技术支持|ICP备|官网[：:]|电话[：:]|地址[：:]|分销商城|产品成分分析保证)/)[0]
    .replace(/[。．\.]{2,}/g, '。')
    .trim();
}

// 4. 去重 + 过滤
const seen = new Set();
const items = [];
for (const p of all) {
  const ing = cleanIng(p.ingredients);
  if (!ing || ing.length < 45) continue;                 // 配料过短者信息量不足，宁缺毋滥（阈值 35→45）
  if (!/[、，,]/.test(ing)) continue;                     // 无分隔符，可能解析错误
  let name = cleanName(p.name).replace(/\s+/g, ' ').trim();
  if (!name || name.length < 4) continue;
  if (NON_FOOD_RE.test(name)) continue;                  // 猫砂/零食/用品等非主粮
  const key = name.replace(/\s+/g, '');                  // 同名去重（同款不同规格无区分意义）
  if (seen.has(key)) continue;
  seen.add(key);
  items.push({
    name, species: inferSpecies(name, ing), price: null,
    ingredients: ing.slice(0, 600), url: p.url || null, brand: p.brand || detectBrand(name)
  });
}

const dog = items.filter(i => i.species === '犬').length;
const cat = items.filter(i => i.species === '猫').length;
console.log(`可用条目 ${items.length} 条（犬 ${dog} / 猫 ${cat}）`);
console.log('品牌分布:', Object.entries(items.reduce((a, i) => (a[i.brand || '?'] = (a[i.brand || '?'] || 0) + 1, a), {}))
  .sort((a, b) => b[1] - a[1]).map(([k, v]) => k + ':' + v).join(' '));

fs.writeFileSync(path.join(DATA, 'products-collected.json'),
  JSON.stringify({ generatedAt: new Date().toISOString(), count: items.length, products: items }, null, 2), 'utf8');
console.log('已写出 data/products-collected.json');

if (DRY) { console.log('\n[dry-run] 未修改 engine.js'); process.exit(0); }

// 5. 插入 engine.js 的 PRODUCT_LIB（锚点：数组结束的 "  ];"）
const ENGINE = path.join(__dirname, 'engine.js');
let src = fs.readFileSync(ENGINE, 'utf8');

// 锚点：PRODUCT_LIB 数组的结束位置（在 "var PRODUCT_LIB = [" 之后找第一个 "\n  ];"）
const libStart = src.indexOf('var PRODUCT_LIB = [');
const libEnd = libStart >= 0 ? src.indexOf('\n  ];', libStart) : -1;
if (libStart < 0 || libEnd < 0) { console.log('❌ 未找到 PRODUCT_LIB 数组，放弃写入'); process.exit(1); }

// 转义单引号与反斜杠，保证 JS 字符串安全
const esc = s => String(s).replace(/\\/g, '\\\\').replace(/'/g, "\\'").replace(/\r?\n/g, ' ');

const lines = items.map(i =>
  `    { name: '${esc(i.name)}', species: '${i.species}', price: null,\n      ingredients: '${esc(i.ingredients)}' }`
).join(',\n');

// 在数组结尾前插入（自动补齐前一条的尾随逗号）
const BLOCK = `\n    // ── 品牌官网采集（2026-10-04，国内 + 进口，共 ${items.length} 款；price 待补）──\n${lines}`;
let head = src.slice(0, libEnd).replace(/\s*$/, '');
if (!head.endsWith(',')) head += ',';
src = head + BLOCK + src.slice(libEnd);

// 同步更新产品库注释里的数量说明（如存在）
fs.writeFileSync(ENGINE, src, 'utf8');
console.log('已写入 engine.js');

// 6. 立即验证可加载
try {
  delete require.cache[require.resolve('./engine.js')];
  const e = require('./engine.js');
  const lib = e.productLib || [];
  console.log('✅ 引擎加载成功，产品库现', lib.length, '款（犬', lib.filter(p => p.species === '犬').length, '/猫', lib.filter(p => p.species === '猫').length, '）');
} catch (err) {
  console.log('❌ 引擎加载失败：', err.message);
  process.exit(1);
}
