// 宠粮成分分析引擎 v2.4 — 同构核心模块（Node.js / 浏览器共用）
//
// Node.js 用法:
//   const { analyze } = require('./engine');
//   const result = analyze('鲜鸡肉20%, 鸡肉粉, ...', { name: '产品名', price: 30, species: '犬' });
//
// 浏览器用法（demo/engine.browser.js 加载字典后注入，无需 eval）:
//   <script src="../engine.js"></script>  → 暴露 window.PetFoodEngineFactory
//   const engine = window.PetFoodEngineFactory(dict);
//   engine.analyze(text, opts);
//
// 自定义字典:
//   const engine = require('./engine').createEngine(myDict);
//
// v2.3 变更:
//   - 评分规则的 ID 分组改为数据驱动：读取 dict.meta.ruleGroups，新增成分无需改引擎
//   - 支持 species: '猫' —— 牛磺酸一票否决、丙二醇加重扣分、谷物容忍度更低
//
// v2.4 变更（融合 ingredient-knowledge-base.md 规则书）:
//   - 新增成分分析保证值解析：粗蛋白/粗脂肪/粗纤维/水分/粗灰分，对照 GB/T 31216/31217 国标
//     粗蛋白达标 +5、超国标 1.2 倍再 +5（蛋白质维度）；低于国标触发红线（总分压至 D 区间）
//   - 新增红线机制 redLines：critical 压至 34（F）/ major 压至 49（D）
//     critical：猫粮丙二醇、亚硝酸钠类禁用成分、猫粮牛磺酸缺失；major：粗蛋白低于国标
//   - 分值按知识库校准：BHA/BHT -10→-15；丙二醇犬 -20→-10（猫仍红线）；
//     复合调味料/口味增强剂 -4→-10；焦糖色素 -5；动物水解物直接标注 -10 且记合规问题
//   - 新增合规检查 compliance：动物水解物标注违规、仅标「X肉」未标加工方式、降序异常
//   - 新增 score.trafficLight 红绿灯（🟢≥80 / 🟡60-79 / 🔴<60）与 disclaimer 免责声明
//   - 文案合规：去除「潜在致癌物」定性表述，改为「IARC 2B 类争议成分」

(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    // Node.js: 直接加载内置字典，导出默认实例 + 工厂
    var bundledDict = require('./data/ingredient_dict.json');
    var defaultEngine = factory(bundledDict);
    defaultEngine.createEngine = factory;
    module.exports = defaultEngine;
  } else {
    // 浏览器: 仅暴露工厂，由调用方 fetch 字典后注入
    root.PetFoodEngineFactory = factory;
  }
})(typeof self !== 'undefined' ? self : this, function createEngine(dict) {
  'use strict';

  // ── 规则分组：优先读 dict.meta.ruleGroups（数据驱动），缺省回退到内置默认（向后兼容旧字典）──
  var DEFAULT_RULE_GROUPS = {
    freshProtein:        ['ING001','ING004','ING007','ING011','ING012','ING110','ING111','ING112','ING114','ING163'],
    namedMeal:           ['ING002','ING005','ING006','ING008','ING147'],
    organMeat:           ['ING148','ING149'],
    badProtein:          ['ING003','ING010','ING142','ING150'],
    plantProteinFill:    ['ING020','ING021'],
    grainTop:            ['ING032','ING033','ING118'],
    cornWheat:           ['ING032','ING033'],
    grainAll:            ['ING030','ING031','ING032','ING033','ING115','ING116','ING117','ING118'],
    bhaBht:              ['ING060','ING061'],
    naturalPreservative: ['ING064','ING065','ING103'],
    vagueFlavor:         ['ING050','ING051','ING138'],
    ethoxyquin:          ['ING062'],
    sucrose:             ['ING136'],
    carrageenan:         ['ING070'],
    banned:              ['ING084','ING085'],
    propyleneGlycol:     ['ING084'],
    vagueSource:         ['ING010','ING120','ING138'],
    boneMealUnspecified: ['ING142','ING150'],
    fatLabeled:          ['ING040','ING041'],
    animalFatUnspecified:['ING120'],
    taurine:             ['ING080'],
    omega3:              ['ING041','ING044','ING166'],
    prebiotic:           ['ING097','ING098'],
    probiotic:           ['ING131','ING132'],
    jointGlucosamine:    ['ING082'],
    jointChondroitin:    ['ING083','ING102'],
    jointGreenLipped:    ['ING133'],
    lCarnitine:          ['ING130']
  };
  var RG = Object.assign({}, DEFAULT_RULE_GROUPS, (dict.meta && dict.meta.ruleGroups) || {});

  // 品牌库：粘贴文本首段若为品牌/产品名，自动剥离（不作为成分评分）
  var DEFAULT_BRANDS = ['麦富迪','皇家','渴望','爱肯拿','巅峰','诚实一口','伯纳天纯','鲜朗','比乐','疯狂小狗','冠能','耐威克','卫仕','蓝氏','网易严选','高爷家','阿飞和巴弟','有鱼','红狗','发育宝','宝路','伟嘉','希尔思','纽翠斯','百利','素力高','福摩','卡比','荒野盛宴'];
  var BRANDS = (dict.meta && dict.meta.brands) || DEFAULT_BRANDS;
  // 营销/非成分噪音词：匹配到即归入 ignored，不污染「未识别成分」列表；品牌延展也用它防止吞掉"常卖价/原价"等
  var IGNORE_RE = /(好评|评价|京东|天猫|淘宝|抖音|销量|旗舰|畅销|款式|净含量|保质期|生产日期|条形码|二维码|成分表|营养成分|保证值|宠物食品|系列|升级款|新包装|试吃装|额外添加|常卖价|原价|现价|活动价|促销价|秒杀价|到手价|官方价|参考价|建议零售价|市场价|零售价|抢购|限量|包邮|正品|直降|立减|优惠|促销|打折|预售价|价格|元\/|[¥￥]\d)/;
  // 强营销词（阻止品牌延展吞入）；升级款/新包装等允许作为产品名变体
  var STRONG_NOISE_RE = /(常卖价|原价|现价|促销价|秒杀价|到手价|抢购|限量|包邮|直降|立减|优惠|促销|打折|预售价|元\/|官方价|参考价|建议零售价|市场价|零售价|活动价)/;

  // 从文本中提取品牌/产品名，返回剥离后的配料表正文
  function extractBrand(text, explicitName) {
    if (explicitName) return { text: text, detected: null };
    const src = String(text);
    // 1. 显式前缀：品牌：XX / 产品名称：XX
    const prefix = src.match(/^\s*(品牌|产品名|产品名称|品名)\s*[:：]\s*([^,，、;；\n]{2,30})\s*[,，、;；\n]/);
    if (prefix) return { text: src.slice(prefix[0].length), detected: prefix[2].trim() };
    // 2. 首个 token 命中品牌库（覆盖空格/逗号/顿号/换行等一切分隔）
    //    如「麦富迪 鲜鸡肉62%…」「麦富迪BARF冻干犬粮、鲜鸡肉…」
    const tok = src.match(/^\s*([^\s,，、;；|\/／]{2,20})[\s,，、;；|\/／]/);
    if (tok) {
      const t = tok[1];
      // 完全等于品牌，或以品牌开头且后缀像产品名（狗粮/猫粮/冻干等，长度有限）
      const hit = BRANDS.some(b =>
        t === b ||
        (t.indexOf(b) === 0 && t.length <= b.length + 12) ||
        (b.length > 2 && t.indexOf(b) === 0)
      );
      if (hit) {
        let detected = t;
        let rest = src.slice(src.indexOf(t) + t.length);
        // 产品名延展：继续吃掉「六种鱼」「BARF冻干犬粮」「全价成犬粮（2.0升级款）」这类
        // 不命中字典、不含百分比的后续词（最多 3 个；允许括号/数字，如「2.0升级款」）
        const dictHit = w => dict.ingredients.some(e => e.name === w || (e.aliases || []).includes(w));
        for (let i = 0; i < 3; i++) {
          const nx = rest.match(/^\s+([^\s,，、;；|\/／%]{1,18})(?=\s|$|[,，、;；|\/／%])/);
          if (!nx) break;
          const w = nx[1];
          // 以数字结尾（如「鲜鸡肉62」）说明是成分百分比前缀；
          // 含「（」但未以「）」结尾说明括号没闭合（与后续句子粘连被截断）→ 都立即停止
          if (dictHit(w) || /%/.test(w) || /\d$/.test(w) || STRONG_NOISE_RE.test(w) ||
              ((w.indexOf('（') >= 0 || w.indexOf('(') >= 0) && !/[\）)]$/.test(w))) break;
          detected += ' ' + w;
          rest = rest.slice(nx[0].length);
        }
        return { text: rest, detected: detected };
      }
    }
    // 3. 首段（逗号前整体）命中品牌库，如「麦富迪 BARF生骨肉冻干犬粮，鲜鸡肉…」
    const head = src.match(/^\s*([^,，、;；%\n]{2,30})\s*[,，、;；\n]/);
    if (head) {
      const cand = head[1].trim();
      if (BRANDS.some(b => cand.indexOf(b) >= 0)) {
        return { text: src.slice(head[0].length), detected: cand };
      }
    }
    return { text: src, detected: null };
  }

  // 仅 Node.js 环境记录未识别成分到 data/unrecognized.log，供自学习技能消费
  var isNode = typeof process !== 'undefined' && process.versions && !!process.versions.node;
  function recordUnrecognized(unmatched, opts) {
    if (!isNode || !unmatched || unmatched.length === 0) return;
    try {
      var fs = require('fs'), path = require('path');
      var logPath = path.join(__dirname, 'data', 'unrecognized.log');
      var ts = new Date().toISOString();
      var ctx = opts && opts.name ? ' [' + opts.name + ']' : '';
      fs.appendFileSync(logPath, ts + ctx + ' | ' + unmatched.join(', ') + '\n');
    } catch (e) { /* 记录失败不影响评分主流程 */ }
  }

  // ── 成分匹配 ──
  // 剂量/单位噪声 token（如 "200mg"、"kg"、"110亿CFU"），非成分，直接过滤
  var DOSE_RE = /^\d+(\.\d+)?\s*(mg|g|kg|μg|iu|cfu|亿|亿cfu)+$/i;
  var UNIT_RE = /^(mg|g|kg|μg|iu|cfu)$/i;
  // 剂量后缀剥离（括号内草本组方场景）：白术200mg/kg → 白术
  var DOSE_TAIL_RE = /\d+(\.\d+)?\s*(亿|万)?\s*(mg|g|kg|μg|iu|cfu|亿cfu)(\s*\/\s*(kg|g|mg|cfu))?/gi;
  // 已知后缀剥离（模糊匹配前）：枯草芽孢杆菌益生菌 → 枯草芽孢杆菌
  var SUFFIXES = ['益生菌', '提取物', '粉末', '干粉', '颗粒', '粉剂'];

  // ── 成分分析保证值解析（知识库 §3.3 / §6）──
  // 从文本中提取「粗蛋白≥32%」这类保证值，返回解析结果与剔除保证值后的配料正文
  var GUAR_ITEM_RE = /(粗蛋白(?:质)?|粗脂肪|粗纤维|粗灰分|水分|钙|总磷|磷|牛磺酸|水溶性氯化物|赖氨酸)\s*(?:以[^(（]{1,8}[)）])?\s*([≥>≧≤<≦]{1,2})?\s*(\d+(?:\.\d+)?)\s*%/g;
  // GB/T 31216-2014 犬粮 / GB/T 31217-2014 猫粮（以干物质计，知识库 §6 已核对核心数值）
  var STANDARDS = {
    '犬': { adult:  { protein: 18, fat: 5, fiber: 9, ash: 10 },
            junior: { protein: 22, fat: 8, fiber: 9, ash: 10 } },
    '猫': { adult:  { protein: 25, fat: 9, fiber: 9, ash: 10 },
            junior: { protein: 28, fat: 9, fiber: 9, ash: 10 } }
  };
  var GUAR_KEY_MAP = { '粗蛋白': 'protein', '粗蛋白质': 'protein', '粗脂肪': 'fat', '粗纤维': 'fiber', '粗灰分': 'ash', '水分': 'moisture' };
  var GUAR_NAME_MAP = { protein: '粗蛋白', fat: '粗脂肪', fiber: '粗纤维', ash: '粗灰分', moisture: '水分' };

  function extractGuarantees(text, species) {
    var stage = /(幼|孕|哺|奶糕|离乳|生长期)/.test(text) ? 'junior' : 'adult';
    var stageAssumed = !/(幼|孕|哺|奶糕|离乳|生长期|成犬|成猫|老年|高龄)/.test(text);
    var items = [];
    var rest = String(text).replace(GUAR_ITEM_RE, function (m, name, op, val) {
      var key = GUAR_KEY_MAP[name];
      if (!key) return ','; // 钙/磷/牛磺酸等暂不参与国标对照，仅剔除防污染匹配
      items.push({ key: key, name: GUAR_NAME_MAP[key], value: parseFloat(val), op: op || '≥' });
      return ',';
    });
    if (items.length === 0) return { guarantees: null, rest: String(text) };
    // 去重（同名多次出现取首次）
    var seen = {}, uniq = [];
    items.forEach(function (it) { if (!seen[it.key]) { seen[it.key] = 1; uniq.push(it); } });
    var std = STANDARDS[species][stage];
    uniq.forEach(function (it) {
      if (it.key === 'protein') { it.standard = '≥' + std.protein + '%'; it.status = it.value >= std.protein ? 'pass' : 'fail'; }
      else if (it.key === 'fat') { it.standard = '≥' + std.fat + '%'; it.status = it.value >= std.fat ? 'pass' : 'fail'; }
      else if (it.key === 'fiber') { it.standard = '≤' + std.fiber + '%'; it.status = it.value <= std.fiber ? 'pass' : 'fail'; }
      else if (it.key === 'ash') { it.standard = '≤' + std.ash + '%'; it.status = it.value <= std.ash ? 'pass' : 'fail'; }
      else it.status = 'info'; // 水分无统一限值，仅展示
    });
    var protein = uniq.filter(function (it) { return it.key === 'protein'; })[0] || null;
    return {
      guarantees: {
        stage: stage,
        stageLabel: (species === '猫' ? (stage === 'junior' ? '幼猫/孕哺期' : '成年猫') : (stage === 'junior' ? '幼犬/孕哺期' : '成年犬')),
        stageAssumed: stageAssumed,
        standardRef: species === '猫' ? 'GB/T 31217-2014' : 'GB/T 31216-2014',
        items: uniq,
        protein: protein
      },
      rest: rest
    };
  }

  // 仅标「X肉」未标加工方式（鲜/冻/干/熟）——知识库 §4.4/§5.2 标签合规问题
  var BARE_MEAT_RE = /^(牛|羊|猪|鹿|兔|驴|马|禽|鱼|鸡|鸭|鹅)肉$|^肉类$/;

  // 免责声明（知识库 §8 原文，每份报告附带）
  var DISCLAIMER = '本报告基于产品公开配料表与标签信息的客观呈现，仅供参考，不构成医疗、营养或喂养建议。宠物个体差异大，具体喂养与健康问题请咨询执业兽医。文中品牌名仅为分析对象，不构成推荐或贬损。';

  // ── 产品库（内嵌，无需外部加载；与 data/products.json 保持同步）──
  var PRODUCT_LIB = [
    { name: '诚实一口 BN01',       species: '犬', price: 32, score: 93, grade: 'A' },
    { name: '伯纳天纯 丛林探秘',    species: '犬', price: 40, score: 89, grade: 'A' },
    { name: '鲜朗 低温烘焙',        species: '犬', price: 33, score: 89, grade: 'A' },
    { name: '麦富迪 BARF 鲜鸡肉',   species: '犬', price: 45, score: 88, grade: 'A' },
    { name: '比乐 鸭肉燕麦',        species: '犬', price: 22, score: 86, grade: 'A' },
    { name: '疯狂小狗 冻干拼粮',    species: '犬', price: 18, score: 80, grade: 'A' },
    { name: '用户自测粮（配方A）',  species: '犬', price: 25, score: 73, grade: 'B' },
    { name: '麦富迪 基础营养',      species: '犬', price: 18, score: 67, grade: 'B' },
    { name: '皇家 小型成犬',        species: '犬', price: 70, score: 63, grade: 'C' }
  ];

  // 同价位更优替代推荐：同物种、分数更高，价格接近者优先，取 top 3
  function findAlternatives(score, price, species) {
    var pool = PRODUCT_LIB.filter(function (p) { return p.species === species && p.score > score + 3; });
    if (pool.length === 0) return null;
    pool.sort(function (a, b) {
      if (price != null) {
        var da = Math.abs(a.price - price), db = Math.abs(b.price - price);
        if (Math.abs(da - db) > 5) return da - db;
      }
      return b.score - a.score;
    });
    return pool.slice(0, 3).map(function (p) {
      return { name: p.name, price: p.price, score: p.score, grade: p.grade, diff: p.score - score, url: null };
    });
  }

  function match(ingredientText) {
    // 1. 括号剂量提取：「益肠草本组方（白术200mg/kg、山药200mg/kg…）」→ 提取出草本主体；
    //    括号整体换成逗号（避免内部顿号切碎外部成分）
    const extra = [];
    let text = String(ingredientText).replace(/[（(]([^）)]*)[）)]/g, (m, inner) => {
      inner.split(/[,，、;；]/).forEach(part => {
        part = part.replace(DOSE_TAIL_RE, '').trim();
        if (part && part.length >= 2 && !DOSE_RE.test(part) && !UNIT_RE.test(part)) extra.push(part);
      });
      return ',';
    });
    // 2. 标签栏目前缀 + 连接词（和/以及/等）+ 中文编号统一转分隔符
    const cleaned = (text + ',' + extra.join(','))
      .replace(/(原料组成|配料表|添加剂组成|成分分析保证值|另含|另添加)\s*[:：、]?/g, ',')
      .replace(/(配料|添加剂|原料|成分)\s*[:：]/g, ',')
      .replace(/(以及|和|等)\s*/g, ',')
      .replace(/[一二三四五六七八九十]+、/g, ',');
    const raw = cleaned.split(/[,，、;；。！？!?|\/／\s　]+/).map(s => s.trim()).filter(Boolean);
    const lines = [];
    for (let s of raw) {
      s = s.replace(/^\d+[.、)）]\s*/, ''); // 去掉开头编号 1. 2、 3)
      if (!s) continue;
      if (DOSE_RE.test(s) || UNIT_RE.test(s)) continue; // 过滤剂量/单位噪声
      s = s.replace(/^(kg|mg|g|cfu|iu)\s*/, ''); // 剥离粘连在词头的剂量残留（kg枯草芽孢杆菌…）
      if (!s) continue;
      // 处理「成分名+剂量」粘连（如「乳钙100mg」→「乳钙」+「100mg」），便于剂量被过滤
      s = s.replace(/([\u4e00-\u9fffA-Za-z]+?)(\d+(?:\.\d+)?(?:mg|g|kg|μg|iu|cfu|亿cfu))$/i, '$1, $2');
      // 孤立百分比段：前一个成分已有 % → 本段是无效残留（如「另含6% BARF…」的 6%），丢弃
      if (/^\d+[.]?\d*%$/.test(s) && /\d+[.]?\d*%/.test(lines[lines.length - 1])) continue;
      // 孤立百分比段合并回前一个成分（处理 "鲜鸡肉 20%" 空格分隔的情况）
      if (/^\d+[.]?\d*%$/.test(s) && lines.length > 0 && !/\d+[.]?\d*%/.test(lines[lines.length - 1])) {
        lines[lines.length - 1] += s;
      } else {
        lines.push(s);
      }
    }
    const parsed = [];
    for (const line of lines) {
      const m = line.match(/^(.+?)\s*(\d+[.]?\d*)\s*%\s*$/);
      const name = m ? m[1].trim() : line.trim();
      const pct = m ? parseFloat(m[2]) : null;
      parsed.push({ raw: line, name, pct, entry: null });
    }
    for (const ing of parsed) {
      // 精确匹配：名称或别名
      for (const e of dict.ingredients) {
        if (e.name === ing.name || e.name_en.toLowerCase() === ing.name.toLowerCase()) { ing.entry = e; break; }
        if (e.aliases && e.aliases.some(a => a.toLowerCase() === ing.name.toLowerCase())) { ing.entry = e; break; }
      }
      // 模糊匹配：字典条目名包含输入名（防子串误判：鸭肉粉 ≠ 鸭肉）
      if (!ing.entry) {
        for (const e of dict.ingredients) {
          const names = [e.name, e.name_en, ...(e.aliases || [])];
          if (names.some(n => n.length >= ing.name.length && n.includes(ing.name))) { ing.entry = e; break; }
        }
      }
      // 已知后缀剥离后重试：「枯草芽孢杆菌益生菌」→ 剥「益生菌」→「枯草芽孢杆菌」
      if (!ing.entry) {
        for (const suf of SUFFIXES) {
          if (ing.name.length > suf.length + 1 && ing.name.endsWith(suf)) {
            const core = ing.name.slice(0, -suf.length).trim();
            if (!core) continue;
            for (const e of dict.ingredients) {
              if (e.name === core || (e.aliases || []).includes(core)) { ing.entry = e; break; }
              const names = [e.name, e.name_en, ...(e.aliases || [])];
              if (names.some(n => n.length >= core.length && n.includes(core))) { ing.entry = e; break; }
            }
            if (ing.entry) break;
          }
        }
      }
    }
    return parsed;
  }

  // ── 五维评分 ──
  class Dims {
    constructor() {
      this._ = {
        protein:      { max: 40, score: 20, plus: [], minus: [] },
        carb:         { max: 25, score: 15, plus: [], minus: [] },
        additive:     { max: 20, score: 12, plus: [], minus: [] },
        transparency: { max: 15, score: 8,  plus: [], minus: [] },
        functional:   { max: 10, score: 3,  plus: [], minus: [] }
      };
    }
    add(k, pts, note) { this._[k].score += pts; if (note) this._[k].plus.push(note); }
    sub(k, pts, note) { this._[k].score -= pts; if (note) this._[k].minus.push(note); }
    done() {
      const out = {}; let t = 0;
      for (const [k, v] of Object.entries(this._)) {
        v.score = Math.max(0, Math.min(v.max, v.score));
        t += v.score;
        out[k] = { score: v.score, max: v.max, plus: v.plus, minus: v.minus };
      }
      out._total = t;
      return out;
    }
  }

  // ── 公共分析函数 ──
  function analyze(ingredientText, opts = {}) {
    const { name, price } = opts;
    const species = opts.species === '猫' ? '猫' : '犬';
    const isCat = species === '猫';
    // 品牌/产品名自动识别与剥离（不参与成分解析）
    const ext = extractBrand(ingredientText, name);
    // 成分分析保证值先剥离（避免「粗蛋白≥32%」污染成分匹配），随后参与达标评分
    const gres = extractGuarantees(ext.text, species);
    const parsed = match(gres.rest);
    // 标记裸肉名（仅标「鸡肉/牛肉」未标加工方式，知识库 §4.4 标签违规；无论是否匹配到字典都标记）
    parsed.forEach(p => { if (BARE_MEAT_RE.test(p.name)) p.bareMeat = true; });
    const matched = parsed.filter(p => p.entry);
    // 营销/噪音词归入 ignored：显示层与评分层都剔除（不影响第一位/覆盖率/成分总数）
    const ignored = parsed.filter(p => !p.entry && IGNORE_RE.test(p.name));
    const unmatched = parsed.filter(p => !p.entry && !IGNORE_RE.test(p.name));
    const active = parsed.filter(p => p.entry || !IGNORE_RE.test(p.name)); // 参与评分的真实成分集合
    const ids = new Set(matched.map(p => p.entry.id));
    const has = id => ids.has(id);
    const any = list => list.some(id => ids.has(id));
    const inTop = (n, list) => matched.slice(0, n).some(p => list.includes(p.entry.id));

    const d = new Dims();

    // ── 蛋白质量 (max 40) ──
    const firstRaw = active[0]; // 首位原始位置（透明度判定用，未识别则诚实扣分）
    const first = active.find(p => p.entry) || firstRaw; // 功能首位：容错跳过未识别成分，找首个已识别项

    if (firstRaw) {
      if (!firstRaw.entry) {
        // 分级：营销噪音/包装碎片 → 扣分；未知品牌/产品名变体（已剥离过但留片段）→ 不扣分只提示
        const isNoiseFirst = IGNORE_RE.test(firstRaw.name) || STRONG_NOISE_RE.test(firstRaw.name);
        if (isNoiseFirst) {
          d.sub('transparency', 3, `首位「${firstRaw.name}」为非成分内容`);
        } else if (first && first !== firstRaw) {
          // 首段是未知品牌/产品名片段但已识别到有效成分 → 不扣分，避免误伤真实评分
          // 中性提示，让用户知道此处不识别
        } else {
          d.sub('transparency', 3, `首位「${firstRaw.name}」未在字典中识别`);
        }
      }
    }
    if (first && first !== firstRaw && !firstRaw.entry) {
      // 首位是噪音/未识别，但找到了第一个已识别成分 —— 给出功能首位的正向结论
      d.add('transparency', 1, `第一位有效成分「${first.entry.name}」可判断蛋白来源`);
    }
    if (first) {
      if (!first.entry) {
        // 极端情况：所有 token 都未识别，无法判断蛋白来源质量
        d.sub('protein', 5, `无法判断蛋白来源质量（无可识别成分）`);
      } else {
        const id = first.entry.id;
        if (first.bareMeat) {
          // 仅标「鸡肉/牛肉」未标加工方式（鲜/冻/干/熟）：不给鲜肉加分，记透明度合规扣分
          d.sub('transparency', 10, `仅标「${first.name}」未标加工方式（鲜/冻/干/熟），不符合标签规定`);
        } else if (first.entry.category === 'protein_animal' && first.entry.risk_level === 'safe') {
          if (RG.freshProtein.includes(id) || RG.organMeat.includes(id)) d.add('protein', 15, `第一位「${first.entry.name}」为优质鲜肉/器官肉`);
          else if (RG.namedMeal.includes(id)) d.add('protein', 10, `第一位「${first.entry.name}」为明确来源肉粉`);
          else d.add('protein', 8, `第一位为动物蛋白来源`);
        }
        if (RG.badProtein.includes(id)) d.sub('protein', 10, `第一位「${first.entry.name}」为不明来源副产品粉`);
        if (first.entry.category === 'carbohydrate' || first.entry.category === 'protein_plant')
          d.sub('protein', 15, `第一位不是动物蛋白`);
      }
    }
    // 非首位的裸肉名同样记合规（不重复扣分，仅提示）
    const bareMeatOthers = active.filter(p => p.bareMeat && p !== first);
    if (any(RG.organMeat)) d.add('protein', 4, '含器官肉（天然VA+牛磺酸来源）');
    if (inTop(5, RG.plantProteinFill)) d.sub('protein', 8, '前5位含植物蛋白填充（玉米蛋白粉/大豆蛋白）');
    else d.add('protein', 3, '前5位无植物蛋白填充');

    // ── 碳水质量 (max 25) ──
    // 猫为严格肉食动物，谷物容忍度更低（扣分加重）
    const grainTopPenalty = isCat ? 8 : 5;
    if (matched.slice(0, 3).some(p => RG.grainTop.includes(p.entry.id)))
      d.sub('carb', grainTopPenalty, '前3位含谷物（玉米/小麦/大豆）' + (isCat ? '，猫粮对此更敏感' : ''));
    else d.add('carb', 5, '前3位无玉米/小麦/大豆');

    const top5wPct = matched.slice(0, 5).filter(p => p.pct);
    const cw = top5wPct.filter(p => RG.cornWheat.includes(p.entry.id));
    if (cw.length > 0) {
      const t = cw.reduce((s, p) => s + p.pct, 0);
      if (t >= 8) d.sub('carb', 4, `前5位玉米/小麦合计${t}%`);
    }

    const gTop5 = matched.slice(0, 5).filter(p => RG.grainAll.includes(p.entry.id));
    if (gTop5.length >= 2) d.sub('carb', isCat ? 5 : 3, `前5位含${gTop5.length}种谷物`);
    const gTotal = RG.grainAll.filter(id => ids.has(id)).length;
    if (gTotal >= 3) d.sub('carb', 3, `配方含${gTotal}种谷物`);

    const carbPct = top5wPct.filter(p => p.entry.category === 'carbohydrate').reduce((s, p) => s + p.pct, 0);
    if (carbPct > 35) d.sub('carb', 4, `前5位碳水占比${carbPct}%偏高`);

    // ── 添加剂安全 (max 20) ── 分值已按知识库 §4 校准
    const redLines = [];   // 红线：critical 压至 34(F) / major 压至 49(D)
    const compliance = []; // 合规检查项（知识库 §5）
    if (any(RG.bhaBht)) d.sub('additive', 15, '含BHA/BHT合成抗氧化剂（IARC 2B类，安全性有争议）');
    else if (any(RG.naturalPreservative)) d.add('additive', 3, '天然防腐体系（无BHA/BHT）');

    // 诱食剂/色素按知识库拆分定级：动物水解物直接标注=标签违规 -10；复合调味料/口味增强剂 -10；焦糖色素 -5
    const hasHydrolysate = has('ING050');
    const hasFlavor = has('ING138') || has('ING253');
    const hasCaramelColor = has('ING051');
    if (!hasHydrolysate && !hasFlavor && !hasCaramelColor && !any(RG.vagueFlavor)) {
      d.add('additive', 3, '无模糊诱食剂/焦糖色素');
    } else {
      if (hasHydrolysate) {
        d.sub('additive', 10, '「动物水解物」直接出现在原料表（应标「复合调味料」）');
        compliance.push({ rule: '诱食剂标注', status: 'issue', detail: '配料表直接标注「动物水解物」，按《宠物饲料标签规定》应标为「复合调味料」，属标签违规' });
      }
      if (hasFlavor) d.sub('additive', 10, '含复合调味料/口味增强剂（适口性靠添加剂而非食材）');
      if (hasCaramelColor) d.sub('additive', 5, '含人工色素/焦糖色素（无营养必要）');
      if (!hasHydrolysate && !hasFlavor && !hasCaramelColor) d.sub('additive', 4, '含诱食剂/焦糖色素');
    }

    if (any(RG.ethoxyquin)) d.sub('additive', 4, '含乙氧基喹啉（EU已禁用）');
    if (any(RG.sucrose)) d.sub('additive', 5, '含蔗糖（零营养纯热量）');
    if (any(RG.carrageenan)) d.sub('additive', 2, '含卡拉胶（肠胃敏感犬猫需留意）');
    // 禁用成分（亚硝酸钠等，丙二醇单独按物种处理）：红线 critical
    const bannedHard = RG.banned.filter(id => !RG.propyleneGlycol.includes(id));
    if (any(bannedHard)) {
      d.sub('additive', 20, '含禁用成分（亚硝酸钠）');
      redLines.push({ rule: '禁用成分', severity: 'critical', detail: '配料含亚硝酸钠等禁用成分，属《饲料原料目录》之外的违禁物质' });
    }
    // 丙二醇：猫粮禁用（FDA，红线 critical）；犬粮可用但需关注 -10（知识库 §4.1）
    if (any(RG.propyleneGlycol)) {
      if (isCat) {
        d.sub('additive', 25, '丙二醇对猫有溶血毒性，FDA禁止用于猫粮');
        redLines.push({ rule: '猫粮含丙二醇', severity: 'critical', detail: '丙二醇可致猫溶血性贫血，FDA 禁止用于猫粮' });
      } else {
        d.sub('additive', 10, '含丙二醇（猫粮禁用；犬粮可用但需关注）');
      }
    }

    // ── 透明度 (max 15) ──
    if (any(RG.vagueSource))
      d.sub('transparency', 7, '含不标来源的模糊成分（肉骨粉/动物脂肪/口味增强剂）');
    if (any(RG.boneMealUnspecified))
      d.sub('transparency', 3, '含不标动物来源的肉骨粉');
    if (any(RG.fatLabeled) && !any(RG.animalFatUnspecified))
      d.add('transparency', 3, '脂肪来源标注明确');
    if (active.length > 0 && matched.length / active.length > 0.8)
      d.add('transparency', 2, `配料表覆盖率${Math.round(matched.length/active.length*100)}%`);

    // ── 成分分析保证值达标（知识库 §3.3，数据已在 match 前剥离）──
    const guar = gres.guarantees;
    if (guar) {
      const std = STANDARDS[species][guar.stage];
      const gp = guar.protein;
      if (gp) {
        if (gp.value >= std.protein) {
          d.add('protein', 5, `粗蛋白保证值 ${gp.value}% 达国标（${guar.standardRef} ${guar.stageLabel} ≥${std.protein}%）`);
          if (gp.value >= std.protein * 1.2)
            d.add('protein', 5, `粗蛋白保证值超出国标 20% 以上`);
        } else {
          d.sub('protein', 10, `粗蛋白保证值 ${gp.value}% 低于国标（${guar.standardRef} ${guar.stageLabel} ≥${std.protein}%）`);
          redLines.push({ rule: '粗蛋白低于国标', severity: 'major', detail: `粗蛋白保证值 ${gp.value}% 低于 ${guar.standardRef} ${guar.stageLabel}最低要求 ${std.protein}%` });
        }
      }
      const failItems = guar.items.filter(it => it.status === 'fail' && it.key !== 'protein');
      if (failItems.length > 0)
        compliance.push({ rule: '保证值达标', status: 'issue', detail: failItems.map(it => `${it.name}${it.value}%（标准${it.standard}）`).join('、') + ' 未达国标' });
      if (guar.items.length >= 4) d.add('transparency', 2, `保证值标注完整（${guar.items.length} 项）`);
    }

    // ── 合规检查（知识库 §5 可检测项）──
    if (bareMeatOthers.length > 0)
      compliance.push({ rule: '加工方式标注', status: 'issue', detail: `「${bareMeatOthers.map(p => p.name).join('」「')}」仅标肉类名称，未标加工方式（鲜/冻/干/熟），不符合《宠物饲料标签规定》` });
    const withPct = active.filter(p => p.pct != null);
    if (withPct.length >= 3) {
      let ascending = true;
      for (let i = 1; i < withPct.length; i++) if (withPct[i].pct < withPct[i - 1].pct) { ascending = false; break; }
      if (ascending && withPct[withPct.length - 1].pct > withPct[0].pct)
        compliance.push({ rule: '降序排列', status: 'issue', detail: '标注百分比的成分未按加入量降序排列，疑似标签违规（国标强制降序）' });
    }
    if (!guar)
      compliance.push({ rule: '保证值', status: 'info', detail: '未检出成分分析保证值（粗蛋白/粗脂肪等），无法评估营养达标情况' });

    // ── 功能性 (max 10) ──
    const hasTaurine = any(RG.taurine);
    if (hasTaurine) d.add('functional', 2, '含牛磺酸');
    if (any(RG.omega3)) d.add('functional', 2, '含Omega-3（美毛抗炎）');
    if (any(RG.prebiotic)) d.add('functional', 1, '含益生元（FOS/MOS）');
    if (any(RG.probiotic)) d.add('functional', 1, '含益生菌');
    if ((any(RG.jointGlucosamine) && any(RG.jointChondroitin)) || any(RG.jointGreenLipped)) d.add('functional', 1, '含关节保健成分');
    if (any(RG.lCarnitine)) d.add('functional', 1, '含左旋肉碱（心脏/体重管理）');

    const dims = d.done();
    let total = dims._total;
    const speciesNotes = [];

    // 猫粮：牛磺酸为必需营养素且猫无法自体合成，缺失一票否决（红线 critical）
    if (isCat && !hasTaurine) {
      redLines.push({ rule: '猫粮牛磺酸缺失', severity: 'critical', detail: '猫无法自体合成牛磺酸，长期缺乏可致扩张型心肌病与视网膜退化' });
      speciesNotes.push('猫粮未检出牛磺酸 — 猫无法自体合成牛磺酸，长期缺乏可致扩张型心肌病与视网膜退化，一票否决');
    }
    // 红线封顶：critical → 34（F 区间）；major → 49（D 区间）；多条取最严
    for (const rl of redLines) total = Math.min(total, rl.severity === 'critical' ? 34 : 49);

    // 等级
    let grade, gradeLabel;
    if (total >= 80) { grade = 'A'; gradeLabel = '优质 — 配方优秀，放心推荐'; }
    else if (total >= 65) { grade = 'B'; gradeLabel = '良好 — 配方良好，少数成分可优化'; }
    else if (total >= 50) { grade = 'C'; gradeLabel = '一般 — 存在多个需注意的成分'; }
    else if (total >= 35) { grade = 'D'; gradeLabel = '较差 — 不推荐长期使用'; }
    else { grade = 'F'; gradeLabel = '不合格 — 含禁用或严重问题成分'; }
    // 红绿灯（知识库 §2：🟢≥80 推荐级 / 🟡60–79 合格存疑 / 🔴<60 谨慎级）
    const trafficLight = total >= 80 ? '🟢' : total >= 60 ? '🟡' : '🔴';
    const trafficLabel = total >= 80 ? '推荐级' : total >= 60 ? '合格/存疑级' : '谨慎级';

    // 警告 & 亮点
    const warnings = parsed.filter(p => p.entry && p.entry.risk_level === 'warning')
      .map(p => ({ name: p.entry.name, reason: String(p.entry.disadvantage || '').substring(0, 120) }));
    const highlights = matched.filter(p => p.entry.score_impact >= 2)
      .map(p => ({ name: p.entry.name, note: String(p.entry.advantage || '').substring(0, 80) }));

    recordUnrecognized(unmatched.map(p => p.name), opts);
    // 覆盖率分母排除营销噪音（ignored），真实成分覆盖率才准确
    const effectiveTotal = parsed.length - ignored.length;
    const coverage = effectiveTotal > 0 ? matched.length / effectiveTotal : 0;
    // 无效输入识别：token 不少，且（有效覆盖率过低 或 噪音过半）→ 大概率不是配料表
    const notIngredients = parsed.length >= 3
      && (coverage < 0.3 || ignored.length / parsed.length >= 0.5);
    return {
      meta: {
        product: name || ext.detected || null,
        detectedName: ext.detected,
        priceHint: price || null,
        species: species,
        engineVersion: '2.4',
        dictVersion: (dict.meta && dict.meta.version) || 'unknown'
      },
      score: { total, grade, gradeLabel, trafficLight, trafficLabel, dims },
      speciesNotes,
      redLines,
      compliance,
      guarantees: guar,
      disclaimer: DISCLAIMER,
      alternatives: findAlternatives(total, price || null, species),
      notIngredients,
      coverageNote: notIngredients
        ? '这段文字看起来不是配料表（识别率过低），请粘贴包装背面的配料表'
        : (coverage < 0.6 && effectiveTotal > 0
          ? `配料表覆盖率仅 ${Math.round(coverage * 100)}%，本次评分基于已识别成分，置信度较低，结论仅供参考`
          : null),
      ingredients: {
        total: active.length,
        matched: matched.length,
        top5: matched.slice(0, 5).map(p => ({
          name: p.entry.name, pct: p.pct, risk: p.entry.risk_level, category: p.entry.category
        })),
        unmatched: unmatched.map(p => p.name),
        ignored: ignored.map(p => p.name),
        all: parsed.map(p => ({
          raw: p.raw,
          name: p.name,
          pct: p.pct,
          matched: !!p.entry,
          ignored: !p.entry && IGNORE_RE.test(p.name),
          dictId: p.entry ? p.entry.id : null,
          dictName: p.entry ? p.entry.name : null,
          risk: p.entry ? p.entry.risk_level : 'unknown',
          scoreImpact: p.entry ? p.entry.score_impact : 0
        }))
      },
      warnings,
      highlights
    };
  }

  // 批量分析 + 排名 + 同价位推荐
  function analyzeBatch(cases) {
    const results = cases.map(c => analyze(c.text, { name: c.name, price: c.price, species: c.species }));
    results.sort((a, b) => b.score.total - a.score.total);

    // 同价位推荐
    const recs = [];
    for (const r of results) {
      if (!r.meta.priceHint) continue;
      const better = results.find(x =>
        x.meta.priceHint && x.meta.priceHint <= r.meta.priceHint + 5 &&
        x.score.total > r.score.total + 3
      );
      if (better) recs.push({
        from: { product: r.meta.product, price: r.meta.priceHint, score: r.score.total },
        to: { product: better.meta.product, price: better.meta.priceHint, score: better.score.total },
        diff: better.score.total - r.score.total
      });
    }
    return { results, recommendations: recs };
  }

  return {
    analyze: analyze,
    analyzeBatch: analyzeBatch,
    findAlternatives: findAlternatives,
    engineVersion: '2.4',
    dictVersion: (dict.meta && dict.meta.version) || 'unknown',
    ingredientCount: dict.ingredients.length
  };
});
