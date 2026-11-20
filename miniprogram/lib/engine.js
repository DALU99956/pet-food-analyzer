// 宠粮成分分析引擎 v2.4 — 同构核心模块（Node.js / 浏览器共用）
//
// Node.js 用法:
//   const { analyze } = require('./engine');
//   const result = analyze('鲜鸡肉20%, 鸡肉粉, ...', { name: '产品名', price: 30, species: '犬' });
//
// 浏览器用法（demo/engine.browser.js 加载字典后注入，无需 eval）:
//   <script src="../engine.js"><\/script>  → 暴露 window.PetFoodEngineFactory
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
    // 小程序 / 纯注入环境：只导出工厂函数，字典由调用方 require 后注入
    //   const factory = require('../../lib/engine.js')
    //   const dict = require('../../lib/dict.js')
    //   const engine = factory.createEngine(dict, { skipRecalc: true })
    module.exports = factory;
    module.exports.createEngine = factory;
  } else {
    // 浏览器: 仅暴露工厂，由调用方 fetch 字典后注入
    root.PetFoodEngineFactory = factory;
  }
})(typeof self !== 'undefined' ? self : this, function createEngine(dict, options) {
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

  // 物种风险查询：读取成分的 species_rule 字段（数据驱动，猫狗差异不再硬编码）
  // risk 枚举：banned=红线critical / required=猫必需缺失红线 / warning=扣分 / safe=无特殊
  function speciesRisk(id, species) {
    const ing = dict.ingredients.find(i => i.id === id);
    if (!ing || !ing.species_rule) return null;
    const rule = ing.species_rule[species];
    return rule ? rule.risk : null;
  }

  // 品牌库：粘贴文本首段若为品牌/产品名，自动剥离（不作为成分评分）
  var DEFAULT_BRANDS = ['麦富迪','皇家','渴望','爱肯拿','巅峰','诚实一口','伯纳天纯','鲜朗','比乐','疯狂小狗','冠能','耐威克','卫仕','蓝氏','网易严选','高爷家','阿飞和巴弟','有鱼','红狗','发育宝','宝路','伟嘉','希尔思','纽翠斯','百利','素力高','福摩','卡比','荒野盛宴'];
  var BRANDS = (dict.meta && dict.meta.brands) || DEFAULT_BRANDS;
  // 营销/非成分噪音词：匹配到即归入 ignored，不污染「未识别成分」列表；品牌延展也用它防止吞掉"常卖价/原价"等
  var IGNORE_RE = /(好评|评价|京东|天猫|淘宝|抖音|销量|旗舰|畅销|款式|净含量|保质期|生产日期|条形码|二维码|成分表|营养成分|保证值|宠物食品|系列|升级款|新包装|试吃装|额外添加|常卖价|原价|现价|活动价|促销价|秒杀价|到手价|官方价|参考价|建议零售价|市场价|零售价|抢购|限量|包邮|正品|直降|立减|优惠|促销|打折|预售价|价格|元\/|[¥￥]\d|果蔬|浆果|复合膳食纤维|复合维生素|维生素群|矿物质群|矿物群|抗氧化剂|防腐剂|组方|风味增强|香味增强剂|保存剂|抗氧化物|B族|钙磷锌铁|钙磷镁|Omega-3|Omega-6|DHA来源|三文鱼源|牛肉味|鸡肉味|海洋风味|冻干双拼|冻干鸡肉粒|冻干蛋黄|鱼粒|多拼|双拼|0谷物|0肉粉|0玉米|0大豆|0香精|0诱食剂|0色素|0防腐|0化学|益生菌\+|益生元\+|重益生菌|重益生元|种益生菌|种益生元|活性益生菌|益生菌群|肠道调理|双蛋白配方|科学营养|口粮|主粮|成猫款|成犬款|微量元素|维生素及类维生素|肉类及其制品|富含膳食纤维|富含OMEGA|部分酶解|菌株编号|CCTCC|Composition|tables|Naturebridge|所注数值|添加|来源|来自|\*|奶糕|部分|营养|技术性|技術性|毫克|水果|胶凝剂|国际单位|衍生物|肉类|谷物|分析|磅|公斤|体重|每日|喂食|指引|表格|批次|工厂|登记|最佳食用|参阅|存放|阴凉|陰涼|增稠剂|各種糖|各种糖|酵母产品|最低|最高|最大|最小|典型值|谷类|海鲜|鱼介类|酸化剂|著色剂|着色剂|风味混合物|添加剂|确保|保证|粗纤维|粗蛋白|粗脂肪|粗灰分|消化率|口味|维生素及矿物质|维生素B复合物|产品成分)/;
  // 强营销词（阻止品牌延展吞入）；升级款/新包装等允许作为产品名变体
  var STRONG_NOISE_RE = /(常卖价|原价|现价|促销价|秒杀价|到手价|抢购|限量|包邮|直降|立减|优惠|促销|打折|预售价|元\/|官方价|参考价|建议零售价|市场价|零售价|活动价)/;

  // 从文本中提取品牌/产品名，返回剥离后的配料表正文
  function extractBrand(text, explicitName) {
    if (explicitName) return { text: text, detected: null };
    let src = String(text);
    // 0. 剥离平台前缀：【京东】【淘宝】【天猫】【拼多多】【抖音】/ [京东自营] 等
    src = src.replace(/^\s*[\[【][^\]】]{1,12}[\]】]\s*/, '');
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

  // 从文本中提取价格（元/斤），支持「约20-35元/斤」「¥89」「89元」「常卖价 ¥365」「现价 59.9」等
  function extractPrice(text) {
    const src = String(text || '');
    // 1. 单价「约X元/斤」「约X-Y元/斤」→ 取区间下限（最符合「价格/斤」输入框语义）
    let m = src.match(/约\s*(\d+(?:\.\d+)?)\s*(?:[-~—至]\s*\d+(?:\.\d+)?)?\s*元\s*[/／]\s*斤/);
    if (m) return parseFloat(m[1]);
    // 2. 带价格关键词（常卖价/原价/现价/到手价等）后跟数字
    m = src.match(/(?:常卖价|原价|现价|促销价|秒杀价|到手价|抢购价|活动价|官方价|参考价|建议零售价|市场价|零售价|预售价|售价|价格)\s*[:：]?\s*[¥￥]?\s*(\d+(?:\.\d{1,2})?)/);
    if (m) return parseFloat(m[1]);
    // 3. 人民币符号 + 数字
    m = src.match(/[¥￥]\s*(\d+(?:\.\d{1,2})?)/);
    if (m) return parseFloat(m[1]);
    // 4. 数字 + 元
    m = src.match(/(\d+(?:\.\d{1,2})?)\s*元/);
    if (m) return parseFloat(m[1]);
    return null;
  }

  // 从原始文本提取产品名（品牌库命中 + 显式前缀 + markdown/序号清洗）
  // 辅助：在原文中找「品牌 + 产品系列名」的完整产品名（用于品牌行只写了简短品牌名的情况）
  function expandBrandInTitle(src, brand) {
    // 找「品牌 后缀」在原文中的首次出现（标题行/正文都行），复用延展规则
    const re = new RegExp(brand.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '([^\\n\\r]{1,30})');
    const hit = src.match(re);
    if (!hit) return null;
    let tail = hit[1];
    // 延展：吃掉后续产品系列词，遇营销词/括号/数字停
    let out = brand;
    for (let i = 0; i < 3; i++) {
      const nx = tail.match(/^\s*([^\s,，、;；|\/／%]{1,18})(?=\s|$|[,，、;；|\/／%])/);
      if (!nx) break;
      const w = nx[1];
      const dictHit = w => dict.ingredients.some(e => e.name === w || (e.aliases || []).includes(w));
      if (dictHit(w) || /%/.test(w) || /\d$/.test(w) || STRONG_NOISE_RE.test(w) ||
          ((w.indexOf('（') >= 0 || w.indexOf('(') >= 0) && !/[\）)]$/.test(w))) break;
      out += ' ' + w;
      tail = tail.slice(nx[0].length);
    }
    return out.length > brand.length ? out : null;
  }

  function extractProductName(text) {
    let src = String(text || '');
    // 0a. 剥离 markdown 粗体 **品牌：**
    src = src.replace(/\*\*/g, '');
    // 0b. 剥离行首 markdown 标题 ## / ###
    src = src.replace(/^\s*#{1,6}\s*/gm, '');
    // 0c. 剥离序号：狗粮① 猫粮② 等
    src = src.replace(/^\s*(?:狗粮|猫粮|犬粮|成犬粮|幼犬粮|成猫粮|幼猫粮)\s*[①②③④⑤⑥⑦⑧⑨⑩\d]\s*/gm, '');
    // 0d. 剥离平台前缀：【京东】【淘宝】等
    src = src.replace(/^\s*[\[【][^\]】]{1,12}[\]】]\s*/, '');
    // 1. 显式前缀：品牌：XX（取到逗号/括号前）
    const m = src.match(/(?:品牌|产品名|产品名称|品名)\s*[:：]\s*([^,，、;；\n（(]{2,30})/);
    if (m) {
      const brand = m[1].trim();
      // 如果是字典里的品牌，去原文找「品牌 + 产品系列名」的完整产品名（如「麦富迪 BARF霸弗天然猫粮」）
      const expanded = expandBrandInTitle(src, brand);
      return expanded || brand;
    }
    // 2. 首个 token 命中品牌库（含产品名延展）
    const tok = src.match(/^\s*([^\s,，、;；|\/／]{2,20})[\s,，、;；|\/／]/);
    if (tok) {
      const t = tok[1];
      const hit = BRANDS.some(b =>
        t === b ||
        (t.indexOf(b) === 0 && t.length <= b.length + 12) ||
        (b.length > 2 && t.indexOf(b) === 0)
      );
      if (hit) {
        let detected = t;
        let rest = src.slice(src.indexOf(t) + t.length);
        const dictHit = w => dict.ingredients.some(e => e.name === w || (e.aliases || []).includes(w));
        for (let i = 0; i < 3; i++) {
          const nx = rest.match(/^\s+([^\s,，、;；|\/／%]{1,18})(?=\s|$|[,，、;；|\/／%])/);
          if (!nx) break;
          const w = nx[1];
          if (dictHit(w) || /%/.test(w) || /\d$/.test(w) || STRONG_NOISE_RE.test(w) ||
              ((w.indexOf('（') >= 0 || w.indexOf('(') >= 0) && !/[\）)]$/.test(w))) break;
          detected += ' ' + w;
          rest = rest.slice(nx[0].length);
        }
        return detected;
      }
    }
    return null;
  }

  // 仅 Node.js 环境记录未识别成分到 data/unrecognized.log，供自学习技能消费
  // 防无限增长：①按成分名去重（同一条不重复记）②文件超过 5MB 自动轮转到 .old
  var isNode = typeof process !== 'undefined' && process.versions && !!process.versions.node;
  function recordUnrecognized(unmatched, opts) {
    if (!isNode || !unmatched || unmatched.length === 0) return;
    try {
      var fs = require('fs'), path = require('path');
      var logPath = path.join(__dirname, 'data', 'unrecognized.log');
      // 去重：读取已有成分名集合，只追加新成分（保持文件名不变，便于 learn-batch 消费）
      var known = new Set();
      if (fs.existsSync(logPath)) {
        var existing = fs.readFileSync(logPath, 'utf8');
        existing.split('\n').forEach(function (line) {
          var m = line.match(/\|\s*([^\n]+)$/);
          if (m) m[1].split(/,\s*/).forEach(function (w) { var k = w.trim(); if (k) known.add(k); });
        });
      }
      var fresh = unmatched.filter(function (w) { return !known.has(w); });
      if (fresh.length === 0) return;
      // 轮转：超过 5MB 时归档旧文件
      var MAX = 5 * 1024 * 1024;
      if (fs.existsSync(logPath) && fs.statSync(logPath).size > MAX) {
        var oldPath = logPath.replace(/\.log$/, '.old.log');
        try { fs.renameSync(logPath, oldPath); } catch (e) {}
      }
      var ts = new Date().toISOString();
      var ctx = opts && opts.name ? ' [' + opts.name + ']' : '';
      fs.appendFileSync(logPath, ts + ctx + ' | ' + fresh.join(', ') + '\n');
    } catch (e) { /* 记录失败不影响评分主流程 */ }
  }

  // ── 成分匹配 ──
  // 剂量/单位噪声 token（如 "200mg"、"kg"、"110亿CFU"），非成分，直接过滤
  var DOSE_RE = /^\d+(\.\d+)?\s*(mg|g|kg|μg|iu|cfu|亿|亿cfu)+$/i;
  var UNIT_RE = /^(mg|g|kg|μg|iu|cfu)$/i;
  // 剂量后缀剥离（括号内草本组方场景）：白术200mg/kg → 白术
  // 兼容科学计数法（8×10¹⁰CFU、2.5×10⁹CFU）、千分号（0.1‰）、欧盟编号尾（铁(E1)39mg）
  var SUP_NUM = '[\\u00B9\\u00B2\\u00B3\\u2070-\\u2079]'; // 上标数字（字符类，搭配 + 使用）
  // 科学计数法菌数剂量：兼容上标(10¹⁰)、普通数字(1×1010)、星号(2*10^10)、大小写 x/X
  var SCI_CFU = '\\d+(?:\\.\\d+)?\\s*[×xX*]\\s*10\\s*\\^?\\s*(?:' + SUP_NUM + '+|\\d{1,4})\\s*(?:CFU|cfu)(?:\\s*\\/\\s*kg)?';
  var DOSE_TAIL_RE = new RegExp('(?:' + SCI_CFU + '|\\d+(?:\\.\\d+)?\\s*(?:亿|万)?\\s*(?:mg|g|kg|μg|iu|cfu|亿cfu)(?:\\s*\\/\\s*(?:kg|g|mg|cfu))?|\\d+(?:\\.\\d+)?\\s*‰)', 'gi');
  // 已知后缀剥离（模糊匹配前）：枯草芽孢杆菌益生菌 → 枯草芽孢杆菌
  var SUFFIXES = ['益生菌', '提取物', '粉末', '干粉', '颗粒', '粉剂'];

  // ── 成分分析保证值解析（知识库 §3.3 / §6）──
  // 从文本中提取「粗蛋白≥32%」这类保证值，返回解析结果与剔除保证值后的配料正文
  var GUAR_ITEM_RE = /(粗?蛋白(?:质)?|粗?脂肪|粗?纤维|粗?灰分|水分|钙|总磷|磷|牛磺酸|水溶性氯化物|赖氨酸)\s*(?:以[^(（]{1,8}[)）])?\s*([≥>≧≤<≦]{1,2})?\s*(\d+(?:\.\d+)?)\s*%/g;
  // 营养保证值段剥离：国产「成分分析保证值：…」与进口「营养分析/典型分析：…」写法不一，
  // 且常见无「粗」前缀（脂肪30%、纤维2%、灰质12%），GUAR_ITEM_RE 覆盖不到 → 从标签起整段剔除
  var GUAR_SEG_RE = /(?:营养分析|成分分析保证值|成分分析|营养成分表|营养保证值|典型分析|保证值|Guaranteed\s+Analysis|Typical\s+Analysis)\s*[:：]?[^\n。！？]{0,220}/gi;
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
    // 营养保证值段残余剥离（进口粮常见无「粗」前缀：脂肪30%、纤维2%、灰质12%；GUAR_ITEM_RE 覆盖不到）
    rest = rest.replace(GUAR_SEG_RE, ',');
    if (items.length === 0) return { guarantees: null, rest: rest };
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
  var DISCLAIMER = '本报告基于产品公开配料表与标签信息的客观呈现，评分反映配料表的标注与结构，不代表实验室检测结果或品牌整体品质；仅供参考，不构成医疗、营养或喂养建议。宠物个体差异大，具体喂养与健康问题请咨询执业兽医。文中品牌名仅为分析对象，不构成推荐或贬损。';

  // 扣分说明：写进「值得留意」段，避免读者把「标注不清」误读成「原料有害」
  var MINUS_HINTS = [
    [/不标来源|肉骨粉|模糊成分/, '未写清具体动物种类，属「标注透明度」问题；不代表原料有害'],
    [/动物水解物/, '水解蛋白是风味/诱食成分，标签应标「复合调味料」；属标注问题，不是安全问题'],
    [/BHA|BHT/, 'IARC 2B 类，安全性有争议'],
    [/诱食剂|口味增强/, '靠风味物质提升适口性，可能掩盖原料本身不足'],
    [/植物蛋白/, '植物蛋白吸收率低于动物蛋白，用于拉高蛋白标称值'],
    [/玉米|小麦|谷物/, '谷物占比偏高，碳水营养密度低于动物蛋白'],
    [/未标加工方式/, '标签规定要求标注加工方式与动物种类'],
    [/低于国标/, '保证值未达对应阶段国标最低要求'],
    [/牛磺酸/, '猫无法自体合成，长期缺乏有健康风险']
  ];

  // ── 配料表自动提取（OCR/截图常混入公告、产品图等无关内容）──
  // 三层策略：①定位起始/终止标记 ②按行特征评分 ③连续重复行去重
  var ING_START_RE = /(原料组成|配料表|^配料|成分表|成分[:：、]?(?!\s*分[析析])|添加剂\s*组成|Ingredients|Compositions?)/i;
  var ING_STOP_RE = /(成分分析保证值|营养成分表|营养保证值|保证值|营养成分|产品特点|产品线|工艺特色|工艺|平台热销|平台表现|热销表现|品牌\s*[:：]|价格\s*[:：]|适用\s*[:：]|累计销量|服务家庭|月人气|销量趋势|综合评分|数据采集|数据来源|筛选标准|覆盖平台|数据完整性|抓取说明|横向对比|总表|产品参数|规格参数|包装图片|随机发货|变更前|变更后|过敏源|过敏信息|Ingredients\s*$|Directions|Feeding\s+Guide|保质期\s*[:：]|产品标准号|产品许可证|净含量\s*[:：]|\b网址\s*[:：]|官方|扫码|微信公众号)/i;
  var MULTI_SEP_RE = /[、,，;；]/g;
  // 中文食材常见结尾字
  var ING_END_CHARS = '肉粉油籽叶片粒膏液汁糖盐酸碱素质提取物米麦豆鸡鸭鱼牛羊猪';
  function scoreIngredientLine(line) {
    var s = String(line).trim();
    if (!s) return 0;
    if (s.length < 6) return 0; // 太短不是配料（去掉长度上限：OCR 常把左右两栏拼成一行 600+ 字符）
    // 注释/说明行直接排除（电商详情页常见「注：」「产品标注：」「品牌宣称」等非配料说明）
    if (/^(注\s*[:：]|注$|产品标注|品牌宣称|完整百分比|数据来源|数据采集|筛选标准|覆盖平台)/.test(s)) return 0;
    var score = 0;
    var sepCount = (s.match(MULTI_SEP_RE) || []).length;
    if (sepCount >= 2) score += 2;
    else if (sepCount >= 1) score += 1;
    if (/\d+(?:\.\d+)?\s*%/.test(s)) score += 2; // 含百分比
    if (/[\u4e00-\u9fff]{2,4}$/.test(s)) {
      var tail = s.slice(-2);
      if (ING_END_CHARS.indexOf(tail[0]) >= 0) score += 1;
      else if (ING_END_CHARS.indexOf(tail[1]) >= 0) score += 1;
    }
    var cn = (s.match(/[\u4e00-\u9fff]/g) || []).length;
    if (cn / s.length > 0.5) score += 1;
    return score;
  }
  // 起止标记在去空格后的文本上匹配，兼容 OCR「原 料 组 成」之类断词
  function stripSpaces(s) { return String(s).replace(/\s+/g, ''); }
  function matchesAny(text, re) {
    var stripped = stripSpaces(text);
    return re.test(text) || re.test(stripped);
  }
  // 字典成分名/别名的查找表（一次性构建 + 缓存），供「无标签原料行」判定使用
  var _dictKeys = null;
  function dictKeySet() {
    if (!_dictKeys) {
      _dictKeys = new Set();
      dict.ingredients.forEach(function (e) {
        if (e.name) _dictKeys.add(e.name);
        (e.aliases || []).forEach(function (a) { if (a) _dictKeys.add(a); });
      });
    }
    return _dictKeys;
  }

  function extractIngredientLines(text) {
    var src = String(text || '');
    if (!src.trim()) return src;
    // 清理 markdown/富文本残留：加粗 **、行首 # 标题、> 引用、表格 | 分隔
    src = src.replace(/^\s*>\s*/gm, '');           // markdown 引用符
    src = src.replace(/\*\*/g, '');                // 加粗符
    src = src.replace(/^\s*#{1,6}\s*/gm, '');      // 标题符
    src = src.replace(/^\s*\|/gm, '').replace(/\|\s*$/gm, ''); // 表格首尾竖线
    var lines = src.split(/\r?\n|[。！？!?]/).map(function (s) { return s.trim(); }).filter(Boolean);
    if (lines.length < 2) return src;
    // 第一层：找起止标记（每行做原始+去空格两种匹配）
    var stopRe = new RegExp(ING_STOP_RE.source, ING_STOP_RE.flags);
    var startIdx = -1, stopIdx = lines.length;
    for (var i = 0; i < lines.length; i++) {
      if (startIdx < 0 && matchesAny(lines[i], ING_START_RE)) { startIdx = i; continue; }
      if (startIdx >= 0 && i > startIdx && matchesAny(lines[i], stopRe)) { stopIdx = i; break; }
    }
    // OCR 常把两栏配料拼成一行 600+ 字符 → 用分隔符碎片化后再合并
    function splitLongLine(l) {
      var chunks = l.split(/[，,、;；]/).map(function (c) { return c.trim(); }).filter(function (c) { return c.length >= 2; });
      return chunks.length >= 3 ? chunks.join('、') : l;
    }
    var slice;
    if (startIdx >= 0) {
      // 起止标记命中后，每行仍需通过 score 过滤（OCR 底部常有产品图文字乱码混入）
      slice = [];
      // 起始标记「之前」可能还有无标签的原料行：复制/OCR 时常见「原料组成」标签丢了，
      // 但后面的「添加剂组成」带标签 → startIdx 落到添加剂行，前面的配料会整段丢失。
      // 判定标准：分段 ≥4 且「能命中字典成分 ≥2 个」——比关键词黑名单可靠（不会被「果蔬/益生元」等泛称误杀）
      var KEYS = dictKeySet();
      for (var p = 0; p < startIdx; p++) {
        var pl = splitLongLine(lines[p]);
        var chunks = pl.split(/[，,、;；]/).map(function (c) {
          return c.replace(DOSE_TAIL_RE, '').replace(/[\d.%‰×※]/g, '').trim();
        }).filter(function (c) { return c.length >= 2; });
        if (chunks.length < 4) continue;
        var hit = 0;
        for (var ci = 0; ci < chunks.length; ci++) { if (KEYS.has(chunks[ci])) { hit++; if (hit >= 2) break; } }
        if (hit >= 2 && scoreIngredientLine(pl) >= 3) slice.push(pl);
      }
      // ⚠️ 起始行常是「标签 + 内容」同行（如「原料组成：鸡肉、玉米…」，电商详情页主流写法），
      //    不能整行丢弃 —— 剥掉标签后保留内容；纯标签行（「原料组成：」）剥离后为空，自然跳过。
      var LABEL_RE = /^(?:宠物饲料复合调味料|原料组成|配料表|配料|成分表|添加剂\s*组成|Ingredients|Compositions?)\s*[:：、]?\s*/i;
      var headBody = lines[startIdx].replace(LABEL_RE, '');
      if (headBody) {
        var headLong = splitLongLine(headBody);
        if (scoreIngredientLine(headLong) >= 3) slice.push(headLong);
      }
      for (var k = startIdx + 1; k < stopIdx; k++) {
        var long = splitLongLine(lines[k]);
        if (scoreIngredientLine(long) >= 3) slice.push(long);
      }
    } else {
      slice = [];
      lines.forEach(function (l) {
        var long = splitLongLine(l);
        if (scoreIngredientLine(long) >= 3) slice.push(long);
      });
    }
    // 第三层：去重连续重复行（左右栏扫描重复）
    var dedup = [];
    for (var j = 0; j < slice.length; j++) {
      if (j === 0 || slice[j] !== slice[j - 1]) dedup.push(slice[j]);
    }
    var joined = dedup.length > 0 ? dedup.join('\n') : src;
    // 第四层：清理字符间空格（OCR 常输出「鲜 笛 肉」「40 .9」），保留配料分隔符
    return joined
      .replace(/[ \t]*([%）／）])[ \t]*/g, '$1')
      .replace(/[ \t]*([\(\（])[ \t]*/g, '$1')
      .replace(/(\d)[ \t]+(\d)/g, '$1$2');
  }

  // ── 产品库（内嵌，替代推荐用；配料表来自语料库实测）──
  // score/grade 由引擎启动时用当前字典重算（recalcProductLib），避免硬编码分数随评分规则漂移
  var PRODUCT_LIB = [
    { name: 'Wellness Complete Health 鸡肉燕麦成犬粮', species: '犬', price: null, priceSource: '待补：国行现价未核实',
      ingredients: '去骨鸡肉、鸡肉粉、糙米、高粱、干酵母、三文鱼粉、豌豆、燕麦、甜菜粕、鸡油、亚麻籽、三文鱼油、天然香料、盐、海带、菊苣根、牛磺酸、氯化胆碱、菠菜、西兰花、维生素E、胡萝卜、欧芹、苹果、蓝莓、羽衣甘蓝、混合生育酚、烟酸、锌蛋白盐、硫酸锌、硫酸亚铁、铁蛋白盐、维生素A、维生素C、硫胺素、泛酸钙、硫酸铜、铜蛋白盐、亚硒酸钠、吡哆醇、硫酸锰、核黄素、锰蛋白盐、生物素、维生素D3、丝兰提取物、维生素B12、碘酸钙、叶酸、益生菌、迷迭香提取物、绿茶提取物、薄荷', score: 94, grade: 'A', reliability: 'ok', coverage: 94  },
    { name: 'NOW FRESH 无谷成犬粮 火鸡三文鱼鸭肉', species: '犬', price: 44.3, priceSource: 'tmall/jd-2026-10: 2.72kg装¥240.93折算',
      ingredients: '去骨火鸡肉、马铃薯、豌豆、全干蛋、马铃薯粉、豌豆纤维、亚麻籽、苹果、天然香料、芥花籽油（混合生育酚保存）、去骨三文鱼、去骨鸭肉、碳酸钙、磷酸二氢钙、椰子油（混合生育酚保存）、苜蓿、番茄、胡萝卜、南瓜、红薯、香蕉、蓝莓、蔓越莓、黑莓、石榴、木瓜、扁豆、西兰花、白软干酪、盐、菊苣根、氯化胆碱、维生素、矿物质、牛磺酸、益生菌、DL-蛋氨酸、L-赖氨酸、氯化钾、丝兰提取物、左旋肉碱、迷迭香提取物', score: 90, grade: 'A', reliability: 'ok', coverage: 82  },
    { name: 'GO! 九种肉 全犬粮', species: '犬', price: null, priceSource: '待补：国行现价未核实',
      ingredients: '鸡肉粉、火鸡肉粉、三文鱼粉、去骨鸡肉、去骨火鸡肉、去骨鳟鱼、马铃薯、豌豆、木薯、扁豆、鹰嘴豆、鸡油（混合生育酚保存）、鸭肉粉、天然鸡肉香料、全干蛋、苹果、鲱鱼粉、三文鱼油、苜蓿、去骨鸭肉、去骨三文鱼、红薯、亚麻籽、氯化钾、南瓜、胡萝卜、香蕉、蓝莓、蔓越莓、西兰花、黑莓、木瓜、石榴、菊苣根、益生菌、氯化胆碱、维生素、矿物质、牛磺酸、丝兰提取物、迷迭香提取物', score: 92, grade: 'A', reliability: 'ok', coverage: 90  },
    { name: '法米娜 N&D 南瓜鸡肉 小型犬成犬', species: '犬', price: 35.8, priceSource: 'tmall-2026-10-18: 2.5kg装¥179常卖价折算',
      ingredients: '去骨鸡肉(24%)、脱水鸡肉(22%)、豌豆淀粉(20%)、鸡油、脱水南瓜(5%)、全干蛋、鲜鲱鱼、脱水鲱鱼、鱼油、豌豆纤维、胡萝卜干、苜蓿、菊粉、果寡糖、甘露寡糖、石榴粉(0.5%)、苹果干、菠菜粉、车前子(0.3%)、黑加仑粉、甜橙干、蓝莓粉、氯化钠、啤酒酵母、姜黄根(0.2%)、葡萄糖胺、硫酸软骨素。添加剂组成：维生素A、维生素D3、维生素E、维生素C、烟酸、泛酸钙、核黄素、吡哆醇、硫胺素、生物素、叶酸、维生素B12、氯化胆碱、β-胡萝卜素、锌螯合物、锰螯合物、甘氨酸铁、铜螯合物、酵母硒、DL-蛋氨酸、牛磺酸、左旋肉碱、芦荟提取物、绿茶提取物、迷迭香提取物', score: 99, grade: 'A', reliability: 'ok', coverage: 83  },
    { name: '皇家 大型成犬 GR26', species: '犬', price: 17.0, priceSource: 'jd-2026-10-18: 15kg装¥509常卖价折算',
      ingredients: '脱水家禽蛋白、玉米、玉米粉、动物脂肪、小麦、米、玉米麸质、水解动物蛋白、甜菜粕、鱼油、大豆油、矿物质、酵母及其制品、水解甲壳类（葡糖胺来源）、水解软骨（软骨素来源）。添加剂组成：维生素A、维生素D3、铁、碘、铜、锰、锌、硒、防腐剂、抗氧化剂', score: 56, grade: 'C', reliability: 'ok', coverage: 88  },
    { name: '皇家 小型成犬 PR27', species: '犬', price: 23.8, priceSource: 'taobao-2026-10-18: 2kg装¥95常卖价折算',
      ingredients: '脱水家禽蛋白、玉米、玉米粉、动物脂肪、玉米麸质、植物分离蛋白、小麦、水解动物蛋白、米、甜菜粕、矿物质、鱼油、大豆油、酵母及其制品、果寡糖。添加剂组成：维生素A、维生素D3、铁、碘、铜、锰、锌、硒、左旋肉碱、防腐剂、抗氧化剂', score: 47, grade: 'D', reliability: 'ok', coverage: 94  },
    // 犬粮 9 款
    { name: '诚实一口 BN01',       species: '犬', price: 32, priceSource: '历史录入(2026-08): 电商常卖价折算(元/斤)，仅供参考，以当前电商实际售价为准',
      ingredients: '鲜鸭肉21%、鸭肉粉16%、鸡肉粉10%、冻干鸡肉、鳕鱼、三文鱼4.5%、冻牛肉4.5%、冰鲜鸡肉、鸡油、甘薯颗粒、紫薯颗粒、木薯颗粒、三文鱼油1.5%、阳梨干1%、冰鲜鸡心、冰鲜鸡肝、冻鸭肝、蛋黄粉1.5%、冻干鸭肉、冻鸭胸肉1%', score: 93, grade: 'A', reliability: 'ok', coverage: 100  },
    { name: '伯纳天纯 丛林探秘',    species: '犬', price: 40, priceSource: '历史录入(2026-08): 电商常卖价折算(元/斤)，仅供参考，以当前电商实际售价为准',
      ingredients: '鲜鸡肉、鸡肉粉、鲜鸡肝、马铃薯、鸡油、三文鱼油、牛磺酸、果寡糖', score: 96, grade: 'A', reliability: 'ok', coverage: 100  },
    { name: '鲜朗 低温烘焙',        species: '犬', price: 33, priceSource: '历史录入(2026-08): 电商常卖价折算(元/斤)，仅供参考，以当前电商实际售价为准',
      ingredients: '鲜鸡肉、鲜鸭肉、鸡肝、鸡心、马铃薯全粉、鸡油、三文鱼油、牛磺酸、果寡糖', score: 96, grade: 'A', reliability: 'ok', coverage: 100  },
    { name: '麦富迪 BARF 鲜鸡肉',   species: '犬', price: 45, priceSource: '历史录入(2026-08): 电商常卖价折算(元/斤)，仅供参考，以当前电商实际售价为准',
      ingredients: '鲜鸡肉55%、鲜带骨鸡腿肉10%、鲜鸡肝5%、鲜鸡心5%、甘薯粉4%、紫薯块4%、烘干鸡肉、鸡油、南瓜1.5%、马铃薯粉1%、沙棘1%、蔓越莓1%、蓝莓0.8%、裂壶藻油0.5%、亚麻籽0.5%', score: 93, grade: 'A', reliability: 'ok', coverage: 100  },
    { name: '比乐 鸭肉燕麦',        species: '犬', price: 22, priceSource: '历史录入(2026-08): 电商常卖价折算(元/斤)，仅供参考，以当前电商实际售价为准',
      ingredients: '鲜鸭肉、鸭肉粉、燕麦、糙米、鸡油、鱼油、牛磺酸、果寡糖', score: 91, grade: 'A', reliability: 'ok', coverage: 100  },
    { name: '疯狂小狗 冻干拼粮',    species: '犬', price: 12, priceSource: '历史录入(2026-08): 电商常卖价折算(元/斤)，仅供参考，以当前电商实际售价为准',
      ingredients: '鸡肉、玉米、黄金燕麦、三文鱼油、果蔬', score: 53, grade: 'C', reliability: 'ok', coverage: 100  },
    { name: '用户自测粮（配方A）',  species: '犬', price: 25, priceSource: '历史录入(2026-08): 电商常卖价折算(元/斤)，仅供参考，以当前电商实际售价为准',
      ingredients: '鲜鸡肉30%、鸡肉粉20%、玉米、小麦、鸡油、牛磺酸', score: 78, grade: 'B', reliability: 'ok', coverage: 100  },
    { name: '麦富迪 基础营养',      species: '犬', price: 18, priceSource: '历史录入(2026-08): 电商常卖价折算(元/斤)，仅供参考，以当前电商实际售价为准',
      ingredients: '鸡肉粉、玉米、小麦、大米、动物脂肪、鸡油', score: 58, grade: 'C', reliability: 'ok', coverage: 100  },
    { name: '皇家 小型成犬', species: '犬', price: null, priceSource: '待核实：原记录¥70 疑为包装价误作斤价',
      ingredients: '鸡肉粉、玉米、小麦、大米、动物脂肪、鸡油、复合调味料、蔗糖', score: 43, grade: 'D', reliability: 'ok', coverage: 100  },
    // 猫粮 5 款（语料库实测）
    { name: '网易严选 全价猫粮 4.0', species: '猫', price: 19, priceSource: '历史录入(2026-08): 电商常卖价折算(元/斤)，仅供参考，以当前电商实际售价为准',
      ingredients: '鲜鹅肉18%、鲜鸡肉16%、鲜鸭肉15%、鲜乌鸡7%、无骨鸡肉粉7%、无骨鸭肉粉7%、红薯干、鲜鸡心5%、鲜鸡肝5%、冻鹌鹑3%、木薯淀粉、鸡油2.1%、奶酪0.6%、鸡蛋0.6%、鱼油0.5%、苜蓿草颗粒、甘草、胡萝卜、新鲜苹果、新鲜西兰花、蔓越莓干、车前子、葡萄糖胺盐酸盐\n添加剂组成：牛磺酸、DL-蛋氨酸、果寡糖、氯化胆碱、维生素A、维生素E、酵母硒、枯草芽孢杆菌', score: 95, grade: 'A', reliability: 'ok', coverage: 100  },
    { name: '领先 Toptrees 低温烘焙猫粮', species: '猫', price: 40, priceSource: '历史录入(2026-08): 电商常卖价折算(元/斤)，仅供参考，以当前电商实际售价为准',
      ingredients: '三文鱼35%、鲜鸡肉30%、鲜鸡肝7%、鲜鸡心6%、喷雾干燥鸡血浆蛋白粉6%、木薯淀粉、蛋黄粉4%、纤维素、鸡肝粉1%、酿酒酵母提取物、鸡油、鱼油0.2%、菊苣根粉、丝兰粉、螺旋藻粉0.1%、蔓越莓粉、南瓜粉\n添加剂组成：牛磺酸、益生菌、益生元、乳铁蛋白', score: 97, grade: 'A', reliability: 'ok', coverage: 100  },
    { name: '伯纳天纯 成年猫粮',     species: '猫', price: 26, priceSource: '历史录入(2026-08): 电商常卖价折算(元/斤)，仅供参考，以当前电商实际售价为准',
      ingredients: '三文鱼、马铃薯、蔓越莓、车前子、深海鱼油、鸡油、卵磷脂、果寡糖、L-肉碱、青豆、全干蛋粉、南瓜、苹果、胡萝卜、牛磺酸、氯化胆碱、酵母提取物', score: 94, grade: 'A', reliability: 'ok', coverage: 100  },
    { name: '力狼 鸭肉鲜肉猫粮',     species: '猫', price: 7.5, priceSource: '历史录入(2026-08): 电商常卖价折算(元/斤)，仅供参考，以当前电商实际售价为准',
      ingredients: '鲜鸭肉36%、玉米、糙米、全小麦粉、鸭肉粉、鸡肉粉、金枪鱼4%、鲜鸡肉4%、甜菜粕3%、牛肉骨粉、牛肉粉、牛油、冻干鸡肝、虾、鸡油、复合调味料、谷朊粉、奶酪、蛋粉、鸭血浆蛋白粉0.5%\n添加剂组成：牛磺酸、维生素A、维生素C、维生素E、氯化胆碱、山梨酸钾', score: 63, grade: 'C', reliability: 'ok', coverage: 100  },
    { name: '皇家 室内成猫 I27',     species: '猫', price: 28, priceSource: '历史录入(2026-08): 电商常卖价折算(元/斤)，仅供参考，以当前电商实际售价为准',
      ingredients: '小麦、米、植物分离蛋白、脱水家禽蛋白、玉米、动物脂肪、水解动物蛋白、小麦面粉、蔬菜纤维、矿物质、甜菜浆、大豆油、酵母及酵母提取物、鱼油、果寡糖、洋车前子壳及籽0.5%\n添加剂组成：维生素A、维生素D3、铁、碘、铜、锰、锌、硒、沸石粉', score: 19, grade: 'F', reliability: 'ok', coverage: 100  },
    // 四大平台热销 TOP10 补录（2026-08-26，用户提供文件）
    { name: '蓝氏 真鲜乳鸽冻干犬粮', species: '犬', price: 29, priceSource: '历史录入(2026-08): 电商常卖价折算(元/斤)，仅供参考，以当前电商实际售价为准',
      ingredients: '鲜乳鸽肉（首位）、鸡肉粉、冻干乳鸽、冻干鸡肉', score: 86, grade: 'A', reliability: 'ok', coverage: 100  },
    { name: '麦富迪 BARF霸弗天然猫粮', species: '猫', price: 25, priceSource: '历史录入(2026-08): 电商常卖价折算(元/斤)，仅供参考，以当前电商实际售价为准',
      ingredients: '鲜鸡肉（首位）、鲜牛肉、冻干生骨肉颗粒、鸡肝、鸡心、紫薯、沙棘、蓝莓、蔓越莓、裂壶藻油(DHA)、白术、山药、黄芪、茯苓、马齿苋、乌梅', score: 90, grade: 'A', reliability: 'ok', coverage: 100  },
    { name: '京东京造 宠爱系列猫粮', species: '猫', price: 20, priceSource: '历史录入(2026-08): 电商常卖价折算(元/斤)，仅供参考，以当前电商实际售价为准',
      ingredients: '鸡肉、鱼肉、冻干双拼、深海鱼油、果蔬、蛋黄粉\n添加剂组成：牛磺酸、维生素A、维生素D3、维生素E、矿物质', score: 71, grade: 'B', reliability: 'ok', coverage: 100  },
    { name: '美滋元 全价猫粮',       species: '猫', price: 8, priceSource: '历史录入(2026-08): 电商常卖价折算(元/斤)，仅供参考，以当前电商实际售价为准',
      ingredients: '鸡肉、三文鱼、深海鱼油、益生元、复合膳食纤维\n添加剂组成：牛磺酸、维生素A、维生素D3、维生素E、益生菌', score: 73, grade: 'B', reliability: 'ok', coverage: 100  },
    // 四大平台热销 TOP10 补录·第2批（2026-08-26）
    { name: '麦富迪 BARF霸弗 丛林食谱犬粮', species: '犬', price: 25, priceSource: '历史录入(2026-08): 电商常卖价折算(元/斤)，仅供参考，以当前电商实际售价为准',
      ingredients: '鲜乳鸽肉（首位）、鸡肉粉、冻干乳鸽、冻干鸡肉、鲜鸡肉、鲜牛肉、鸡肝、鸡心、紫薯、沙棘、蓝莓、蔓越莓、裂壶藻油(DHA)、白术、山药、黄芪、茯苓、马齿苋、乌梅', score: 90, grade: 'A', reliability: 'ok', coverage: 100  },
    { name: '网易严选 冻干三拼犬粮', species: '犬', price: 12, priceSource: '历史录入(2026-08): 电商常卖价折算(元/斤)，仅供参考，以当前电商实际售价为准',
      ingredients: '鲜鸭肉、鸭肉粉、鸡肉粉、冻干鸡肉、冻干鸭肉、冻干牛肉、鳕鱼、三文鱼、鸡油、鱼油、甘薯、紫薯、蛋黄粉、鸡心、鸡肝', score: 93, grade: 'A', reliability: 'ok', coverage: 100  },
    { name: '力狼 鲜鸭肉梨犬粮', species: '犬', price: 7.5, priceSource: '历史录入(2026-08): 电商常卖价折算(元/斤)，仅供参考，以当前电商实际售价为准',
      ingredients: '鲜鸭肉36%、鸭肉粉、鸡肉粉、金枪鱼、鲜鸡肉、甜菜粕、牛肉骨粉、牛肉粉、牛油、冻干鸡肝、虾、鸡油、复合调味料、谷朊粉、奶酪、蛋粉、鸭血浆蛋白粉、冻干鸭肉、梨粉、亚麻籽油', score: 78, grade: 'B', reliability: 'ok', coverage: 100  },
    { name: '诚实一口 N33PLUS 犬粮', species: '犬', price: 26, priceSource: '历史录入(2026-08): 电商常卖价折算(元/斤)，仅供参考，以当前电商实际售价为准',
      ingredients: '鲜鸭肉21%、鸭肉粉16%、鸡肉粉10%、冻干鸡肉、鳕鱼、三文鱼4.5%、冻牛肉4.5%、冰鲜鸡肉、鸡油、甘薯颗粒、紫薯颗粒、木薯颗粒、三文鱼油1.5%、阳梨干1%、冰鲜鸡心、冰鲜鸡肝、冻鸭肝、蛋黄粉1.5%、冻干鸭肉、冻鸭胸肉1%', score: 93, grade: 'A', reliability: 'ok', coverage: 100  },
    { name: '疯狂小狗 鸡肉燕麦犬粮', species: '犬', price: 10, priceSource: '历史录入(2026-08): 电商常卖价折算(元/斤)，仅供参考，以当前电商实际售价为准',
      ingredients: '鸡肉、玉米、燕麦、小麦、糙米、鸡油、三文鱼油、果蔬、牛磺酸', score: 52, grade: 'C', reliability: 'ok', coverage: 100  },
    // 进口品牌补录（价格来自电商/研报，2026-08-26）
    { name: '渴望 Orijen 六种鱼猫粮', species: '猫', price: 55, priceSource: '历史录入(2026-08): 电商常卖价折算(元/斤)，仅供参考，以当前电商实际售价为准',
      ingredients: '新鲜完整沙丁鱼(18%)、新鲜完整鳕鱼(7%)、新鲜完整鲭鱼(7%)、新鲜完整比目鱼(5%)、新鲜完整岩鱼(5%)、新鲜完整鲽鱼(5%)、脱水完整沙丁鱼(6%)、脱水完整鲱鱼(6%)、脱水完整鳕鱼(5%)、完整红扁豆、完整绿豌豆、完整绿扁豆、完整鹰嘴豆、完整黄豌豆、扁豆纤维、完整花豆、完整白豆、鲱鱼油(1%)、冻干鸡肝、冻干火鸡肝、新鲜完整南瓜、新鲜完整冬南瓜、新鲜完整栉瓜、新鲜完整防风草、新鲜胡萝卜、新鲜完整苹果、新鲜完整梨子、新鲜甘蓝菜、新鲜菠菜、新鲜甜菜、新鲜萝卜菜、棕海带、完整蔓越莓、完整蓝莓、完整萨斯卡顿莓、菊苣根、姜黄、水飞蓟、牛蒡根、薰衣草、蜀葵根、玫瑰果\n成分分析：粗蛋白40%、脂肪20%、灰质8%、粗纤维3%、水分10%、钙1.4%、磷1.1%、镁0.1%、牛磺酸0.2%', score: 95, grade: 'A', reliability: 'ok', coverage: 100  },
    { name: '巅峰 Ziwi 牛肉风干猫粮', species: '猫', price: 176, priceSource: '历史录入(2026-08): 电商常卖价折算(元/斤)，仅供参考，以当前电商实际售价为准',
      ingredients: '牛肉、牛肉心、牛肾、牛草胃、牛肝、牛肺、新西兰青口、牛骨、卵磷脂、菊苣菊粉、干海带、矿物质（磷酸二钾、硫酸镁、锌氨基酸复合物、铜氨基酸复合物、铁氨基酸复合物、锰氨基酸复合物、亚硒酸钠）、盐、防腐剂（柠檬酸、混合生育酚）、维生素（氯化胆碱、硫胺素、盐酸吡哆醇、叶酸、维生素D3补充剂）、DL-蛋氨酸、牛磺酸\n营养分析：粗蛋白38%、脂肪30%、纤维2%、水分14%、灰质12%', score: 76, grade: 'B', reliability: 'ok', coverage: 100  },
    { name: '百利 Instinct 无谷鲜鸡猫粮', species: '猫', price: 45, priceSource: '历史录入(2026-08): 电商常卖价折算(元/斤)，仅供参考，以当前电商实际售价为准',
      ingredients: '纯鲜鸡肉、鸡肉粉、火鸡粉、鲱鱼肉粉、豌豆、鸡肉脂肪、木薯、天然香料、番茄干、白鱼肉粉、盐、维生素群（维生素E、维生素C、烟酸、维生素B1、泛酸钙、维生素A、维生素B2、维生素K、维生素B6、维生素B12、叶酸、维生素D3）、蒙脱土、鲜胡萝卜、鲜苹果、鲜蔓越莓、氯化钾、矿物群（蛋白锌、蛋白铁、蛋白铜、蛋白锰、亚硒酸钠）、冻干鸡肉、蛋氨酸、牛磺酸、冻干鸡肝、南瓜子、冻干鸡心、干芽孢乳酸菌发酵物、迷迭香萃取物', score: 94, grade: 'A', reliability: 'ok', coverage: 98  },
    { name: '荒野盛宴 无谷鸭肉猫粮', species: '猫', price: 44, priceSource: '历史录入(2026-08): 电商常卖价折算(元/斤)，仅供参考，以当前电商实际售价为准',
      ingredients: '鸭肉、鸡肉粉、豌豆、红薯、鸡脂肪、豌豆蛋白、马铃薯蛋白、烤鹿肉、烟熏三文鱼、天然调味、海洋鱼粉、DL-蛋氨酸、氯化钾、牛磺酸、氯化胆碱、干菊苣根、番茄、蓝莓、树莓、丝兰提取物、干植物乳杆菌发酵产物、干枯草芽孢杆菌发酵产物、干嗜酸乳杆菌发酵产物、干粪肠球菌发酵产物、干动物双歧杆菌发酵产物、锌蛋白盐、维生素E补充、烟酸、锰蛋白盐、铜蛋白盐、硫酸锌、硫酸锰、硫酸铜、硝酸硫胺、维生素A补充、生物素、碘化钾、泛酸钙、核黄素、盐酸吡哆醇、维生素B12补充、亚硒酸钠、维生素D3补充、叶酸', score: 70, grade: 'B', reliability: 'ok', coverage: 100  },
    { name: '高爷家 益生菌猫粮', species: '猫', price: 33, priceSource: '历史录入(2026-08): 电商常卖价折算(元/斤)，仅供参考，以当前电商实际售价为准',
      ingredients: '鲜鸡肉30%、冻牛肉11%、三文鱼11%、鲜鸭肉9%、鸡肉粉6%、鸡油4%、牛油4%、鲜鸡肝3%、鸭肉粉3%、鱼粉3%、木薯淀粉3%、马铃薯淀粉3%、鱼油2%、鸡肝粉1%、胡萝卜粉1%、红薯干1%、啤酒酵母粉1%、苜蓿草颗粒1%、蛋黄粉1%、菊苣根粉、小球藻粉、丝兰粉、蓝莓粉\n添加剂组成：牛磺酸、氯化钾、果寡糖、甘露寡糖、氯化胆碱、维生素A乙酸酯、维生素(B1、B2、B6、B12、D3)、dl-a-生育酚乙酸酯、L-抗坏血酸-2-磷酸酯、D-生物素、烟酰胺、D-泛酸钙、叶酸、硫酸亚铁、硫酸铜、甘氨酸铜络合物、硫酸锰、硫酸锌、碘酸钾、亚硒酸钠、蛋氨酸铁络合物、氨基酸锰络合物、氨基酸锌络合物、迷迭香提取物、茶多酚、维生素E、枯草芽孢杆菌、蛋白酶、脂肪酶', score: 100, grade: 'A', reliability: 'ok', coverage: 100  },
    // 进口/国产第2批（价格来自电商/研报，2026-08-26）
    { name: '纽翠斯 North Paw 无谷猫粮', species: '猫', price: 40, priceSource: '历史录入(2026-08): 电商常卖价折算(元/斤)，仅供参考，以当前电商实际售价为准',
      ingredients: '鸡肉茸、鱼肉茸、甘薯、红扁豆、鹰嘴豆、绿豌豆、蓝莓、脱水啤酒酵母、翠玉瓜、胡萝卜、鸡蛋粉、亚麻籽、鸡脂肪、鸡肝、石灰石、DL-蛋氨酸、卵磷脂、海带茸、菊苣根、丙酸钙、牛磺酸、盐、氯化胆碱、柠檬酸、天然丝兰素、硫酸锌、硫酸亚铁、色氨酸、维生素E补充剂、肉碱、维生素B3、硫酸铜、L-盐酸赖氨酸、亚硒酸钠、维生素B1、硫酸锰、羽衣甘蓝、盐酸葡萄糖、硫酸软骨素、碘酸钙、泛酸钙、维生素A补充剂、维生素B12补充剂、维生素K补充剂、核黄素、维生素B6、维生素H、碳酸钴、叶酸、维生素D3补充剂、蔓越莓、南瓜、菠菜、生姜、薄荷、洋甘菊、姜黄、芹菜籽、脱水迷迭香\n营养分析：粗蛋白40%、脂肪11%、纤维6%、水分10%、牛磺酸0.25%', score: 97, grade: 'A', reliability: 'ok', coverage: 100  },
    { name: '纽顿 Nutram S5 猫粮', species: '猫', price: 38, priceSource: '历史录入(2026-08): 电商常卖价折算(元/斤)，仅供参考，以当前电商实际售价为准',
      ingredients: '鸡肉粉、去骨鸡肉、鲑鱼粉、豌豆、燕麦片、糙米、珍珠麦、鸡脂肪、扁豆、苜蓿、天然鸡肉香料调味、豌豆壳、鲑鱼油、苹果、胡萝卜、亚麻子、海带、氯化胆碱、南瓜、氯化钾、DL蛋氨酸、石榴、蔓越橘、菊苣根(益生元)、牛磺酸、丝兰、菠菜、芹菜种子、薄荷、洋甘菊、姜黄、生姜、干迷迭香\n成分分析：粗蛋白32%、粗脂肪15%、粗纤维4%、水分10%、钙0.9%、磷0.8%', score: 98, grade: 'A', reliability: 'ok', coverage: 100  },
    { name: '卡比 Canidae 无谷猫粮', species: '猫', price: 25, priceSource: '历史录入(2026-08): 电商常卖价折算(元/斤)，仅供参考，以当前电商实际售价为准',
      ingredients: '鸡肉、鸡肉茸、火鸡肉茸、马铃薯、豌豆、鸡脂肪、羊肉茸、天然调味、鲱鱼肉茸、矿物质(蛋白锌、蛋白锰、蛋白铜、硫酸锌、硫酸锰、硫酸铜、碘化钾、氧化锰、亚硒酸钠)、维他命(维他命E、维他命B3、硝酸硫胺、维他命A、生物素、泛酸钙、维他命B2、维他命B6、维他命B12、维他命D3、叶酸)、氯化胆碱、蛋胺酸、牛磺酸、干肠球菌发酵物、干嗜酸乳酸菌发酵物、干酪蛋白乳酸杆菌发酵物、干乳酸杆菌发酵物、干木寡糖发酵萃取物、混合生育酚(天然维他命E)\n成分分析：蛋白质35%、脂肪18%、纤维3%、水分9%、牛磺酸0.15%', score: 70, grade: 'B', reliability: 'ok', coverage: 98  },
    { name: '素力高 Solid Gold 化毛猫粮', species: '猫', price: 58, priceSource: '历史录入(2026-08): 电商常卖价折算(元/斤)，仅供参考，以当前电商实际售价为准',
      ingredients: '鸡肉、鸡肉粉、扁豆、豌豆、火鸡、豌豆蛋白、豌豆纤维、鸡油（保存混合维生素E）、海洋鱼粉、苹果、天然香料、亚麻籽、干鸡蛋、氯化钾、氯化胆碱、DL-蛋氨酸、牛磺酸、三文鱼油、硫酸钙、胡萝卜、南瓜、荷兰芹、蔓越莓、蓝莓、生菜、芹菜、甜菜、西洋菜、菠菜、干菊苣根、青花菜、薄荷、杏仁油、芝麻油、丝兰萃取物、干海带、百里香', score: 65, grade: 'B', reliability: 'ok', coverage: 100  },
    { name: '希尔思 Hill\'s 成猫粮', species: '猫', price: 53, priceSource: '历史录入(2026-08): 电商常卖价折算(元/斤)，仅供参考，以当前电商实际售价为准',
      ingredients: '鸡肉、全谷粒小麦、玉米筋质粉、鸡肉脂肪、鸡肉粉、脱水甜菜浆、糙米、鸡肝香料、硫酸钙、乳酸、氯化钾、鱼油、黄豆油、碘盐、氯化胆碱、牛磺酸、矿物质（硫酸亚铁、氧化锌、硫酸铜、氧化锰、碘酸钙、亚硒酸钠）、燕麦纤维、天然香料、β-胡萝卜素、苹果、青花菜、胡萝卜、蔓越莓、绿豌豆', score: 28, grade: 'F', reliability: 'ok', coverage: 100  },
    { name: '冠能 Pro Plan 鲜鸡猫粮', species: '猫', price: 30, priceSource: '历史录入(2026-08): 电商常卖价折算(元/斤)，仅供参考，以当前电商实际售价为准',
      ingredients: '鸡肉、米、玉米麸质粉、家禽副产物粉（鸡、火鸡）、小麦粉、鸡蛋粉、牛脂（含维生素E）、大豆浓缩蛋白、口感增强香料（含猪、鸡、火鸡）、鱼肉蓉、菊苣纤维、氯化钾、磷酸、碳酸钙、氯化钠、焦糖色素、氯化胆碱、维生素（E、烟碱酸、A、本多酸钙、B1、B2、B12、B6、叶酸、D3、生物素、K）、牛磺酸、矿物质（硫酸锌、硫酸亚铁、硫酸锰、硫酸铜、碘酸钙、亚硒酸钠）、L-离氨酸单盐酸盐、芽孢乳酸杆菌发酵物', score: 39, grade: 'D', reliability: 'ok', coverage: 100  },
    { name: '高爷家 烘焙猫粮', species: '猫', price: 28, priceSource: '历史录入(2026-08): 电商常卖价折算(元/斤)，仅供参考，以当前电商实际售价为准',
      ingredients: '鲜鸡肉79%、酶解鲜鸡肉9%、红薯粉6%、鸡油3%、蛋黄粉1%、鱼油、胡萝卜粒、螺旋藻粉、南瓜、蓝莓粉、蔓越莓干、葡萄糖胺盐酸盐\n添加剂组成：硫酸软骨素、天然类固醇萨洒皂角昔(源自丝兰)、L-赖氨酸、DL-蛋氨酸、益生元0.15%(低聚半乳糖、果寡糖、甘露寡糖)、氯化胆碱、氯化钠、氯化钾、茶多酚、维生素A乙酸酯、维生素D3、dl-a-生育酚乙酸、硝酸硫胺(维生素B1)、维生素B2、烟酸、D-泛酸钙、维生素B6、叶酸、D-生物素、维生素B12、L-抗坏血酸-2-磷酸、牛磺酸、硫酸亚铁、硫酸铜、硫酸锰、硫酸锌、碘酸钙、亚硒酸钠、柠檬酸、迷迭香提取物、后生元0.1%(灭活枯草芽孢杆菌、灭活副干酪乳杆菌)', score: 98, grade: 'A', reliability: 'ok', coverage: 100  },
    { name: '爱肯拿 Acana 草原家禽犬粮', species: '犬', price: 65, priceSource: '历史录入(2026-08): 电商常卖价折算(元/斤)，仅供参考，以当前电商实际售价为准',
      ingredients: '新鲜鸡肉(11%)、冷冻火鸡肉(9%)、鸡肉粉(9%)、红兵豆、菜豆(斑豆)、绿兵豆、新鲜鸡肝(7.5%)、鸡油(7%)、鲇鱼粉(6.5%)、鹰嘴豆、绿豌豆、黄豌豆、豌豆纤维、鸡蛋(3%)、鱼油(3%)、新鲜鸡胗(1%)、冷冻火鸡肝(1%)、冷冻火鸡胗(1%)、新鲜鸡心(0.5%)、冷冻火鸡心(0.5%)、海带干、南瓜、羽衣甘蓝、苹果、梨、冻干牛肉(天然香料)、冻干山羊肉(天然香料)、冻干羔羊肉(天然香料)', score: 90, grade: 'A', reliability: 'ok', coverage: 100  },
    // 平价粮补录（价格来自电商，2026-08-26）
    { name: '好主人 金装无谷猫粮', species: '猫', price: 16, priceSource: '历史录入(2026-08): 电商常卖价折算(元/斤)，仅供参考，以当前电商实际售价为准',
      ingredients: '脱水鸡肉76%、金枪鱼6%、马铃薯、鸡油5%、脱水鸡肝3%、甘薯、木薯、深海鱼油1%、纤维素、丝兰粉', score: 90, grade: 'A', reliability: 'ok', coverage: 100  },
    { name: '顽皮 小金盾鲜肉猫粮', species: '猫', price: 26, priceSource: '历史录入(2026-08): 电商常卖价折算(元/斤)，仅供参考，以当前电商实际售价为准',
      ingredients: '鲜鸡肉60%、鲜鸭肉22%、鲜鸡肝3%、鸡油、豌豆、甘薯干、鱼油1%、甜菜1%、木薯淀粉、牛油、蛋黄粉、纤维素0.5%、菊苣根粉0.1%、酿酒酵母细胞壁0.1%、丝兰粉0.1%', score: 93, grade: 'A', reliability: 'ok', coverage: 100  },
    { name: '派得 全价成犬粮', species: '犬', price: 5, priceSource: '历史录入(2026-08): 电商常卖价折算(元/斤)，仅供参考，以当前电商实际售价为准',
      ingredients: '鸭肉粉23%、玉米、大米、小麦、牛肉粉6%、鸡油、牛油、甜菜粕、牛肉骨粉4%、蛋粉3%、山茶油、鸡肉粉、复合调味料、全脂羊乳粉、螺旋藻0.1%、丝兰粉0.08%', score: 55, grade: 'C', reliability: 'ok', coverage: 100  },
    // 国产第3批（研报/测评配料+价格，2026-08-26 大批量补充）
    { name: '卫仕 全价无谷猫粮', species: '猫', price: 24, priceSource: '历史录入(2026-08): 电商常卖价折算(元/斤)，仅供参考，以当前电商实际售价为准',
      ingredients: '鲜鸡肉15.3%、冻鸡肉14.4%、鸡肉粉13.5%、鸭肉粉13.5%、红薯粉', score: 86, grade: 'A', reliability: 'ok', coverage: 100  },
    { name: '卫仕 90高鲜肉猫粮', species: '猫', price: 47, priceSource: '历史录入(2026-08): 电商常卖价折算(元/斤)，仅供参考，以当前电商实际售价为准',
      ingredients: '新鲜鸡肉90.2%、新鲜鸡心0.5%、新鲜鸡肝0.5%、马铃薯淀粉、红薯淀粉、沙丁鱼、亚麻籽油、菊糖、蔓越莓粉、卵磷脂', score: 90, grade: 'A', reliability: 'ok', coverage: 100  },
    { name: '皇家 全价成猫粮', species: '猫', price: 41, priceSource: '历史录入(2026-08): 电商常卖价折算(元/斤)，仅供参考，以当前电商实际售价为准',
      ingredients: '小麦、大米、鸭肉粉、鸡肉粉、小麦粉、动物脂肪、水解动物蛋白、甜菜浆、大豆油、鱼油', score: 26, grade: 'F', reliability: 'ok', coverage: 100  },
    { name: '美士 Nutro 鸡肉天然猫粮', species: '猫', price: 70, priceSource: '历史录入(2026-08): 电商常卖价折算(元/斤)，仅供参考，以当前电商实际售价为准',
      ingredients: '新鲜鸡肉30%、鸡肉粉14%、碎米、豌豆粉浆蛋白粉、糙米、鸡脂肪、鱼油、亚麻籽油', score: 75, grade: 'B', reliability: 'ok', coverage: 100  },
    { name: '爱肯拿 牧场盛宴猫粮', species: '猫', price: 77, priceSource: '历史录入(2026-08): 电商常卖价折算(元/斤)，仅供参考，以当前电商实际售价为准',
      ingredients: '鸡肉12%、火鸡8%、鸡肝8%、鸡肉粉8%、鲢鱼8%、鱼油、鸡油、豌豆、扁豆、鹰嘴豆、苹果、胡萝卜、南瓜、蔓越莓', score: 70, grade: 'B', reliability: 'ok', coverage: 100  },
    { name: '冠能 益肾猫粮', species: '猫', price: 40, priceSource: '历史录入(2026-08): 电商常卖价折算(元/斤)，仅供参考，以当前电商实际售价为准',
      ingredients: '鸡肉19%、玉米蛋白粉、小麦、大米、鸡油、鱼油、大豆油、氯化钾、氯化胆碱、牛磺酸、矿物质（硫酸锌、硫酸亚铁、硫酸铜、硫酸锰、碘酸钙、亚硒酸钠）', score: 39, grade: 'D', reliability: 'ok', coverage: 100  },
    { name: '豆柴 鲜肉烘焙猫粮', species: '猫', price: 43, priceSource: '历史录入(2026-08): 电商常卖价折算(元/斤)，仅供参考，以当前电商实际售价为准',
      ingredients: '鲜鸡肉、鲜鸭肉、鸡心、鸡肝、马铃薯粉、豌豆、鸡油、鱼油、胡萝卜粉、蓝莓粉、蔓越莓粉、乳铁蛋白、丝兰提取物', score: 93, grade: 'A', reliability: 'ok', coverage: 100  },
    { name: '豆柴 鲜活力PRO美毛猫粮', species: '猫', price: 35, priceSource: '历史录入(2026-08): 电商常卖价折算(元/斤)，仅供参考，以当前电商实际售价为准',
      ingredients: '鲜鸡肉、冻牛肉、鲜鸡肝、三文鱼、鳕鱼、蛋黄粉、磷虾粉、鱼油、马铃薯颗粒、红薯颗粒、车前子、苜蓿草颗粒、菊苣根粉、蔓越莓、冻干鸡肉粉4%', score: 93, grade: 'A', reliability: 'ok', coverage: 93  },
    { name: '顽皮 金盾鲜肉猫粮', species: '猫', price: 48, priceSource: '历史录入(2026-08): 电商常卖价折算(元/斤)，仅供参考，以当前电商实际售价为准',
      ingredients: '鲜鸡肉60%、鲜鸭肉22%、鲜鸡肝3%、鸡油、豌豆、甘薯干、鱼油1%、甜菜1%、木薯淀粉、牛油、蛋黄粉、纤维素0.5%、菊苣根粉0.1%、酿酒酵母细胞壁0.1%、丝兰粉0.1%', score: 93, grade: 'A', reliability: 'ok', coverage: 100  },
    // 犬粮第2批（横评/测评数据源，2026-08-28 大批量补充）
    { name: '乐顿 全龄犬粮', species: '犬', price: 14, priceSource: '历史录入(2026-08): 电商常卖价折算(元/斤)，仅供参考，以当前电商实际售价为准',
      ingredients: '鲜鸡肉28.6%、鲜鸭肉20.4%、梨粉、车前子、鸡油、鱼油、葡萄糖胺、软骨素、冻干鸡肉沫2%', score: 92, grade: 'A', reliability: 'ok', coverage: 100  },
    { name: '宠率 无谷犬粮', species: '犬', price: 20, priceSource: '历史录入(2026-08): 电商常卖价折算(元/斤)，仅供参考，以当前电商实际售价为准',
      ingredients: '鲜鸡肉28%、鲜鸭肉13%、鳀鱼12%、红薯、豌豆、鸡油、鱼油、野菊花、车前子、葡萄糖胺、软骨素、丝兰提取物', score: 92, grade: 'A', reliability: 'ok', coverage: 100  },
    { name: '馋不腻 鸭肉梨犬粮', species: '犬', price: 26, priceSource: '历史录入(2026-08): 电商常卖价折算(元/斤)，仅供参考，以当前电商实际售价为准',
      ingredients: '鲜鸭肉28%、梨干、红薯、鸡油、鱼油、益生元', score: 92, grade: 'A', reliability: 'ok', coverage: 100  },
    { name: '馋不腻 烘焙犬粮', species: '犬', price: 32, priceSource: '历史录入(2026-08): 电商常卖价折算(元/斤)，仅供参考，以当前电商实际售价为准',
      ingredients: '鲜鸡肉46%、兔肉15%、红薯、鸡油、鱼油、卵磷脂、益生菌', score: 92, grade: 'A', reliability: 'ok', coverage: 100  },
    { name: '希喂 烘焙犬粮', species: '犬', price: 24, priceSource: '历史录入(2026-08): 电商常卖价折算(元/斤)，仅供参考，以当前电商实际售价为准',
      ingredients: '鲜鸡肉62%、红薯、鸡油、鱼油、益生元', score: 92, grade: 'A', reliability: 'ok', coverage: 100  },
    { name: '比乐 原味鲜无谷犬粮', species: '犬', price: 20, priceSource: '历史录入(2026-08): 电商常卖价折算(元/斤)，仅供参考，以当前电商实际售价为准',
      ingredients: '三文鱼、羊肉、枸杞、海藻粉、红薯、豌豆、鸡油', score: 89, grade: 'A', reliability: 'ok', coverage: 100  },
    { name: '爱肯拿 鸭肉梨犬粮', species: '犬', price: 42, priceSource: '历史录入(2026-08): 电商常卖价折算(元/斤)，仅供参考，以当前电商实际售价为准',
      ingredients: '鸭肉、梨、浆果、豌豆、鹰嘴豆、鱼油', score: 66, grade: 'B', reliability: 'ok', coverage: 100  },
    { name: '渴望 六种鱼犬粮', species: '犬', price: 48, priceSource: '历史录入(2026-08): 电商常卖价折算(元/斤)，仅供参考，以当前电商实际售价为准',
      ingredients: '新鲜完整沙丁鱼、新鲜完整鳕鱼、新鲜完整鲭鱼、脱水完整沙丁鱼、脱水完整鲱鱼、完整红扁豆、完整绿豌豆、完整鹰嘴豆、鲱鱼油', score: 91, grade: 'A', reliability: 'ok', coverage: 100  },
    // 平价犬粮第3批（几块~十几块档，横评/测评数据源，2026-08-28）
    { name: '雷米高 澳宝成犬粮', species: '犬', price: 7, priceSource: '历史录入(2026-08): 电商常卖价折算(元/斤)，仅供参考，以当前电商实际售价为准',
      ingredients: '鸡肉粉18%、大米15%、鸡肉骨粉、面粉、膨化大豆、啤酒酵母粉、鸡油、蛋粉、脱脂牛乳粉3%、牛油、胡萝卜、甘蓝、海带、绿茶、乳酸钙、果寡糖、牛磺酸、葡萄糖胺', score: 81, grade: 'A', reliability: 'ok', coverage: 100  },
    { name: '利美 全价犬粮', species: '犬', price: 10, priceSource: '历史录入(2026-08): 电商常卖价折算(元/斤)，仅供参考，以当前电商实际售价为准',
      ingredients: '鲜鸡肉、鸡肉粉、大米、小麦、马铃薯淀粉、南瓜、胡萝卜、海藻、丝兰、菊苣根', score: 83, grade: 'A', reliability: 'ok', coverage: 100  },
    { name: '鼎鑫 犬粮', species: '犬', price: 10, priceSource: '历史录入(2026-08): 电商常卖价折算(元/斤)，仅供参考，以当前电商实际售价为准',
      ingredients: '鸡肉、鱼肉、大米、玉米、胡萝卜、苹果', score: 58, grade: 'C', reliability: 'ok', coverage: 100  },
    { name: '好主人 鸭肉梨冻干犬粮', species: '犬', price: 11, priceSource: '历史录入(2026-08): 电商常卖价折算(元/斤)，仅供参考，以当前电商实际售价为准',
      ingredients: '脱水鸭肉、鸭肉粉、大米、玉米、小麦粉、鸡油、鱼油、牛油、梨3%、甜菜粕、西芹、胡萝卜、苹果、蔓越莓、甘露寡糖、丝兰提取物', score: 86, grade: 'A', reliability: 'ok', coverage: 100  },
    { name: '麦富迪 营养森林成犬粮', species: '犬', price: 12, priceSource: '历史录入(2026-08): 电商常卖价折算(元/斤)，仅供参考，以当前电商实际售价为准',
      ingredients: '鸡肉粉、玉米、小麦、大米、鸡油、牛油果提取物', score: 68, grade: 'B', reliability: 'ok', coverage: 100  },
    { name: '疯狂小狗 冻干夹心粮', species: '犬', price: 15, priceSource: '历史录入(2026-08): 电商常卖价折算(元/斤)，仅供参考，以当前电商实际售价为准',
      ingredients: '鲜鸡肉30%、鸡肉粉20%、大米、鸡油、鱼油、沙棘、姜黄、苹果、胡萝卜、益生菌、益生元', score: 93, grade: 'A', reliability: 'ok', coverage: 100  },
    { name: '馋不腻 中大型犬粮', species: '犬', price: 15, priceSource: '历史录入(2026-08): 电商常卖价折算(元/斤)，仅供参考，以当前电商实际售价为准',
      ingredients: '鲜鸡肉、鲜鸭肉、红薯、鸡油、鱼油、葡萄糖胺、软骨素', score: 92, grade: 'A', reliability: 'ok', coverage: 100  },
    { name: '好主人 金装犬粮', species: '犬', price: 16, priceSource: '历史录入(2026-08): 电商常卖价折算(元/斤)，仅供参考，以当前电商实际售价为准',
      ingredients: '脱水鸡肉、马铃薯、木薯、甘薯、蛋粉、鸡油、鱼油、纤维素、西芹、胡萝卜、雪花梨、菠菜、丝兰粉', score: 86, grade: 'A', reliability: 'ok', coverage: 100  },
    // ── 品牌官网采集（2026-10-04，国内 + 进口，共 269 款；price 待补）──
    { name: '优瑞派 全价成年期犬粮（无谷）', species: '犬', price: null,
      ingredients: '牛肉粉、鸡肉粉、马铃薯粉、豌豆粉、木薯粉、鸭肉粉、牛肉骨粉、鸡油、牛油、南瓜粉、菠菜粉、胡萝卜粉、宠物饲料复合调味料、蛋黄粉（3%）。添加剂组成：维生素A、维生素E、维生素D3、硫酸锌、酵母硒、氯化胆碱、氨基酸铁络合物、氨基酸锌络合物、氯化钠、硫酸锰、硫酸铜、山梨酸钾、抗氧化剂。', url: 'http://www.xtpaide.com/youruipai2020/youruipai-product-freegrain-da.html', score: 63, grade: 'C', reliability: 'ok', coverage: 100  },
    { name: '优瑞派 全价幼年期、妊娠期、哺乳期犬粮（无谷）', species: '犬', price: null,
      ingredients: '牛肉粉、鸡肉粉、马铃薯粉、豌豆粉、木薯粉、鸭肉粉、牛肉骨粉、鸡油、牛油、南瓜粉、菠菜粉、胡萝卜粉、宠物饲料复合调味料、蛋黄粉（3%）、全脂乳粉。添加剂组成：维生素A、维生素E、维生素D3、硫酸锌、酵母硒、氯化胆碱、氨基酸铁络合物、氨基酸锌络合物、氯化钠、硫酸锰、硫酸铜、山梨酸钾、抗氧化剂等。', url: 'http://www.xtpaide.com/youruipai2020/youruipai-product-freegrain-dy.html', score: 63, grade: 'C', reliability: 'ok', coverage: 100  },
    { name: '优瑞派 全价猫粮（无谷）', species: '猫', price: null,
      ingredients: '鱼粉、鸡肉粉、马铃薯粉、豌豆粉、木薯粉、鸭肉粉、牛肉骨粉、鸡油、牛油、南瓜粉、菠菜粉、胡萝卜粉、宠物饲料复合调味料、蛋黄粉（3%）、全脂羊乳粉。添加剂组成：维生素A、维生素E、维生素D3、硫酸锌、酵母硒、氯化胆碱、氨基酸铁络合物、氨基酸锌络合物、抗氧化剂、山梨酸钾、氯化钠、硫酸锰、硫酸铜、牛磺酸（0.1%）。', url: 'http://www.xtpaide.com/youruipai2020/youruipai-product-freegrain-c.html', score: 65, grade: 'B', reliability: 'ok', coverage: 100  },
    { name: '优瑞派 小型犬 全价成年期犬粮（经典）', species: '犬', price: null,
      ingredients: '鸡肉粉（20%）、玉米、大米、小麦、牛肉粉（8%）、鸡油、牛油、甜菜粕、牛肉骨粉（4%）、宠物饲料复合调味料、山茶油（2%）、鸭肉粉、蛋粉、螺旋藻（0.1%）、丝兰粉。添加剂组成：维生素A、维生素D3、维生素E、酵母硒、硫酸锌、氯化胆碱、氨基酸锌络合物、氨基酸铁络合物、山梨酸钾、抗氧化剂、硫酸锰、硫酸铜、氯化钠。', url: 'http://www.xtpaide.com/youruipai2020/youruipai-product-classic-dsa.html', score: 58, grade: 'C', reliability: 'ok', coverage: 100  },
    { name: '优瑞派 中型犬 全价成年期犬粮（经典）', species: '犬', price: null,
      ingredients: '鸡肉粉（20%）、玉米、大米、小麦、牛肉粉（8%）、鸡油、牛油、甜菜粕、牛肉骨粉（4%）、宠物饲料复合调味料、山茶油（2%）、鸭肉粉、蛋粉、螺旋藻（0.1%）、丝兰粉（0.08%）。添加剂组成：维生素A、维生素D3、维生素E、酵母硒、硫酸锌、氯化胆碱、氨基酸锌络合物、氨基酸铁络合物、山梨酸钾、抗氧化剂、硫酸锰、硫酸铜、氯化钠。', url: 'http://www.xtpaide.com/youruipai2020/youruipai-product-classic-dma.html', score: 58, grade: 'C', reliability: 'ok', coverage: 100  },
    { name: '优瑞派 大型犬 全价成年期犬粮（经典）', species: '犬', price: null,
      ingredients: '鸭肉粉（20%）、玉米、大米、小麦、牛肉粉（8%）、鸡油、牛油、甜菜粕、牛肉骨粉（4%）、宠物饲料复合调味料、山茶油（2%）、鸡肉粉、螺旋藻（0.1%）、丝兰粉。添加剂组成：维生素A、维生素D3、维生素E、酵母硒、硫酸锌、氯化胆碱、氨基酸锌络合物、氨基酸铁络合物、山梨酸钾、抗氧化剂、硫酸锰、硫酸铜、氯化钠。', url: 'http://www.xtpaide.com/youruipai2020/youruipai-product-classic-dba20.html', score: 58, grade: 'C', reliability: 'ok', coverage: 100  },
    { name: '优瑞派 小型犬 全价幼年期、妊娠期、哺乳期犬粮（经典）', species: '犬', price: null,
      ingredients: '鸡肉粉（20%）、玉米、大米、小麦、牛肉粉（8%）、鸡油、牛油、甜菜粕、牛肉骨粉（4%）、鸭肉粉、宠物饲料复合调味料、山茶油（2%）、蔓越莓粉（0.5%）、蛋粉、丝兰粉（0.08%）。添加剂组成：维生素A、维生素D3、维生素E、酵母硒、硫酸锌、氯化胆碱、氨基酸锌络合物、氨基酸铁络合物、山梨酸钾、抗氧化剂、硫酸锰、硫酸铜、氯化钠。', url: 'http://www.xtpaide.com/youruipai2020/youruipai-product-classic-dsy.html', score: 58, grade: 'C', reliability: 'ok', coverage: 100  },
    { name: '优瑞派 中型犬 全价幼年期、妊娠期、哺乳期犬粮（经典）', species: '犬', price: null,
      ingredients: '鸭肉粉（20%）、玉米、大米、小麦、牛肉粉（8%）、鸡油、牛油、甜菜粕、牛肉骨粉（4%）、鸡肉粉、宠物饲料复合调味料、山茶油（2%）、蛋粉、螺旋藻、丝兰粉（0.08%）。添加剂组成：维生素A、维生素D3、维生素E、酵母硒、硫酸锌、氯化胆碱、氨基酸锌络合物、氨基酸铁络合物、山梨酸钾、抗氧化剂、硫酸锰、硫酸铜、氯化钠。', url: 'http://www.xtpaide.com/youruipai2020/youruipai-product-classic-dmy.html', score: 58, grade: 'C', reliability: 'ok', coverage: 100  },
    { name: '优瑞派 大型犬 全价幼年期、妊娠期、哺乳期犬粮（经典）', species: '犬', price: null,
      ingredients: '鸡肉粉（20%）、玉米、大米、小麦、牛肉粉（8%）、鸡油、牛油、甜菜粕、牛肉骨粉（4%）、鸭肉粉、宠物饲料复合调味料、山茶油（2%）、蛋粉、螺旋藻（0.1%）、丝兰粉（0.08%）。添加剂组成：维生素A、维生素D3、维生素E、酵母硒、硫酸锌、氯化胆碱、氨基酸锌络合物、氨基酸铁络合物、山梨酸钾、抗氧化剂、硫酸锰、硫酸铜、氯化钠。', url: 'http://www.xtpaide.com/youruipai2020/youruipai-product-classic-dby20.html', score: 58, grade: 'C', reliability: 'ok', coverage: 100  },
    { name: '优瑞派 全价幼年期、妊娠期、哺乳期犬粮 奶糕（经典）', species: '犬', price: null,
      ingredients: '鸡肉粉（20%）、玉米、大米、小麦、牛肉粉、鸡油、牛油、甜菜粕、牛肉骨粉、鸭肉粉、宠物饲料复合调味料、全脂羊乳粉（2%）、蛋粉（2%）、山茶油（2%）、螺旋藻（0.1%）、丝兰粉（0.08%）。添加剂组成：维生素A、维生素D3、维生素E、酵母硒、硫酸锌、氯化胆碱、氨基酸锌络合物、氨基酸铁络合物、山梨酸钾、抗氧化剂、硫酸锰、硫酸铜、氯化钠。', url: 'http://www.xtpaide.com/youruipai2020/youruipai-product-classic-dym.html', score: 58, grade: 'C', reliability: 'ok', coverage: 100  },
    { name: '优瑞派 全价猫粮（经典）', species: '猫', price: null,
      ingredients: '鸭肉粉（20%）、玉米、大米、小麦、牛肉粉（8%）、牛油、鸡油、甜菜粕（4%）、牛肉骨粉、宠物饲料复合调味料、山茶油（2%）、鸡肉粉、奶酪、蛋粉（0.5%）、螺旋藻（0.1%）、丝兰粉。添加剂组成：牛磺酸、维生素A、维生素D3、维生素E、酵母硒、氯化胆碱、氨基酸锌络合物、氨基酸铁络合物、山梨酸钾、抗氧化剂、硫酸锌、硫酸锰、硫酸铜、氯化钠。', url: 'http://www.xtpaide.com/youruipai2020/youruipai-product-classic-cf.html', score: 56, grade: 'C', reliability: 'ok', coverage: 100  },
    { name: '力狼 力狼无谷 全价鲜肉猫粮', species: '猫', price: null,
      ingredients: '三文鱼（22%）、鲜鸡肉（10%）、金枪鱼（10%）、马铃薯粉、木薯粉、甘薯粉、蛋黄（冻干蛋黄颗粒）、冻干鸡肝、脱水鸡肉、脱水鸭肉、紫薯颗粒、牛肉骨粉、冻干鸡肉、甜菜粕、鳕鱼（2%）、鲜乳鸽（2%）、鲣鱼（2%）、喷雾干燥鸭血浆蛋白粉、冻鸡骨、鸡油、牛油、鸡水解粉、水解鱼蛋白粉、苜蓿草颗粒、螺旋藻粉、奶酪、全脂羊乳粉、蔓越莓粉、车前子。添加剂组成：天然类固醇萨洒皂角苷（源自丝兰）、维生素A、维生素C、维生素E、维生素D3、酵母硒、硫酸锌、氯化胆碱、氨基酸铁络合物、氨基酸锌络合物、抗氧化剂、山梨酸钾、硫酸锰、硫酸铜、氯化钠、果寡糖、牛磺酸。', url: 'https://www.pethx.com/lilang2020/lilang-product-freegrain-qjxrm10.html', score: 95, grade: 'A', reliability: 'ok', coverage: 100  },
    { name: '力狼 力狼无谷 全价鲜肉犬粮', species: '犬', price: null,
      ingredients: '鲜鸡肉（20%）、鲜鸭肉（10%）、鲜牛肉（10%）、马铃薯粉、木薯粉、甘薯粉、蛋黄（冻干蛋黄颗粒）、冻干鸡肝、脱水鸡肉、脱水鸭肉、紫薯颗粒、牛肉骨粉、冻干鸡肉、甜菜粕、鲜鹅肉（2%）、鲜乳鸽（2%）、鲜兔肉（2%）、蛋黄粉（1%）、冻牛骨、冻鸡骨、鸡油、牛油、鸡水解粉、鸭水解粉、螺旋藻粉、奶酪、全脂羊乳粉、胡萝卜粉、蔓越莓粉、南瓜、蓝莓。添加剂组成：天然类固醇萨洒皂角苷（源自丝兰）、维生素A、维生素C、维生素E、维生素D3、酵母硒、硫酸锌、氯化胆碱、氨基酸铁络合物、氨基酸锌络合物、抗氧化剂、山梨酸钾、硫酸锰、硫酸铜、氯化钠、果寡糖。', url: 'https://www.pethx.com/lilang2020/lilang-product-freegrain-qjxrq10.html', score: 86, grade: 'A', reliability: 'ok', coverage: 100  },
    { name: '力狼 全价成年期犬粮（无谷）', species: '犬', price: null,
      ingredients: '鸭肉粉20%、马铃薯粉、豌豆粉、木薯粉、牛肉粉7%、全脂羊乳粉5%、牛肉骨粉4%、鸡油、牛油、甜菜粕、南瓜、菠菜粉、胡萝卜粉、宠物饲料复合调味料、蛋黄粉、丝兰粉0.08%。添加剂组成：维生素A、维生素E、维生素D3、硫酸锌、酵母硒、氯化胆碱、氨基酸锌络合物、氨基酸铁络合物、抗氧化剂、山梨酸钾、氯化钠、硫酸锰、硫酸铜。', url: 'https://www.pethx.com/lilang2020/lilang-product-freegrain-da.html', score: 63, grade: 'C', reliability: 'ok', coverage: 100  },
    { name: '力狼 全价幼年期、妊娠期、哺乳期犬粮（无谷）', species: '犬', price: null,
      ingredients: '鸡肉粉23%、马铃薯粉、木薯粉、豌豆粉、鸭肉粉、牛肉粉、全脂羊乳粉5%、鸡油、牛油、牛肉骨粉、甜菜粕、南瓜、菠菜粉、胡萝卜粉、宠物饲料复合调味料、蛋黄粉1%、丝兰粉0.08%。添加剂组成：维生素A、维生素E、维生素D3、硫酸锌、酵母硒、氯化胆碱、氨基酸锌络合物、氨基酸铁络合物、抗氧化剂、山梨酸钾、氯化钠、硫酸锰、硫酸铜。', url: 'https://www.pethx.com/lilang2020/lilang-product-freegrain-dy.html', score: 63, grade: 'C', reliability: 'ok', coverage: 100  },
    { name: '力狼 全价犬粮（无谷）', species: '犬', price: null,
      ingredients: '鸭肉粉23%、马铃薯粉、木薯粉、豌豆粉、牛肉粉7%、全脂羊乳粉5%、鸡油、牛油、鸡肉粉、牛肉骨粉、甜菜粕、南瓜、菠菜粉、胡萝卜粉、宠物饲料复合调味料、蛋黄粉、丝兰粉0.08%。添加剂组成：维生素A、维生素E、维生素D3、硫酸锌、酵母硒、氯化胆碱、氨基酸锌络合物、氨基酸铁络合物、抗氧化剂、山梨酸钾、氯化钠、硫酸锰、硫酸铜。', url: 'https://www.pethx.com/lilang2020/lilang-product-freegrain-d.html', score: 63, grade: 'C', reliability: 'ok', coverage: 100  },
    { name: '力狼 全价幼年期、妊娠期、哺乳期犬粮 奶糕（无谷）', species: '犬', price: null,
      ingredients: '鸡肉粉23%、马铃薯粉、木薯粉、牛肉粉6%、豌豆粉、全脂羊乳粉5%、鸭肉粉、鸡油、牛油、牛肉骨粉、甜菜粕、南瓜、菠菜粉、胡萝卜粉、宠物饲料复合调味料、蛋黄粉3%、丝兰粉。添加剂组成：维生素A、维生素E、维生素D3、硫酸锌、酵母硒、氯化胆碱、氨基酸锌络合物、氨基酸铁络合物、抗氧化剂、山梨酸钾、氯化钠、硫酸锰、硫酸铜。', url: 'https://www.pethx.com/lilang2020/lilang-product-freegrain-dym.html', score: 63, grade: 'C', reliability: 'ok', coverage: 100  },
    { name: '力狼 金枪鱼牛肉配方（无谷）', species: '犬', price: null,
      ingredients: '鱼粉（金枪鱼）23%、马铃薯粉、木薯粉、豌豆粉、鸭肉粉、鸡肉粉、牛肉粉7%、全脂羊乳粉5%、牛油、鸡油、甜菜粕、牛肉骨粉、南瓜、菠菜粉、胡萝卜粉、宠物饲料复合调味料、蛋黄粉、奶酪、蔓越莓、丝兰粉0.08%。添加剂组成：维生素A、维生素E、维生素D3、硫酸锌、酵母硒、牛磺酸、氯化胆碱、氨基酸铁络合物、氨基酸锌络合物、抗氧化剂、山梨酸钾、硫酸锰、硫酸铜、氯化钠。', url: 'https://www.pethx.com/lilang2020/lilang-product-freegrain-cftuna.html', score: 65, grade: 'B', reliability: 'ok', coverage: 100  },
    { name: '力狼 全价猫粮（三文鱼鲜鸡肉配方）（肉多乐）', species: '猫', price: null,
      ingredients: '三文鱼（35%）、糙米、全小麦粉、鲜鸭肉、鸡肉粉、鸡油、牛油、鳕鱼、鸭肉粉、鲜鸡肉（3%）、冷冻干燥带骨鸡肉（3%）、全脂羊乳粉（3%）、冷冻干燥三文鱼（2%）、蛋黄粉、牛肉骨粉、脱水鸭肉、玉米、甜菜、冻牛骨、谷朊粉、奶酪、脱水鸡肉、脱水牛肉、乳清蛋白粉、宠物饲料复合调味料、啤酒酵母粉、酵母水解物（0.5%）、蔓越莓粉（0.5%）、胡萝卜粉、冷冻干燥鸡肝（0.2%）、冷冻干燥鸡心（0.2%）、鱼油（三文鱼0.1%）、丝兰粉。添加剂组成：牛磺酸、果寡糖（0.15%）、维生素A、维生素B6、维生素C、维生素D3、维生素E、烟酸、酵母硒、硫酸锌、氯化胆碱、山梨酸钾、抗氧化剂、氨基酸铁络合物、氨基酸锌络合物、硫酸锰、硫酸铜、氯化钠。', url: 'https://www.pethx.com/lilang2020/lilang-product-rouduole-swy1.html', score: 86, grade: 'A', reliability: 'ok', coverage: 98  },
    { name: '力狼 全价幼年期、妊娠期、哺乳期猫奶糕粮（鳕鱼鲜牛肉配方）（肉多乐）', species: '猫', price: null,
      ingredients: '鳕鱼（34%）、糙米、全小麦粉、鲜鸭肉、鸡肉粉、喷雾干燥鸭血浆蛋白粉、牛油、冻干蛋黄（5%）、鸡油、三文鱼、鸭肉粉、玉米、鲜牛肉（3%）、全脂羊乳粉（3%）、脱水牛肉、牛肉骨粉、豌豆、鹰嘴豆、冻鸡胸肉、甜菜、谷朊粉、冻鸡骨、木薯、紫薯、燕麦、蛋黄粉、宠物饲料复合调味料、奶酪（1%）、脱水鸡肉、脱水鸭肉、南瓜、蔓越莓粉（0.5%）、鸡水解粉、鸭水解粉、车前子、丝兰粉。添加剂组成：牛磺酸、维生素A、维生素B6、维生素C、维生素D3、维生素E、烟酸、酵母硒、硫酸锌、氯化胆碱、山梨酸钾、抗氧化剂、氨基酸铁络合物、氨基酸锌络合物、硫酸锰、硫酸铜、氯化钠、低聚半木糖（0.2%）、乳铁蛋白（0.1%）。', url: 'https://www.pethx.com/lilang2020/lilang-product-rouduole-ng1.html', score: 74, grade: 'B', reliability: 'ok', coverage: 98  },
    { name: '力狼 全价成年期犬粮（肉多乐）', species: '犬', price: null,
      ingredients: '鲜鸡肉（32%）、玉米、糙米、鸡肉粉、全小麦粉、鸡油、冻干鸡肉（5%）、牛油、鸭肉粉、鲜鸡肉、牛肉骨粉、冻鸡骨、甜菜、纤维素、全脂羊乳粉（2%）、脱水鸭肉、脱水鸡肉、宠物饲料复合调味料、蛋粉、丝兰粉。添加剂组成：维生素A、维生素C、维生素E、维生素D3、酵母硒、硫酸锌、氯化胆碱、硫酸锰、硫酸铜、氯化钠、山梨酸钾、抗氧化剂、氨基酸铁络合物、氨基酸锌络合物。', url: 'https://www.pethx.com/lilang2020/lilang-product-rouduole-dad.html', score: 66, grade: 'B', reliability: 'ok', coverage: 100  },
    { name: '力狼 全价猫粮（肉多乐）', species: '猫', price: null,
      ingredients: '鱼粉（28%）、大米、玉米、小麦、鸭肉粉、牛肉粉、牛肉骨粉、谷朊粉、牛油、鸡油、冻干鸡肉（5%）、甜菜粕、宠物饲料复合调味料、全脂羊乳粉（3%）、蛋粉、车前子（0.1%）、奶酪、丝兰（0.08%）。添加剂组成：维生素A、维生素C、维生素E、维生素D3、酵母硒、硫酸锌、氯化胆碱、硫酸锰、硫酸铜、氯化钠、山梨酸钾、抗氧化剂、氨基酸铁络合物、氨基酸锌络合物、牛磺酸。', url: 'https://www.pethx.com/lilang2020/lilang-product-rouduole-cf.html', score: 56, grade: 'C', reliability: 'ok', coverage: 100  },
    { name: '博威 全价成年期犬粮（经典）', species: '犬', price: null,
      ingredients: '鸭肉粉（23%）、玉米、大米、小麦、牛肉粉（8%）、鸡油、牛油、鸡肉粉、牛肉骨粉、甜菜粕、宠物饲料复合调味料、蛋黄粉（3%）、奶酪、丝兰粉（0.08%）。添加剂组成：维生素A、维生素E、酵母硒、硫酸锌、氯化胆碱、氨基酸铁络合物、氨基酸锌络合物、维生素D3、山梨酸钾、抗氧化剂、硫酸锰、硫酸铜、氯化钠。', url: 'http://www.xtpaide.com/bowei2020/bowei-product-classic-da.html', score: 58, grade: 'C', reliability: 'ok', coverage: 100  },
    { name: '博威 全价幼年期、妊娠期、哺乳期犬粮（经典）', species: '犬', price: null,
      ingredients: '鸡肉粉（23%）、玉米、大米、小麦、牛肉粉、鸡油、牛油、蛋黄粉（5%）、鸭肉粉、牛肉骨粉、甜菜粕、宠物饲料复合调味料、全脂羊乳粉（3%）、奶酪、丝兰粉（0.08%）。添加剂组成：维生素A、维生素E、酵母硒、硫酸锌、氯化胆碱、氨基酸铁络合物、氨基酸锌络合物、维生素D3、山梨酸钾、抗氧化剂、硫酸锰、硫酸铜、氯化钠。', url: 'http://www.xtpaide.com/bowei2020/bowei-product-classic-dy.html', score: 58, grade: 'C', reliability: 'ok', coverage: 100  },
    { name: '博威 全价幼年期、妊娠期、哺乳期犬粮（奶糕）（经典）', species: '犬', price: null,
      ingredients: '鸡肉粉（23%）、玉米、大米、小麦、牛肉粉、鸡油、牛油、蛋黄粉（5%）、全脂羊乳粉（5%）、鸭肉粉、牛肉骨粉、甜菜粕、宠物饲料复合调味料、奶酪、丝兰粉（0.08%）。添加剂组成：维生素A、维生素D3、维生素E、酵母硒、硫酸锌、氯化胆碱、氨基酸铁络合物、氨基酸锌络合物、山梨酸钾、抗氧化剂、硫酸锰、硫酸铜、氯化钠。', url: 'http://www.xtpaide.com/bowei2020/bowei-product-classic-dym.html', score: 58, grade: 'C', reliability: 'ok', coverage: 100  },
    { name: '博威 全价猫粮（经典）', species: '猫', price: null,
      ingredients: '鸡肉粉（23%）、玉米、大米、小麦、鱼粉（三文鱼）6%、牛油、鸡油、牛肉粉、鸭肉粉、牛肉骨粉、甜菜粕（4%）、宠物饲料复合调味料、蛋黄粉、全脂羊乳粉、奶酪、丝兰粉（0.08%）。添加剂组成：牛磺酸、维生素A、维生素D3、维生素E、酵母硒、硫酸锌、氯化胆碱、氨基酸铁络合物、氨基酸锌络合物、山梨酸钾、抗氧化剂、硫酸锰、硫酸铜、氯化钠。', url: 'http://www.xtpaide.com/bowei2020/bowei-product-classic-c.html', score: 56, grade: 'C', reliability: 'ok', coverage: 100  },
    { name: '博威 全价幼年期、妊娠期、哺乳期猫粮（经典）', species: '猫', price: null,
      ingredients: '鱼粉（金枪鱼）23%、玉米、大米、小麦、鸡肉粉、牛油、鸡油、蛋黄粉（5%）、牛肉粉、鸭肉粉、牛肉骨粉、甜菜粕、宠物饲料复合调味料、全脂羊乳粉（3%）、奶酪、蔓越莓粉（0.08%）。添加剂组成：牛磺酸、维生素A、维生素D3、维生素E、酵母硒、硫酸锌、氯化胆碱、氨基酸锌络合物、氨基酸铁络合物、山梨酸钾、抗氧化剂、硫酸锰、硫酸铜、氯化钠。', url: 'http://www.xtpaide.com/bowei2020/bowei-product-classic-cy.html', score: 56, grade: 'C', reliability: 'ok', coverage: 100  },
    { name: '国宠 靓毛防脱毛犬粮2kg', species: '犬', price: null,
      ingredients: '进口鸡肉粉、膨化玉米、大米、进口蒸汽鱼粉、进口牛肉粉、牛肉骨粉、小麦、马铃薯粉、甜菜粕、鸡油、深海鱼油（2%）、血球蛋白粉、新鲜鸡肉（6%）、磷酸氢钙、宠物饲料复合调味料。添加剂组成：赖氨酸、蛋氨酸（0.2%）、氯化胆碱、维生素A、维生素D3、维生素E、维生素B1、维生素B2、维生素B12、生物素、叶酸、烟酸、泛酸钙、硫酸铜、硫酸锌、硫酸亚铁、硫酸锰、甘露寡糖、丝兰粉、枯草芽孢杆菌、山梨酸钾、抗氧化剂。 3、', url: 'https://guochongfood.com/gongnengchanpin/92.html', score: 62, grade: 'C', reliability: 'ok', coverage: 100  },
    { name: '国宠 全价猫粮1.5kg', species: '猫', price: null,
      ingredients: '进口鸡肉粉、进口鱼粉、牛肉粉、膨化玉米、大米、小麦、马铃薯粉、甜菜粕、鸡油、深海鱼油、新鲜鸡肉（6%）、磷酸氢钙、丝兰粉、宠物食品复合调味料。添加剂组成：赖氨酸、蛋氨酸、氯化胆碱、维生素A、维生素D3、维生素E、维生素B1、维生素B12、生物素、叶酸、烟酸、泛酸钙、硫酸铜、硫酸锌、硫酸亚铁、硫酸锰、甘露寡糖、枯草芽孢杆菌、山梨酸钾、抗氧化剂、牛磺酸（0.1%）。 3、', url: 'https://guochongfood.com/quanjiamaoliangq/55.html', score: 73, grade: 'B', reliability: 'ok', coverage: 97  },
    { name: '国宠 助消化养肠胃犬粮2kg', species: '犬', price: null,
      ingredients: '进口鸡肉粉、膨化玉米、大米、进口蒸汽鱼粉、进口牛肉粉、牛肉骨粉、小麦、马铃薯粉、甜菜粕（2%）、鸡油、牛油、血球蛋白粉（3%）、新鲜鸡肉（6%）、磷酸氢钙、低聚果糖（0.5%）、宠物饲料复合调味料。添加剂组成：赖氨酸、蛋氨酸、氯化胆碱、维生素A、维生素D3、维生素E、维生素B1、维生素B2、维生素B12、生物素、叶酸、烟酸、泛酸钙、硫酸铜、硫酸锌、硫酸亚铁、硫酸锰、甘露寡糖、丝兰粉、枯草芽孢杆菌（0.15%）、山梨酸钾、抗氧化剂。 3、', url: 'https://guochongfood.com/gongnengchanpin/93.html', score: 60, grade: 'C', reliability: 'ok', coverage: 100  },
    { name: '国宠 眼睛呵护去泪痕犬粮2kg', species: '犬', price: null,
      ingredients: '进口鸡肉粉、膨化玉米、大米、进口蒸汽鱼粉、进口牛肉粉、牛肉骨粉、小麦、马铃薯粉、甜菜粕、鸡油、牛油、血球蛋白粉、新鲜鸡肉（6%）、磷酸氢钙、宠物饲料复合调味料。添加剂组成：赖氨酸、蛋氨酸、氯化胆碱、维生素A（ ）、维生素D3、维生素E、维生素B1、维生素B2（ ）维生素B12、生物素、叶酸、烟酸、泛酸钙、硫酸铜、硫酸锌、硫酸亚铁、硫酸锰、甘露寡糖、丝兰粉、枯草芽孢杆菌、酵母硒（400ppm）山梨酸钾、抗氧化剂。 3、', url: 'https://guochongfood.com/gongnengchanpin/94.html', score: 60, grade: 'C', reliability: 'ok', coverage: 97  },
    { name: '国宠 中小型成犬粮1.5kg', species: '犬', price: null,
      ingredients: '进口鸡肉粉、膨化玉米、大米、进口秘鲁鱼粉、进口牛肉粉、牛肉骨粉、小麦、马铃薯粉、甜菜粕、鸡油、牛油、新鲜鸡肉（6%）、磷酸氢钙、宠物饲料复合调味料。添加剂组成：赖氨酸、蛋氨酸、氯化胆碱、维生素A、维生素D3、维生素E、维生素B1、维生素B12、生物素、叶酸、烟酸、泛酸钙、硫酸铜、硫酸锌、硫酸亚铁、硫酸锰、甘露寡糖、丝兰提取物、枯草芽孢杆菌、山梨酸钾、抗氧化剂。 3、', url: 'https://guochongfood.com/tongyongquanlianga/36.html', score: 60, grade: 'C', reliability: 'ok', coverage: 100  },
    { name: '国宠 中小型幼犬粮2.5kg', species: '犬', price: null,
      ingredients: '进口鸡肉粉、膨化玉米、大米、进口秘鲁鱼粉、进口牛肉粉、牛肉骨粉、小麦、马铃薯粉、甜菜粕、鸡油、牛油、血球蛋白粉、新鲜鸡肉（6%）、磷酸氢钙、宠物饲料复合调味料。添加剂组成：赖氨酸、蛋氨酸、氯化胆碱、维生素A、维生素D3、维生素E、维生素B1、维生素B12、生物素、叶酸、烟酸、泛酸钙、硫酸铜、硫酸锌、硫酸亚铁、硫酸锰、甘露寡糖、丝兰提取物、枯草芽孢杆菌、山梨酸钾、抗氧化剂。 3、', url: 'https://guochongfood.com/tongyongquanliang/35.html', score: 60, grade: 'C', reliability: 'ok', coverage: 100  },
    { name: '国宠 中小型成犬粮7.5kg', species: '犬', price: null,
      ingredients: '进口鸡肉粉、膨化玉米、大米、进口秘鲁鱼粉、进口牛肉粉、牛肉骨粉、小麦、马铃薯粉、甜菜粕、鸡油、牛油、新鲜鸡肉（6%）、磷酸氢钙、宠物饲料复合调味料。添加剂组成：赖氨酸、蛋氨酸、氯化胆碱、维生素A、维生素D3、维生素E、维生素B1、维生素B12、生物素、叶酸、烟酸、泛酸钙、硫酸铜、硫酸锌、硫酸亚铁、硫酸锰、甘露寡糖、丝兰提取物、枯草芽孢杆菌、山梨酸钾、抗氧化剂。 3、', url: 'https://guochongfood.com/tongyongquanlianga/37.html', score: 60, grade: 'C', reliability: 'ok', coverage: 100  },
    { name: '国宠 奶糕粮1kg', species: '犬', price: null,
      ingredients: '进口鸡肉粉、膨化玉米、大米、进口蒸汽鱼粉、进口牛肉粉、牛肉骨粉、小麦、马铃薯粉、甜菜粕、鸡油、牛油、血球蛋白粉、血浆蛋白粉、全脂奶粉、新鲜鸡肉（6%）、磷酸氢钙、宠物饲料复合调味料。添加剂组成：赖氨酸、蛋氨酸、氯化胆碱、维生素A、维生素D3、维生素E、维生素B1、维生素B12、生物素、叶酸、烟酸、泛酸钙、硫酸铜、硫酸锌、硫酸亚铁、硫酸锰、甘露寡糖、丝兰提取物、枯草芽孢杆菌、山梨酸钾、抗氧化剂。 3、', url: 'https://guochongfood.com/tongyongquanliangs/86.html', score: 60, grade: 'C', reliability: 'ok', coverage: 97  },
    { name: '国宠 全犬种幼犬粮10kg', species: '犬', price: null,
      ingredients: '进口鸡肉粉、膨化玉米、大米、进口蒸汽鱼粉、进口牛肉粉、牛肉骨粉、小麦、马铃薯粉、甜菜粕、鸡油、牛油、血球蛋白粉、新鲜鸡肉（6%）、磷酸氢钙、宠物饲料复合调味料。添加剂组成：赖氨酸、蛋氨酸、氯化胆碱、维生素A、维生素D3、维生素E、维生素B1、维生素B2、维生素B12、生物素、叶酸、烟酸、泛酸钙、硫酸铜、硫酸锌、硫酸亚铁、硫酸锰、甘露寡糖、丝兰粉、枯草芽孢杆菌、山梨酸钾、抗氧化剂。 3、', url: 'https://guochongfood.com/tongyongquanlianga/38.html', score: 60, grade: 'C', reliability: 'ok', coverage: 100  },
    { name: '国宠 代乳粮3510 10kg', species: '犬', price: null,
      ingredients: '鲜牛肉、鸡胸肉、脱水三文鱼、鳀鱼粉、鸡肝粉、血浆蛋白粉、蛋黄粉、脱脂奶粉、大米、全麦、玉米、谷朊粉、甜菜粕、大豆蛋白、鱼油、大豆油、鸡油、风干胡萝卜、海藻粉、甜叶菊、磷酸氢钙、EPA、DHA等。添加剂组成：赖氨酸、蛋氨酸、苏氨酸、色氨酸、小肽、半胱胺盐酸盐、氯化胆碱、维生素A、维生素D3、生育酚、硫胺素、核黄素、生物素、氰钴胺、叶酸、烟酸胺、盐酸吡哆醇、D-泛酸钙、抗坏血酸、胃蛋白酶、木聚糖酶、脂肪酶、甘氨酸铜螯合物、螯合铁、硫酸锌、硫酸锰、有机铬、酵母硒、氯化钠、丁酸、软骨素、丝兰粉、牛磺酸、山梨酸钾、抗氧化剂等。 3、', url: 'https://guochongfood.com/tongyongquanlianga/40.html', score: 93, grade: 'A', reliability: 'ok', coverage: 100  },
    { name: '国宠 种公粮3517 10kg', species: '犬', price: null,
      ingredients: '鲜牛肉、鸡胸肉、脱水三文鱼、鳀鱼粉、鸡肝粉、血浆蛋白粉、蛋黄粉、脱脂奶粉、大米、全麦、玉米、谷朊粉、甜菜粕、大豆蛋白、鱼油、大豆油、鸡油、风干胡萝卜、海藻粉、甜叶菊、磷酸氢钙、EPA、DHA等。添加剂组成：赖氨酸、蛋氨酸、苏氨酸、色氨酸、小肽、半胱胺盐酸盐、氯化胆碱、维生素A、维生素D3、生育酚、硫胺素、核黄素、生物素、氰钴胺、叶酸、烟酸胺、盐酸吡哆醇、D-泛酸钙、抗坏血酸、胃蛋白酶、木聚糖酶、脂肪酶、甘氨酸铜螯合物、螯合铁、硫酸锌、硫酸锰、有机铬、酵母硒、氯化钠、丁酸、软骨素、丝兰粉、牛磺酸、山梨酸钾、抗氧化剂等。 3、', url: 'https://guochongfood.com/tongyongquanlianga/45.html', score: 93, grade: 'A', reliability: 'ok', coverage: 100  },
    { name: '国宠 育成粮3511 10kg', species: '犬', price: null,
      ingredients: '鲜牛肉、鸡胸肉、脱水三文鱼、鳀鱼粉、鸡肝粉、血浆蛋白粉、蛋黄粉、脱脂奶粉、大米、全麦、玉米、谷朊粉、甜菜粕、大豆蛋白、鱼油、大豆油、鸡油、风干胡萝卜、海藻粉、甜叶菊、磷酸氢钙、EPA、DHA等。添加剂组成：赖氨酸、蛋氨酸、苏氨酸、色氨酸、小肽、半胱胺盐酸盐、氯化胆碱、维生素A、维生素D3、生育酚、硫胺素、核黄素、生物素、氰钴胺、叶酸、烟酸胺、盐酸吡哆醇、D-泛酸钙、抗坏血酸、胃蛋白酶、木聚糖酶、脂肪酶、甘氨酸铜螯合物、螯合铁、硫酸锌、硫酸锰、有机铬、酵母硒、氯化钠、丁酸、软骨素、丝兰粉、牛磺酸、山梨酸钾、抗氧化剂等。 3、', url: 'https://guochongfood.com/tongyongquanlianga/41.html', score: 93, grade: 'A', reliability: 'ok', coverage: 100  },
    { name: '国宠 全犬种成犬粮20kg', species: '犬', price: null,
      ingredients: '进口鸡肉粉、膨化玉米、大米、进口蒸汽鱼粉、进口牛肉粉、牛肉骨粉、小麦、马铃薯粉、甜菜粕、鸡油、牛油、新鲜鸡肉（6%）、磷酸氢钙、宠物饲料复合调味料。添加剂组成：赖氨酸、蛋氨酸、氯化胆碱、维生素A、维生素D3、维生素E、维生素B1、维生素B2、维生素B12、生物素、叶酸、烟酸、泛酸钙、硫酸铜、硫酸锌、硫酸亚铁、硫酸锰、甘露寡糖、丝兰粉、枯草芽孢杆菌、山梨酸钾、抗氧化剂。 3、', url: 'https://guochongfood.com/tongyongquanliangs/91.html', score: 60, grade: 'C', reliability: 'ok', coverage: 100  },
    { name: '国宠 妊娠粮3513 10kg', species: '犬', price: null,
      ingredients: '鲜牛肉、鸡胸肉、脱水三文鱼、鳀鱼粉、鸡肝粉、血浆蛋白粉、蛋黄粉、脱脂奶粉、大米、全麦、玉米、谷朊粉、甜菜粕、大豆蛋白、鱼油、大豆油、鸡油、风干胡萝卜、海藻粉、甜叶菊、磷酸氢钙、EPA、DHA等。添加剂组成：赖氨酸、蛋氨酸、苏氨酸、色氨酸、小肽、半胱胺盐酸盐、氯化胆碱、维生素A、维生素D3、生育酚、硫胺素、核黄素、生物素、氰钴胺、叶酸、烟酸胺、盐酸吡哆醇、D-泛酸钙、抗坏血酸、胃蛋白酶、木聚糖酶、脂肪酶、甘氨酸铜螯合物、螯合铁、硫酸锌、硫酸锰、有机铬、酵母硒、氯化钠、丁酸、软骨素、丝兰粉、牛磺酸、山梨酸钾、抗氧化剂等。 3、', url: 'https://guochongfood.com/tongyongquanlianga/42.html', score: 93, grade: 'A', reliability: 'ok', coverage: 100  },
    { name: '国宠 日常粮3516 10kg', species: '犬', price: null,
      ingredients: '鲜牛肉、鸡胸肉、脱水三文鱼、鳀鱼粉、鸡肝粉、血浆蛋白粉、蛋黄粉、脱脂奶粉、大米、全麦、玉米、谷朊粉、甜菜粕、大豆蛋白、鱼油、大豆油、鸡油、风干胡萝卜、海藻粉、甜叶菊、磷酸氢钙、EPA、DHA等。添加剂组成：赖氨酸、蛋氨酸、苏氨酸、色氨酸、小肽、半胱胺盐酸盐、氯化胆碱、维生素A、维生素D3、生育酚、硫胺素、核黄素、生物素、氰钴胺、叶酸、烟酸胺、盐酸吡哆醇、D-泛酸钙、抗坏血酸、胃蛋白酶、木聚糖酶、脂肪酶、甘氨酸铜螯合物、螯合铁、硫酸锌、硫酸锰、有机铬、酵母硒、氯化钠、丁酸、软骨素、丝兰粉、牛磺酸、山梨酸钾、抗氧化剂等。 3、', url: 'https://guochongfood.com/tongyongquanlianga/44.html', score: 93, grade: 'A', reliability: 'ok', coverage: 100  },
    { name: '国宠 哺乳粮3515 10kg', species: '犬', price: null,
      ingredients: '鲜牛肉、鸡胸肉、脱水三文鱼、鳀鱼粉、鸡肝粉、血浆蛋白粉、蛋黄粉、脱脂奶粉、大米、全麦、玉米、谷朊粉、甜菜粕、大豆蛋白、鱼油、大豆油、鸡油、风干胡萝卜、海藻粉、甜叶菊、磷酸氢钙、EPA、DHA等。添加剂组成：赖氨酸、蛋氨酸、苏氨酸、色氨酸、小肽、半胱胺盐酸盐、氯化胆碱、维生素A、维生素D3、生育酚、硫胺素、核黄素、生物素、氰钴胺、叶酸、烟酸胺、盐酸吡哆醇、D-泛酸钙、抗坏血酸、胃蛋白酶、木聚糖酶、脂肪酶、甘氨酸铜螯合物、螯合铁、硫酸锌、硫酸锰、有机铬、酵母硒、氯化钠、丁酸、软骨素、丝兰粉、牛磺酸、山梨酸钾、抗氧化剂等。 3、', url: 'https://guochongfood.com/tongyongquanlianga/43.html', score: 93, grade: 'A', reliability: 'ok', coverage: 100  },
    { name: '国宠 代乳粮5510 10kg', species: '犬', price: null,
      ingredients: '鲜牛肉、鸡胸肉、脱水三文鱼、鳀鱼粉、鸡肝粉、血浆蛋白粉、蛋黄粉、脱脂奶粉、大米、全麦、玉米、谷朊粉、甜菜粕、大豆蛋白、鱼油、大豆油、鸡油、风干胡萝卜、海藻粉、甜叶菊、磷酸氢钙、EPA、DHA等。添加剂组成：赖氨酸、蛋氨酸、苏氨酸、色氨酸、小肽、半胱胺盐酸盐、氯化胆碱、维生素A、维生素D3、生育酚、硫胺素、核黄素、生物素、氰钴胺、叶酸、烟酸胺、盐酸吡哆醇、D-泛酸钙、抗坏血酸、胃蛋白酶、木聚糖酶、脂肪酶、甘氨酸铜螯合物、螯合铁、硫酸锌、硫酸锰、有机铬、酵母硒、氯化钠、丁酸、软骨素、丝兰粉、牛磺酸、山梨酸钾、抗氧化剂等。 3、', url: 'https://guochongfood.com/quanshezhuanyong/46.html', score: 93, grade: 'A', reliability: 'ok', coverage: 100  },
    { name: '国宠 哺乳粮5515 20kg', species: '犬', price: null,
      ingredients: '鲜牛肉、鸡胸肉、脱水三文鱼、鳀鱼粉、鸡肝粉、血浆蛋白粉、蛋黄粉、脱脂奶粉、大米、全麦、玉米、谷朊粉、甜菜粕、大豆蛋白、鱼油、大豆油、鸡油、风干胡萝卜、海藻粉、甜叶菊、磷酸氢钙、EPA、DHA等。添加剂组成：赖氨酸、蛋氨酸、苏氨酸、色氨酸、小肽、半胱胺盐酸盐、氯化胆碱、维生素A、维生素D3、生育酚、硫胺素、核黄素、生物素、氰钴胺、叶酸、烟酸胺、盐酸吡哆醇、D-泛酸钙、抗坏血酸、胃蛋白酶、木聚糖酶、脂肪酶、甘氨酸铜螯合物、螯合铁、硫酸锌、硫酸锰、有机铬、酵母硒、氯化钠、丁酸、软骨素、丝兰粉、牛磺酸、山梨酸钾、抗氧化剂等。 3、', url: 'https://guochongfood.com/tongyongquanlianga/49.html', score: 93, grade: 'A', reliability: 'ok', coverage: 100  },
    { name: '国宠 育成粮5511 20kg', species: '犬', price: null,
      ingredients: '鲜牛肉、鸡胸肉、脱水三文鱼、鳀鱼粉、鸡肝粉、血浆蛋白粉、蛋黄粉、脱脂奶粉、大米、全麦、玉米、谷朊粉、甜菜粕、大豆蛋白、鱼油、大豆油、鸡油、风干胡萝卜、海藻粉、甜叶菊、磷酸氢钙、EPA、DHA等。添加剂组成：赖氨酸、蛋氨酸、苏氨酸、色氨酸、小肽、半胱胺盐酸盐、氯化胆碱、维生素A、维生素D3、生育酚、硫胺素、核黄素、生物素、氰钴胺、叶酸、烟酸胺、盐酸吡哆醇、D-泛酸钙、抗坏血酸、胃蛋白酶、木聚糖酶、脂肪酶、甘氨酸铜螯合物、螯合铁、硫酸锌、硫酸锰、有机铬、酵母硒、氯化钠、丁酸、软骨素、丝兰粉、牛磺酸、山梨酸钾、抗氧化剂等。 3、', url: 'https://guochongfood.com/tongyongquanlianga/47.html', score: 93, grade: 'A', reliability: 'ok', coverage: 100  },
    { name: '国宠 种公粮5517 10kg', species: '犬', price: null,
      ingredients: '鲜牛肉、鸡胸肉、脱水三文鱼、鳀鱼粉、鸡肝粉、血浆蛋白粉、蛋黄粉、脱脂奶粉、大米、全麦、玉米、谷朊粉、甜菜粕、大豆蛋白、鱼油、大豆油、鸡油、风干胡萝卜、海藻粉、甜叶菊、磷酸氢钙、EPA、DHA等。添加剂组成：赖氨酸、蛋氨酸、苏氨酸、色氨酸、小肽、半胱胺盐酸盐、氯化胆碱、维生素A、维生素D3、生育酚、硫胺素、核黄素、生物素、氰钴胺、叶酸、烟酸胺、盐酸吡哆醇、D-泛酸钙、抗坏血酸、胃蛋白酶、木聚糖酶、脂肪酶、甘氨酸铜螯合物、螯合铁、硫酸锌、硫酸锰、有机铬、酵母硒、氯化钠、丁酸、软骨素、丝兰粉、牛磺酸、山梨酸钾、抗氧化剂等。 3、', url: 'https://guochongfood.com/tongyongquanlianga/52.html', score: 93, grade: 'A', reliability: 'ok', coverage: 100  },
    { name: '国宠 日常粮5516 20kg', species: '犬', price: null,
      ingredients: '鲜牛肉、鸡胸肉、脱水三文鱼、鳀鱼粉、鸡肝粉、血浆蛋白粉、蛋黄粉、脱脂奶粉、大米、全麦、玉米、谷朊粉、甜菜粕、大豆蛋白、鱼油、大豆油、鸡油、风干胡萝卜、海藻粉、甜叶菊、磷酸氢钙、EPA、DHA等。添加剂组成：赖氨酸、蛋氨酸、苏氨酸、色氨酸、小肽、半胱胺盐酸盐、氯化胆碱、维生素A、维生素D3、生育酚、硫胺素、核黄素、生物素、氰钴胺、叶酸、烟酸胺、盐酸吡哆醇、D-泛酸钙、抗坏血酸、胃蛋白酶、木聚糖酶、脂肪酶、甘氨酸铜螯合物、螯合铁、硫酸锌、硫酸锰、有机铬、酵母硒、氯化钠、丁酸、软骨素、丝兰粉、牛磺酸、山梨酸钾、抗氧化剂等。 3、', url: 'https://guochongfood.com/tongyongquanlianga/51.html', score: 93, grade: 'A', reliability: 'ok', coverage: 100  },
    { name: '国宠 妊娠粮5513 20kg', species: '犬', price: null,
      ingredients: '鲜牛肉、鸡胸肉、脱水三文鱼、鳀鱼粉、鸡肝粉、血浆蛋白粉、蛋黄粉、脱脂奶粉、大米、全麦、玉米、谷朊粉、甜菜粕、大豆蛋白、鱼油、大豆油、鸡油、风干胡萝卜、海藻粉、甜叶菊、磷酸氢钙、EPA、DHA等。添加剂组成：赖氨酸、蛋氨酸、苏氨酸、色氨酸、小肽、半胱胺盐酸盐、氯化胆碱、维生素A、维生素D3、生育酚、硫胺素、核黄素、生物素、氰钴胺、叶酸、烟酸胺、盐酸吡哆醇、D-泛酸钙、抗坏血酸、胃蛋白酶、木聚糖酶、脂肪酶、甘氨酸铜螯合物、螯合铁、硫酸锌、硫酸锰、有机铬、酵母硒、氯化钠、丁酸、软骨素、丝兰粉、牛磺酸、山梨酸钾、抗氧化剂等。 3、', url: 'https://guochongfood.com/tongyongquanlianga/48.html', score: 93, grade: 'A', reliability: 'ok', coverage: 100  },
    { name: '国宠 繁殖母犬通用粮 20kg', species: '犬', price: null,
      ingredients: '鲜牛肉、鸡胸肉、脱水三文鱼、鳀鱼粉、鸡肝粉、血浆蛋白粉、蛋黄粉、脱脂奶粉、大米、全麦、玉米、谷朊粉、甜菜粕、大豆蛋白、鱼油、大豆油、鸡油、风干胡萝卜、海藻粉、甜叶菊、磷酸氢钙、EPA、DHA等。添加剂组成：赖氨酸、蛋氨酸、苏氨酸、色氨酸、小肽、半胱胺盐酸盐、氯化胆碱、维生素A、维生素D3、生育酚、硫胺素、核黄素、生物素、氰钴胺、叶酸、烟酸胺、盐酸吡哆醇、D-泛酸钙、抗坏血酸、胃蛋白酶、木聚糖酶、脂肪酶、甘氨酸铜螯合物、螯合铁、硫酸锌、硫酸锰、有机铬、酵母硒、氯化钠、丁酸、软骨素、丝兰粉、牛磺酸、山梨酸钾、抗氧化剂等。 3、', url: 'https://guochongfood.com/tongyongquanlianga/54.html', score: 93, grade: 'A', reliability: 'ok', coverage: 100  },
    { name: '国宠 通用粮5518 20kg', species: '犬', price: null,
      ingredients: '鲜牛肉、鸡胸肉、脱水三文鱼、鳀鱼粉、鸡肝粉、血浆蛋白粉、蛋黄粉、脱脂奶粉、大米、全麦、玉米、谷朊粉、甜菜粕、大豆蛋白、鱼油、大豆油、鸡油、风干胡萝卜、海藻粉、甜叶菊、磷酸氢钙、EPA、DHA等。添加剂组成：赖氨酸、蛋氨酸、苏氨酸、色氨酸、小肽、半胱胺盐酸盐、氯化胆碱、维生素A、维生素D3、生育酚、硫胺素、核黄素、生物素、氰钴胺、叶酸、烟酸胺、盐酸吡哆醇、D-泛酸钙、抗坏血酸、胃蛋白酶、木聚糖酶、脂肪酶、甘氨酸铜螯合物、螯合铁、硫酸锌、硫酸锰、有机铬、酵母硒、氯化钠、丁酸、软骨素、丝兰粉、牛磺酸、山梨酸钾、抗氧化剂等。 3、', url: 'https://guochongfood.com/tongyongquanlianga/53.html', score: 93, grade: 'A', reliability: 'ok', coverage: 100  },
    { name: '国宠 贵宾/泰迪成犬粮2.5kg', species: '犬', price: null,
      ingredients: '进口鸡肉粉、膨化玉米、大米、进口蒸汽鱼粉、进口牛肉粉、牛肉骨粉、小麦、马铃薯粉、甜菜粕、鸡油、牛油、新鲜鸡肉（6%）、磷酸氢钙、宠物饲料复合调味料。添加剂组成：赖氨酸、蛋氨酸、氯化胆碱、维生素A、维生素D3、维生素E、维生素B1、维生素B2、维生素B12、生物素、叶酸、烟酸、泛酸钙、硫酸铜、硫酸锌、硫酸亚铁、硫酸锰、甘露寡糖、丝兰粉、枯草芽孢杆菌、山梨酸钾、抗氧化剂。 3、', url: 'https://guochongfood.com/tongyongquanlianga/56.html', score: 60, grade: 'C', reliability: 'ok', coverage: 100  },
    { name: '国宠 柴犬成犬粮2.5kg', species: '犬', price: null,
      ingredients: '进口鸡肉粉、膨化玉米、大米、进口蒸汽鱼粉、进口牛肉粉、牛肉骨粉、小麦、马铃薯粉、甜菜粕、鸡油、牛油、新鲜鸡肉（6%）、磷酸氢钙、宠物饲料复合调味料。添加剂组成：赖氨酸、蛋氨酸、氯化胆碱、维生素A、维生素D3、维生素E、维生素B1、维生素B2、维生素B12、生物素、叶酸、烟酸、泛酸钙、硫酸铜、硫酸锌、硫酸亚铁、硫酸锰、甘露寡糖、丝兰粉、枯草芽孢杆菌、山梨酸钾、抗氧化剂。 3、', url: 'https://guochongfood.com/tongyongquanlianga/57.html', score: 60, grade: 'C', reliability: 'ok', coverage: 100  },
    { name: '国宠 比熊成犬粮2.5kg', species: '犬', price: null,
      ingredients: '进口鸡肉粉、膨化玉米、大米、进口蒸汽鱼粉、进口牛肉粉、牛肉骨粉、小麦、马铃薯粉、甜菜粕、鸡油、牛油、新鲜鸡肉（6%）、磷酸氢钙、宠物饲料复合调味料。添加剂组成：赖氨酸、蛋氨酸、氯化胆碱、维生素A、维生素D3、维生素E、维生素B1、维生素B2、维生素B12、生物素、叶酸、烟酸、泛酸钙、硫酸铜、硫酸锌、硫酸亚铁、硫酸锰、甘露寡糖、丝兰粉、枯草芽孢杆菌、山梨酸钾、抗氧化剂。 3、', url: 'https://guochongfood.com/tongyongquanlianga/58.html', score: 60, grade: 'C', reliability: 'ok', coverage: 100  },
    { name: '国宠 博美成犬粮2.5kg', species: '犬', price: null,
      ingredients: '进口鸡肉粉、膨化玉米、大米、进口蒸汽鱼粉、进口牛肉粉、牛肉骨粉、小麦、马铃薯粉、甜菜粕、鸡油、牛油、新鲜鸡肉（6%）、磷酸氢钙、宠物饲料复合调味料。添加剂组成：赖氨酸、蛋氨酸、氯化胆碱、维生素A、维生素D3、维生素E、维生素B1、维生素B2、维生素B12、生物素、叶酸、烟酸、泛酸钙、硫酸铜、硫酸锌、硫酸亚铁、硫酸锰、甘露寡糖、丝兰粉、枯草芽孢杆菌、山梨酸钾、抗氧化剂。 3、', url: 'https://guochongfood.com/tongyongquanlianga/60.html', score: 60, grade: 'C', reliability: 'ok', coverage: 100  },
    { name: '国宠 约克夏成犬粮2.5kg', species: '犬', price: null,
      ingredients: '进口鸡肉粉、膨化玉米、大米、进口蒸汽鱼粉、进口牛肉粉、牛肉骨粉、小麦、马铃薯粉、甜菜粕、鸡油、牛油、新鲜鸡肉（6%）、磷酸氢钙、宠物饲料复合调味料。添加剂组成：赖氨酸、蛋氨酸、氯化胆碱、维生素A、维生素D3、维生素E、维生素B1、维生素B2、维生素B12、生物素、叶酸、烟酸、泛酸钙、硫酸铜、硫酸锌、硫酸亚铁、硫酸锰、甘露寡糖、丝兰粉、枯草芽孢杆菌、山梨酸钾、抗氧化剂。 3、', url: 'https://guochongfood.com/tongyongquanlianga/62.html', score: 60, grade: 'C', reliability: 'ok', coverage: 100  },
    { name: '国宠 柯基成犬粮2.5kg', species: '犬', price: null,
      ingredients: '进口鸡肉粉、膨化玉米、大米、进口蒸汽鱼粉、进口牛肉粉、牛肉骨粉、小麦、马铃薯粉、甜菜粕、鸡油、牛油、新鲜鸡肉（6%）、磷酸氢钙、宠物饲料复合调味料。添加剂组成：赖氨酸、蛋氨酸、氯化胆碱、维生素A、维生素D3、维生素E、维生素B1、维生素B2、维生素B12、生物素、叶酸、烟酸、泛酸钙、硫酸铜、硫酸锌、硫酸亚铁、硫酸锰、甘露寡糖、丝兰粉、枯草芽孢杆菌、山梨酸钾、抗氧化剂。 3、', url: 'https://guochongfood.com/tongyongquanlianga/59.html', score: 60, grade: 'C', reliability: 'ok', coverage: 100  },
    { name: '国宠 法牛成犬粮2.5kg', species: '犬', price: null,
      ingredients: '进口鸡肉粉、膨化玉米、大米、进口蒸汽鱼粉、进口牛肉粉、牛肉骨粉、小麦、马铃薯粉、甜菜粕、鸡油、牛油、新鲜鸡肉（6%）、磷酸氢钙、宠物饲料复合调味料。添加剂组成：赖氨酸、蛋氨酸、氯化胆碱、维生素A、维生素D3、维生素E、维生素B1、维生素B2、维生素B12、生物素、叶酸、烟酸、泛酸钙、硫酸铜、硫酸锌、硫酸亚铁、硫酸锰、甘露寡糖、丝兰粉、枯草芽孢杆菌、山梨酸钾、抗氧化剂。 3、', url: 'https://guochongfood.com/tongyongquanlianga/61.html', score: 60, grade: 'C', reliability: 'ok', coverage: 100  },
    { name: '国宠 雪纳瑞成犬粮2.5kg', species: '犬', price: null,
      ingredients: '进口鸡肉粉、膨化玉米、大米、进口蒸汽鱼粉、进口牛肉粉、牛肉骨粉、小麦、马铃薯粉、甜菜粕、鸡油、牛油、新鲜鸡肉（6%）、磷酸氢钙、宠物饲料复合调味料。添加剂组成：赖氨酸、蛋氨酸、氯化胆碱、维生素A、维生素D3、维生素E、维生素B1、维生素B2、维生素B12、生物素、叶酸、烟酸、泛酸钙、硫酸铜、硫酸锌、硫酸亚铁、硫酸锰、甘露寡糖、丝兰粉、枯草芽孢杆菌、山梨酸钾、抗氧化剂。 3、', url: 'https://guochongfood.com/tongyongquanlianga/63.html', score: 60, grade: 'C', reliability: 'ok', coverage: 100  },
    { name: '国宠 格力成犬粮7.5kg', species: '犬', price: null,
      ingredients: '进口鸡肉粉、膨化玉米、大米、进口蒸汽鱼粉、进口牛肉粉、牛肉骨粉、小麦、马铃薯粉、甜菜粕、鸡油、牛油、新鲜鸡肉（6%）、磷酸氢钙、宠物饲料复合调味料。添加剂组成：赖氨酸、蛋氨酸、氯化胆碱、维生素A、维生素D3、维生素E、维生素B1、维生素B2、维生素B12、生物素、叶酸、烟酸、泛酸钙、硫酸铜、硫酸锌、硫酸亚铁、硫酸锰、甘露寡糖、丝兰粉、枯草芽孢杆菌、山梨酸钾、抗氧化剂。 3、', url: 'https://guochongfood.com/zhuanshuquanliang/64.html', score: 60, grade: 'C', reliability: 'ok', coverage: 100  },
    { name: '国宠 惠比特成犬粮7.5kg', species: '犬', price: null,
      ingredients: '进口鸡肉粉、膨化玉米、大米、进口蒸汽鱼粉、进口牛肉粉、牛肉骨粉、小麦、马铃薯粉、甜菜粕、鸡油、牛油、新鲜鸡肉（6%）、磷酸氢钙、宠物饲料复合调味料。添加剂组成：赖氨酸、蛋氨酸、氯化胆碱、维生素A、维生素D3、维生素E、维生素B1、维生素B2、维生素B12、生物素、叶酸、烟酸、泛酸钙、硫酸铜、硫酸锌、硫酸亚铁、硫酸锰、甘露寡糖、丝兰粉、枯草芽孢杆菌、山梨酸钾、抗氧化剂。 3、', url: 'https://guochongfood.com/tongyongquanlianga/65.html', score: 60, grade: 'C', reliability: 'ok', coverage: 100  },
    { name: '国宠 金毛成犬粮7.5kg', species: '犬', price: null,
      ingredients: '进口鸡肉粉、膨化玉米、大米、进口蒸汽鱼粉、进口牛肉粉、牛肉骨粉、小麦、马铃薯粉、甜菜粕、鸡油、牛油、新鲜鸡肉（6%）、磷酸氢钙、宠物饲料复合调味料。添加剂组成：赖氨酸、蛋氨酸、氯化胆碱、维生素A、维生素D3、维生素E、维生素B1、维生素B2、维生素B12、生物素、叶酸、烟酸、泛酸钙、硫酸铜、硫酸锌、硫酸亚铁、硫酸锰、甘露寡糖、丝兰粉、枯草芽孢杆菌、山梨酸钾、抗氧化剂。 3、', url: 'https://guochongfood.com/tongyongquanlianga/66.html', score: 60, grade: 'C', reliability: 'ok', coverage: 100  },
    { name: '国宠 哈士奇成犬粮7.5kg', species: '犬', price: null,
      ingredients: '进口鸡肉粉、膨化玉米、大米、进口蒸汽鱼粉、进口牛肉粉、牛肉骨粉、小麦、马铃薯粉、甜菜粕、鸡油、牛油、新鲜鸡肉（6%）、磷酸氢钙、宠物饲料复合调味料。添加剂组成：赖氨酸、蛋氨酸、氯化胆碱、维生素A、维生素D3、维生素E、维生素B1、维生素B2、维生素B12、生物素、叶酸、烟酸、泛酸钙、硫酸铜、硫酸锌、硫酸亚铁、硫酸锰、甘露寡糖、丝兰粉、枯草芽孢杆菌、山梨酸钾、抗氧化剂。 3、', url: 'https://guochongfood.com/tongyongquanlianga/68.html', score: 60, grade: 'C', reliability: 'ok', coverage: 100  },
    { name: '国宠 边牧成犬粮7.5kg', species: '犬', price: null,
      ingredients: '进口鸡肉粉、膨化玉米、大米、进口蒸汽鱼粉、进口牛肉粉、牛肉骨粉、小麦、马铃薯粉、甜菜粕、鸡油、牛油、新鲜鸡肉（6%）、磷酸氢钙、宠物饲料复合调味料。添加剂组成：赖氨酸、蛋氨酸、氯化胆碱、维生素A、维生素D3、维生素E、维生素B1、维生素B2、维生素B12、生物素、叶酸、烟酸、泛酸钙、硫酸铜、硫酸锌、硫酸亚铁、硫酸锰、甘露寡糖、丝兰粉、枯草芽孢杆菌、山梨酸钾、抗氧化剂。 3、', url: 'https://guochongfood.com/tongyongquanlianga/69.html', score: 60, grade: 'C', reliability: 'ok', coverage: 100  },
    { name: '国宠 卡斯罗成犬粮7.5kg', species: '犬', price: null,
      ingredients: '进口鸡肉粉、膨化玉米、大米、进口蒸汽鱼粉、进口牛肉粉、牛肉骨粉、小麦、马铃薯粉、甜菜粕、鸡油、牛油、新鲜鸡肉（6%）、磷酸氢钙、宠物饲料复合调味料。添加剂组成：赖氨酸、蛋氨酸、氯化胆碱、维生素A、维生素D3、维生素E、维生素B1、维生素B2、维生素B12、生物素、叶酸、烟酸、泛酸钙、硫酸铜、硫酸锌、硫酸亚铁、硫酸锰、甘露寡糖、丝兰粉、枯草芽孢杆菌、山梨酸钾、抗氧化剂。 3、', url: 'https://guochongfood.com/tongyongquanlianga/67.html', score: 60, grade: 'C', reliability: 'ok', coverage: 100  },
    { name: '国宠 萨摩耶成犬粮7.5kg', species: '犬', price: null,
      ingredients: '进口鸡肉粉、膨化玉米、大米、进口蒸汽鱼粉、进口牛肉粉、牛肉骨粉、小麦、马铃薯粉、甜菜粕、鸡油、牛油、新鲜鸡肉（6%）、磷酸氢钙、宠物饲料复合调味料。添加剂组成：赖氨酸、蛋氨酸、氯化胆碱、维生素A、维生素D3、维生素E、维生素B1、维生素B2、维生素B12、生物素、叶酸、烟酸、泛酸钙、硫酸铜、硫酸锌、硫酸亚铁、硫酸锰、甘露寡糖、丝兰粉、枯草芽孢杆菌、山梨酸钾、抗氧化剂。 3、', url: 'https://guochongfood.com/tongyongquanlianga/72.html', score: 60, grade: 'C', reliability: 'ok', coverage: 100  },
    { name: '国宠 拉布拉多成犬粮7.5kg', species: '犬', price: null,
      ingredients: '进口鸡肉粉、膨化玉米、大米、进口蒸汽鱼粉、进口牛肉粉、牛肉骨粉、小麦、马铃薯粉、甜菜粕、鸡油、牛油、新鲜鸡肉（6%）、磷酸氢钙、宠物饲料复合调味料。添加剂组成：赖氨酸、蛋氨酸、氯化胆碱、维生素A、维生素D3、维生素E、维生素B1、维生素B2、维生素B12、生物素、叶酸、烟酸、泛酸钙、硫酸铜、硫酸锌、硫酸亚铁、硫酸锰、甘露寡糖、丝兰粉、枯草芽孢杆菌、山梨酸钾、抗氧化剂。 3、', url: 'https://guochongfood.com/tongyongquanlianga/70.html', score: 60, grade: 'C', reliability: 'ok', coverage: 100  },
    { name: '国宠 马犬成犬粮7.5kg', species: '犬', price: null,
      ingredients: '进口鸡肉粉、膨化玉米、大米、进口蒸汽鱼粉、进口牛肉粉、牛肉骨粉、小麦、马铃薯粉、甜菜粕、鸡油、牛油、新鲜鸡肉（6%）、磷酸氢钙、宠物饲料复合调味料。添加剂组成：赖氨酸、蛋氨酸、氯化胆碱、维生素A、维生素D3、维生素E、维生素B1、维生素B2、维生素B12、生物素、叶酸、烟酸、泛酸钙、硫酸铜、硫酸锌、硫酸亚铁、硫酸锰、甘露寡糖、丝兰粉、枯草芽孢杆菌、山梨酸钾、抗氧化剂。 3、', url: 'https://guochongfood.com/tongyongquanlianga/71.html', score: 60, grade: 'C', reliability: 'ok', coverage: 100  },
    { name: '国宠 德牧成犬粮7.5kg', species: '犬', price: null,
      ingredients: '进口鸡肉粉、膨化玉米、大米、进口蒸汽鱼粉、进口牛肉粉、牛肉骨粉、小麦、马铃薯粉、甜菜粕、鸡油、牛油、新鲜鸡肉（6%）、磷酸氢钙、宠物饲料复合调味料。添加剂组成：赖氨酸、蛋氨酸、氯化胆碱、维生素A、维生素D3、维生素E、维生素B1、维生素B2、维生素B12、生物素、叶酸、烟酸、泛酸钙、硫酸铜、硫酸锌、硫酸亚铁、硫酸锰、甘露寡糖、丝兰粉、枯草芽孢杆菌、山梨酸钾、抗氧化剂。 3、', url: 'https://guochongfood.com/tongyongquanlianga/73.html', score: 60, grade: 'C', reliability: 'ok', coverage: 100  },
    { name: '国宠 全犬种成犬粮1.5kg', species: '犬', price: null,
      ingredients: '进口鸡肉粉、膨化玉米、大米、进口蒸汽鱼粉、进口牛肉粉、牛肉骨粉、小麦、马铃薯粉、甜菜粕、鸡油、牛油、新鲜鸡肉（6%）、磷酸氢钙、宠物饲料复合调味料。添加剂组成：赖氨酸、蛋氨酸、氯化胆碱、维生素A、维生素D3、维生素E、维生素B1、维生素B2、维生素B12、生物素、叶酸、烟酸、泛酸钙、硫酸铜、硫酸锌、硫酸亚铁、硫酸锰、甘露寡糖、丝兰粉、枯草芽孢杆菌、山梨酸钾、抗氧化剂。 3、', url: 'https://guochongfood.com/tongyongquanlianga/97.html', score: 60, grade: 'C', reliability: 'ok', coverage: 100  },
    { name: '国宠 全犬种成犬粮2.5kg', species: '犬', price: null,
      ingredients: '进口鸡肉粉、膨化玉米、大米、进口蒸汽鱼粉、进口牛肉粉、牛肉骨粉、小麦、马铃薯粉、甜菜粕、鸡油、牛油、新鲜鸡肉（6%）、磷酸氢钙、宠物饲料复合调味料。添加剂组成：赖氨酸、蛋氨酸、氯化胆碱、维生素A、维生素D3、维生素E、维生素B1、维生素B2、维生素B12、生物素、叶酸、烟酸、泛酸钙、硫酸铜、硫酸锌、硫酸亚铁、硫酸锰、甘露寡糖、丝兰粉、枯草芽孢杆菌、山梨酸钾、抗氧化剂。 3、', url: 'https://guochongfood.com/tongyongquanlianga/98.html', score: 60, grade: 'C', reliability: 'ok', coverage: 100  },
    { name: '国宠 全犬种幼犬粮2.5kg', species: '犬', price: null,
      ingredients: '进口鸡肉粉、膨化玉米、大米、进口蒸汽鱼粉、进口牛肉粉、牛肉骨粉、小麦、马铃薯粉、甜菜粕、鸡油、牛油、血球蛋白粉、新鲜鸡肉（6%）、磷酸氢钙、宠物饲料复合调味料。添加剂组成：赖氨酸、蛋氨酸、氯化胆碱、维生素A、维生素D3、维生素E、维生素B1、维生素B2、维生素B12、生物素、叶酸、烟酸、泛酸钙、硫酸铜、硫酸锌、硫酸亚铁、硫酸锰、甘露寡糖、丝兰粉、枯草芽孢杆菌、山梨酸钾、抗氧化剂。 3、', url: 'https://guochongfood.com/tongyongquanlianga/96.html', score: 60, grade: 'C', reliability: 'ok', coverage: 100  },
    { name: '国宠 全犬种成犬粮7.5kg', species: '犬', price: null,
      ingredients: '进口鸡肉粉、膨化玉米、大米、进口蒸汽鱼粉、进口牛肉粉、牛肉骨粉、小麦、马铃薯粉、甜菜粕、鸡油、牛油、新鲜鸡肉（6%）、磷酸氢钙、宠物饲料复合调味料。添加剂组成：赖氨酸、蛋氨酸、氯化胆碱、维生素A、维生素D3、维生素E、维生素B1、维生素B2、维生素B12、生物素、叶酸、烟酸、泛酸钙、硫酸铜、硫酸锌、硫酸亚铁、硫酸锰、甘露寡糖、丝兰粉、枯草芽孢杆菌、山梨酸钾、抗氧化剂。 3、', url: 'https://guochongfood.com/tongyongquanlianga/99.html', score: 60, grade: 'C', reliability: 'ok', coverage: 100  },
    { name: '宠创 牛肉生骨肉—犬粮8kg', species: '犬', price: null,
      ingredients: '完整脱水鸡肉19%、完整脱水牛肉10%、 鲜肉酶解鸡肉膏10%、木薯、红薯干、豌豆、鸡油、鲜鸡肝、甜菜浆、苜蓿草颗粒、牛油、鱼油、血球蛋白、啤酒酵母粉。（冻干牛肉生骨肉添加5%）。添加剂组成：低聚半乳糖、FOS果寡糖、MOS甘露寡糖、氯化胆碱、L-肉碱,硫酸软骨素、磷酸氢钙、维生素A、维生素D3、维生素E、维生素B1、维生素B2、维生素B6、维生素B12、D-生物素、D-泛酸钙、叶酸、L-赖氨酸、烟酰胺、碘酸钾、氨基酸铜络合物、氨基酸铁络合物、氨基酸锰络合物、氨基酸锌络合物、枯草芽孢杆菌 、凝结芽孢杆菌 、地衣芽孢杆菌 、胡萝卜素、类固醇萨洒皂角苷(源自丝兰)、茶多酚、迷迭香提取物。', url: 'http://shccpet.com/product1/149.html', score: 95, grade: 'A', reliability: 'ok', coverage: 98  },
    { name: '宠创 牛肉生骨肉—犬粮1.5kg', species: '犬', price: null,
      ingredients: '完整脱水鸡肉19%、完整脱水牛肉10%、 鲜肉酶解鸡肉膏10%、木薯、红薯干、豌豆、鸡油、鲜鸡肝、甜菜浆、苜蓿草颗粒、牛油、鱼油、血球蛋白、啤酒酵母粉。（冻干牛肉生骨肉添加5%）。添加剂组成：低聚半乳糖、FOS果寡糖、MOS甘露寡糖、氯化胆碱、L-肉碱,硫酸软骨素、磷酸氢钙、维生素A、维生素D3、维生素E、维生素B1、维生素B2、维生素B6、维生素B12、D-生物素、D-泛酸钙、叶酸、L-赖氨酸、烟酰胺、碘酸钾、氨基酸铜络合物、氨基酸铁络合物、氨基酸锰络合物、氨基酸锌络合物、枯草芽孢杆菌 、凝结芽孢杆菌 、地衣芽孢杆菌 、胡萝卜素、类固醇萨洒皂角苷(源自丝兰)、茶多酚、迷迭香提取物。', url: 'http://shccpet.com/product1/148.html', score: 95, grade: 'A', reliability: 'ok', coverage: 98  },
    { name: '宠创 牛肉生骨肉—猫粮8kg', species: '猫', price: null,
      ingredients: '脱水鸡肉22%、脱水牛肉11%、鲜肉酶解鸡肉膏11%、脱水鱼肉9.5%（三文鱼、沙丁鱼、鲭鱼）、木薯、红薯干、鸡油、鲜鸡肝、牛油、鱼油、甜菜浆、苜蓿干草、血球蛋白、啤酒酵母粉。（冻干牛肉生骨肉添加5%）。添加剂组成：低聚半乳糖、FOS果寡糖、MOS甘露寡糖、氯化胆碱、硫酸软骨素、维生素E、维生素C、烟酸、维生素A、维生素B1、D-泛酸钙、维生素B2、维生素B6、维生素B12、叶酸、维生素D3、D-生物素、牛磺酸、蛋氨酸锌螯合物、蛋氨酸铁螯合物、蛋氨酸锰螯合物、蛋氨酸铜螯合物、酵母硒、磷酸氢钙、枯草芽孢杆菌 、凝结芽孢杆菌 、地衣芽孢杆菌 、胡萝卜素、类固醇萨洒皂角苷(源自丝兰)、茶多酚、迷迭香提取物。', url: 'http://shccpet.com/product1/147.html', score: 97, grade: 'A', reliability: 'ok', coverage: 98  },
    { name: '宠创 牛肉生骨肉—猫粮1.36kg', species: '猫', price: null,
      ingredients: '脱水鸡肉22%、脱水牛肉11%、鲜肉酶解鸡肉膏11%、脱水鱼肉9.5%（三文鱼、沙丁鱼、鲭鱼）、木薯、红薯干、鸡油、鲜鸡肝、牛油、鱼油、甜菜浆、苜蓿干草、血球蛋白、啤酒酵母粉。（冻干牛肉生骨肉添加5%）。添加剂组成：低聚半乳糖、FOS果寡糖、MOS甘露寡糖、氯化胆碱、硫酸软骨素、维生素E、维生素C、烟酸、维生素A、维生素B1、D-泛酸钙、维生素B2、维生素B6、维生素B12、叶酸、维生素D3、D-生物素、牛磺酸、蛋氨酸锌螯合物、蛋氨酸铁螯合物、蛋氨酸锰螯合物、蛋氨酸铜螯合物、酵母硒、磷酸氢钙、枯草芽孢杆菌 、凝结芽孢杆菌 、地衣芽孢杆菌 、胡萝卜素、类固醇萨洒皂角苷(源自丝兰)、茶多酚、迷迭香提取物。', url: 'http://shccpet.com/product1/146.html', score: 97, grade: 'A', reliability: 'ok', coverage: 98  },
    { name: '宠创 冻干鸡肉+南极磷虾—猫粮1.36kg', species: '猫', price: null,
      ingredients: '脱水鸡肉22%、脱水牛肉11%、鲜肉酶解鸡肉膏11%、脱水鱼肉9.5%（三文鱼、沙丁鱼、鲭鱼）、木薯、红薯干、鸡油、鲜鸡肝、牛油、鱼油、甜菜浆、苜蓿干草、血球蛋白、啤酒酵母粉。（冻干鸡肉粒添加2.5%、冻干南极磷虾添加2.5%）。添加剂组成：低聚半乳糖、FOS果寡糖、MOS甘露寡糖、氯化胆碱、硫酸软骨素、维生素E、维生素C、烟酸、维生素A、维生素B1、D-泛酸钙、维生素B2、维生素B6、维生素B12、叶酸、维生素D3、D-生物素、牛磺酸、蛋氨酸锌螯合物、蛋氨酸铁螯合物、蛋氨酸锰螯合物、蛋氨酸铜螯合物、酵母硒、磷酸氢钙、枯草芽孢杆菌 、凝结芽孢杆菌 、地衣芽孢杆菌 、胡萝卜素、类固醇萨洒皂角苷(源自丝兰)、茶多酚、迷迭香提取物。', url: 'http://shccpet.com/product1/76.html', score: 97, grade: 'A', reliability: 'ok', coverage: 98  },
    { name: '宠创 冻干鸡肉+南极磷虾—猫粮8kg', species: '猫', price: null,
      ingredients: '脱水鸡肉22%、脱水牛肉11%、鲜肉酶解鸡肉膏11%、脱水鱼肉9.5%（三文鱼、沙丁鱼、鲭鱼）、木薯、红薯干、鸡油、鲜鸡肝、牛油、鱼油、甜菜浆、苜蓿干草、血球蛋白、啤酒酵母粉。（冻干鸡肉粒添加2.5%、冻干南极磷虾添加2.5%）。添加剂组成：低聚半乳糖、FOS果寡糖、MOS甘露寡糖、氯化胆碱、硫酸软骨素、维生素E、维生素C、烟酸、维生素A、维生素B1、D-泛酸钙、维生素B2、维生素B6、维生素B12、叶酸、维生素D3、D-生物素、牛磺酸、蛋氨酸锌螯合物、蛋氨酸铁螯合物、蛋氨酸锰螯合物、蛋氨酸铜螯合物、酵母硒、磷酸氢钙、枯草芽孢杆菌 、凝结芽孢杆菌 、地衣芽孢杆菌 、胡萝卜素、类固醇萨洒皂角苷(源自丝兰)、茶多酚、迷迭香提取物。', url: 'http://shccpet.com/product1/75.html', score: 97, grade: 'A', reliability: 'ok', coverage: 98  },
    { name: '宠创 冻干鸡肉+蛋黄—猫粮1.36kg', species: '猫', price: null,
      ingredients: '脱水鸡肉22%、脱水牛肉11%、鲜肉酶解鸡肉膏11%、脱水鱼肉9.5%（三文鱼、沙丁鱼、鲭鱼）、木薯、红薯干、鸡油、鲜鸡肝、牛油、鱼油、甜菜浆、苜蓿干草、血球蛋白、啤酒酵母粉。（冻干鸡肉粒添加2.5%、冻干蛋黄粒添加2.5%）。添加剂组成：低聚半乳糖、FOS果寡糖、MOS甘露寡糖、氯化胆碱、硫酸软骨素、维生素E、维生素C、烟酸、维生素A、维生素B1、D-泛酸钙、维生素B2、维生素B6、维生素B12、叶酸、维生素D3、D-生物素、牛磺酸、蛋氨酸锌螯合物、蛋氨酸铁螯合物、蛋氨酸锰螯合物、蛋氨酸铜螯合物、酵母硒、磷酸氢钙、枯草芽孢杆菌 、凝结芽孢杆菌 、地衣芽孢杆菌 、胡萝卜素、类固醇萨洒皂角苷(源自丝兰)、茶多酚、迷迭香提取物。', url: 'http://shccpet.com/product1/74.html', score: 97, grade: 'A', reliability: 'ok', coverage: 98  },
    { name: '宠创 冻干鸡肉+蛋黄—猫粮8kg', species: '猫', price: null,
      ingredients: '脱水鸡肉22%、脱水牛肉11%、鲜肉酶解鸡肉膏11%、脱水鱼肉9.5%（三文鱼、沙丁鱼、鲭鱼）、木薯、红薯干、鸡油、鲜鸡肝、牛油、鱼油、甜菜浆、苜蓿干草、血球蛋白、啤酒酵母粉。（冻干鸡肉粒添加2.5%、冻干蛋黄粒添加2.5%）。添加剂组成：低聚半乳糖、FOS果寡糖、MOS甘露寡糖、氯化胆碱、硫酸软骨素、维生素E、维生素C、烟酸、维生素A、维生素B1、D-泛酸钙、维生素B2、维生素B6、维生素B12、叶酸、维生素D3、D-生物素、牛磺酸、蛋氨酸锌螯合物、蛋氨酸铁螯合物、蛋氨酸锰螯合物、蛋氨酸铜螯合物、酵母硒、磷酸氢钙、枯草芽孢杆菌 、凝结芽孢杆菌 、地衣芽孢杆菌 、胡萝卜素、天然类固醇萨洒皂角苷(源自丝兰)、茶多酚、迷迭香提取物。', url: 'http://shccpet.com/product1/73.html', score: 97, grade: 'A', reliability: 'ok', coverage: 98  },
    { name: '宠创 冻干鸡肉+蛋黄+果蔬—犬粮1.5kg', species: '犬', price: null,
      ingredients: '完整脱水鸡肉19%、完整脱水牛肉10%、 鲜肉酶解鸡肉膏10%、木薯、红薯干、豌豆、鸡油、鲜鸡肝、甜菜浆、苜蓿草颗粒、牛油、鱼油、血球蛋白、啤酒酵母粉。（冻干鸡肉粒添加2%、冻干蛋黄添加2%、脱水果蔬添加1%）。添加剂组成：低聚半乳糖、FOS果寡糖、MOS甘露寡糖、氯化胆碱、L-肉碱,硫酸软骨素、磷酸氢钙、维生素A、维生素D3、维生素E、维生素B1、维生素B2、维生素B6、维生素B12、D-生物素、D-泛酸钙、叶酸、L-赖氨酸、烟酰胺、碘酸钾、氨基酸铜络合物、氨基酸铁络合物、氨基酸锰络合物、氨基酸锌络合物、枯草芽孢杆菌 、凝结芽孢杆菌 、地衣芽孢杆菌 、胡萝卜素、类固醇萨洒皂角苷(源自丝兰)、茶多酚、迷迭香提取物。', url: 'http://shccpet.com/product1/72.html', score: 95, grade: 'A', reliability: 'ok', coverage: 98  },
    { name: '宠创 冻干鸡肉+蛋黄+果蔬—犬粮8kg', species: '犬', price: null,
      ingredients: '完整脱水鸡肉19%、完整脱水牛肉10%、 鲜肉酶解鸡肉膏10%、木薯、红薯干、豌豆、鸡油、鲜鸡肝、甜菜浆、苜蓿草颗粒、牛油、鱼油、血球蛋白、啤酒酵母粉。（冻干鸡肉粒添加2%、冻干蛋黄添加2%、脱水果蔬添加1%）。添加剂组成：低聚半乳糖、FOS果寡糖、MOS甘露寡糖、氯化胆碱、L-肉碱,硫酸软骨素、磷酸氢钙、维生素A、维生素D3、维生素E、维生素B1、维生素B2、维生素B6、维生素B12、D-生物素、D-泛酸钙、叶酸、L-赖氨酸、烟酰胺、碘酸钾、氨基酸铜络合物、氨基酸铁络合物、氨基酸锰络合物、氨基酸锌络合物、枯草芽孢杆菌 、凝结芽孢杆菌 、地衣芽孢杆菌 、胡萝卜素、类固醇萨洒皂角苷(源自丝兰)、茶多酚、迷迭香提取物。', url: 'http://shccpet.com/product1/71.html', score: 95, grade: 'A', reliability: 'ok', coverage: 98  },
    { name: '宠创 冻干鸡肉+冻干牛肉菠菜—犬粮1.5kg', species: '犬', price: null,
      ingredients: '完整脱水鸡肉19%、完整脱水牛肉10%、 鲜肉酶解鸡肉膏10%、木薯、红薯干、豌豆、鸡油、鲜鸡肝、甜菜浆、苜蓿草颗粒、牛油、鱼油、血球蛋白、啤酒酵母粉。（冻干鸡肉粒添加2.5%、冻干牛肉菠菜添加2.5%）。添加剂组成：低聚半乳糖、FOS果寡糖、MOS甘露寡糖、氯化胆碱、L-肉碱,硫酸软骨素、磷酸氢钙、维生素A、维生素D3、维生素E、维生素B1、维生素B2、维生素B6、维生素B12、D-生物素、D-泛酸钙、叶酸、L-赖氨酸、烟酰胺、碘酸钾、氨基酸铜络合物、氨基酸铁络合物、氨基酸锰络合物、氨基酸锌络合物、枯草芽孢杆菌 、凝结芽孢杆菌 、地衣芽孢杆菌 、胡萝卜素、类固醇萨洒皂角苷(源自丝兰)、茶多酚、迷迭香提取物。', url: 'http://shccpet.com/product1/70.html', score: 95, grade: 'A', reliability: 'ok', coverage: 98  },
    { name: '宠创 冻干鸡肉+冻干牛肉菠菜—犬粮8kg', species: '犬', price: null,
      ingredients: '完整脱水鸡肉19%、完整脱水牛肉10%、 鲜肉酶解鸡肉膏10%、木薯、红薯干、豌豆、鸡油、鲜鸡肝、甜菜浆、苜蓿草颗粒、牛油、鱼油、血球蛋白、啤酒酵母粉。（冻干鸡肉粒添加2.5%、冻干牛肉菠菜添加2.5%）。添加剂组成：低聚半乳糖、FOS果寡糖、MOS甘露寡糖、氯化胆碱、L-肉碱,硫酸软骨素、磷酸氢钙、维生素A、维生素D3、维生素E、维生素B1、维生素B2、维生素B6、维生素B12、D-生物素、D-泛酸钙、叶酸、L-赖氨酸、烟酰胺、碘酸钾、氨基酸铜络合物、氨基酸铁络合物、氨基酸锰络合物、氨基酸锌络合物、枯草芽孢杆菌 、凝结芽孢杆菌 、地衣芽孢杆菌 、胡萝卜素、类固醇萨洒皂角苷(源自丝兰)、茶多酚、迷迭香提取物。', url: 'http://shccpet.com/product1/69.html', score: 95, grade: 'A', reliability: 'ok', coverage: 98  },
    { name: '宠创 全价繁育主食罐鸡肉+乳鸽配方', species: '犬', price: null,
      ingredients: '冻鸡胸肉55%、冻乳鸽15%、冻带骨鸡肉10%、冻鸡心7%、冻鸡肝4%、肉汤、鱼油。添加剂组成：植物乳杆菌(灭活代谢产物)0.3%、β-1.3-D-葡聚糖(酵母源)、牛初乳（含IGg）、牛磺酸、L-赖氨酸硫酸盐、轻质碳酸钙、蛋氨酸铁络合物、蛋氨酸锰络合物、蛋氨酸锌络合物、蛋氨酸铜络合物、氯化钾、硝酸硫胺(维生素B1)、核黄素(维生素B2)、盐酸吡哆醇(维生素B6)、氰钴胺(维生素B12)、L-坏血酸（维生素C）、D-生物素、D-泛酸钙、叶酸、烟酰胺、氯化胆碱。', url: 'http://shccpet.com/chongwushiliangxilie/257.html', score: 95, grade: 'A', reliability: 'ok', coverage: 100  },
    { name: '宠创 全价繁育主食罐鸡肉+牛肉配方', species: '犬', price: null,
      ingredients: '冻牛肉42%、冻鸡胸肉25%、冻带骨鸡肉10%、冻牛心8%、冻牛肝5%、鱼油、肉汤。添加剂组成：植物乳杆菌(灭活代谢产物)0.3%、β-1.3-D-葡聚糖(酵母源)、牛初乳（含IGg）、牛磺酸、L-赖氨酸硫酸盐、轻质碳酸钙、蛋氨酸铁络合物、蛋氨酸锰络合物、蛋氨酸锌络合物、蛋氨酸铜络合物、氯化钾、硝酸硫胺(维生素B1)、核黄素(维生素B2)、盐酸吡哆醇(维生素B6)、氰钴胺(维生素B12)、L-坏血酸（维生素C）、D-生物素、D-泛酸钙、叶酸、烟酰胺、氯化胆碱。', url: 'http://shccpet.com/chongwushiliangxilie/256.html', score: 93, grade: 'A', reliability: 'ok', coverage: 100  },
    { name: '宠创 全价全期犬粮羊乳益生菌配方', species: '犬', price: null,
      ingredients: '脱水鸡肉(26%)、脱水鸭肉(15%)、脱水牛肉、酶解鸡肉、大米、鸡油、牛油、南极磷虾油（1%）、甜菜粕颗粒、脱脂羊奶粉(1%)、绿藻粉、血球蛋白粉、啤酒酵母。添加剂组成：氯化胆碱、L-赖氨酸、硫酸软骨素、低聚半乳糖、果寡糖、甘露寡糖、维生素A乙酸酯、维生素D3、dl-α-生育酚乙酸酯、L-抗坏血酸（维生素C）、烟酰胺、硝酸硫胺（维生素B1）、D-泛酸钙、核黄素（维生素B2）、盐酸吡哆醇（维生素B6）、氰钴胺（维生素B12）、碘、叶酸、D-生物素、蛋氨酸锌螯合物、蛋氨酸铁螯合物、蛋氨酸锰螯合物、蛋氨酸铜螯合物、酵母硒、磷酸氢钙、天然类固醇萨洒皂角苷(源自丝兰)、茶多酚、迷迭香提取物、酿酒酵母 。', url: 'http://shccpet.com/product3/249.html', score: 88, grade: 'A', reliability: 'ok', coverage: 98  },
    { name: '宠创 全价全期犬粮鸭肉雪梨配方', species: '犬', price: null,
      ingredients: '脱水鸡肉（26%）、脱水鸭肉(15%)、脱水牛肉、酶解鸡肉、大米、鸡油、牛油、鱼油（1%）、甜菜粕颗粒、雪梨粉(1%)、绿藻粉、血球蛋白粉、啤酒酵母。添加剂组成：氯化胆碱、L-赖氨酸、硫酸软骨素、低聚半乳糖、果寡糖、甘露寡糖、维生素A乙酸酯、维生素D3、dl-α-生育酚乙酸酯、L-抗坏血酸（维生素C）、烟酰胺、硝酸硫胺（维生素B1）、D-泛酸钙、核黄素（维生素B2）、盐酸吡哆醇（维生素B6）、氰钴胺（维生素B12）、碘、叶酸、D-生物素、蛋氨酸锌螯合物、蛋氨酸铁螯合物、蛋氨酸锰螯合物、蛋氨酸铜螯合物、酵母硒、磷酸氢钙、天然类固醇萨洒皂角苷(源自丝兰)、茶多酚、迷迭香提取物、酿酒酵母 。', url: 'http://shccpet.com/product3/248.html', score: 90, grade: 'A', reliability: 'ok', coverage: 100  },
    { name: '宠创 全价全期猫粮鸡肉益生元配方', species: '猫', price: null,
      ingredients: '冰鲜鸡肉34.66%、冰鲜牛肉17.23%、红薯颗粒、木薯颗粒、大米、酶解鲜鸡肝6%、豌豆、鸡油、精制牛油、鱼油、南极磷虾油0.2%、全蛋粉、亚麻籽、苜蓿草颗粒。 。添加剂组成：氯化胆碱、牛磺酸、硫酸软骨素、低聚半乳糖、果寡糖、甘露寡糖、维生素A乙酸酯、维生素D3、dl-α-生育酚乙酸酯、L-抗坏血酸（维生素C）、烟酰胺、维生素B1、D-泛酸钙、维生素B2、维生素 B6、碘、叶酸、D-生物素、维生素B12、蛋氨酸锌螯合物、蛋氨酸铁螯合物、蛋氨酸锰螯合物、蛋氨酸铜螯合物、酵母硒、磷酸氢钙、天然类固醇萨洒皂角苷(源自丝兰)、茶多酚、迷迭香提取物、酿酒酵母 。', url: 'http://shccpet.com/product3/247.html', score: 94, grade: 'A', reliability: 'ok', coverage: 100  },
    { name: '宠创 全价全期猫粮鸡肉深海鱼肉配方', species: '猫', price: null,
      ingredients: '冰鲜鸡肉34.66%、冰鲜牛肉13.45%、红薯颗粒、木薯颗粒、大米、鱼粉（5%）、酶解鲜鸡肝6%、豌豆、鸡油、精制牛油、鱼油、南极磷虾油0.2%、全蛋粉、亚麻籽、苜蓿草颗粒。 。添加剂组成：氯化胆碱、牛磺酸、硫酸软骨素、低聚半乳糖、果寡糖、甘露寡糖、维生素A乙酸酯、维生素D3、dl-α-生育酚乙酸酯、L-抗坏血酸（维生素C）、烟酰胺、维生素B1、D-泛酸钙、维生素B2、维生素 B6、碘、叶酸、D-生物素、维生素B12、蛋氨酸锌螯合物、蛋氨酸铁螯合物、蛋氨酸锰螯合物、蛋氨酸铜螯合物、酵母硒、磷酸氢钙、天然类固醇萨洒皂角苷(源自丝兰)、茶多酚、迷迭香提取物、酿酒酵母 。', url: 'http://shccpet.com/product3/246.html', score: 94, grade: 'A', reliability: 'ok', coverage: 100  },
    { name: '宠创 鸡肉＋鸭肉雪梨配方', species: '犬', price: null,
      ingredients: '鸡肉 23.72%、鸭肉16.31%、红薯颗粒 10.21%、木薯颗粒 10.21%、带骨鸡肉 8.24%、酶解鲜鸡肝6%、冻干鸡肉沫 3%、鸡油 1.8%、甜菜粕颗粒、精制牛油、深海鱼油 1%、全蛋粉、亚麻籽、芹菜、胡萝卜、鲜 雪梨0.5%、鲜南瓜、丝兰提取物 0.01%、啤酒酵母粉。 。添加剂组成：氯化胆碱、牛磺酸、硫酸软骨素、低聚半乳糖 (0.2%)、果寡糖 (0.2%)、甘露寡糖(0.2%)、维生素A乙酸酯、维生素 D3,dl-α-生育酚乙酸酯、L-抗坏血酸 (维生素 C)、烟酰胺、维生素B1、D- 泛酸钙、维生素B2、维 生素B6、碘、叶酸、D- 生物素、维生素B12、蛋氨酸锌螯合物、蛋氨酸铁螯合物、蛋氨酸锰螯合物、蛋氨酸铜螯合物、酵母硒、磷酸氢钙、类固醇萨酒皂角苷(源自丝兰)茶多酚、迷迭香提取物、布拉氏酵母 菌 (0.02%)、复合益生菌(0.01%（枯草芽孢杆菌 、凝结芽孢杆菌 、地衣芽孢杆菌 ）)。', url: 'http://shccpet.com/zhenxuanyouhuxilie/235.html', score: 77, grade: 'B', reliability: 'ok', coverage: 96  },
    { name: '宠创 鸡肉＋牛肉配方', species: '犬', price: null,
      ingredients: '鸡肉 23.72%、牛肉 16.31%、红薯颗粒 10.21%、木薯颗粒 10.21%、带骨鸡肉 8.24%、酶解鲜鸡肝 6%、冻干鸡肉沫 3%、鸡油 1.8%、甜菜粕颗粒、精制牛油、深海鱼油 1%、全蛋粉、亚麻籽、芹菜、胡萝 卜、完 整苹果、鲜南瓜、丝兰提取物 0.01%、啤酒酵母粉。 。添加剂组成：氯化胆碱、牛磺酸、硫酸软骨素、低聚半乳糖 (0.2%)、果寡糖 (0.2%)、甘露寡糖(0.2%)、维生素A乙酸酯、维生素 D3,dl-α-生育酚乙酸酯、L-抗坏血酸 (维生素 C)、烟酰胺、维生素B1、D- 泛酸钙、维生素B2、维 生素B6、碘、叶酸、D- 生物素、维生素B12、蛋氨酸锌螯合物、蛋氨酸铁螯合物、蛋氨酸锰螯合物、蛋氨酸铜螯合物、酵母硒、磷酸氢钙、类固醇萨酒皂角苷(源自丝兰)茶多酚、迷迭香提取物、布拉氏酵母 菌 (0.02%)、复合益生菌(0.01%（枯草芽孢杆菌 、凝结芽孢杆菌 、地衣芽孢杆菌 ）)。', url: 'http://shccpet.com/zhenxuanyouhuxilie/234.html', score: 77, grade: 'B', reliability: 'ok', coverage: 98  },
    { name: '宠创 鸡肉＋兔肉配方', species: '犬', price: null,
      ingredients: '鸡肉 34.66%、牛肉 17.23%、兔肉 8.5%、红薯颗粒7%、木薯颗粒7%、酶解鲜鸡肝 6%、豌豆 4%、冻干鸡肉沫 3%、鸡油 1.8%、精制牛油、深海鱼油、全蛋粉、亚麻籽、完整苹果、南瓜、车前子、蓝莓粉、芹菜 0.1%、苜蓿草颗粒0.1%。 。添加剂组成：氯化胆碱、牛磺酸、硫酸软骨素、低聚半乳糖 (0.2%)、果寡糖 (0.2%)、甘露寡糖(0.2%)、维生素A乙酸酯、维生素 D3,dl-α-生育酚乙酸酯、L-抗坏血酸 (维生素 C)、烟酰胺、维生素B1、D- 泛酸钙、维生素B2、维 生素B6、碘、叶酸、D- 生物素、维生素B12、蛋氨酸锌螯合物、蛋氨酸铁螯合物、蛋氨酸锰螯合物、蛋氨酸铜螯合物、酵母硒、磷酸氢钙、类固醇萨酒皂角苷(源自丝兰)茶多酚、迷迭香提取物、布拉氏酵母 菌 (0.02%)、复合益生菌(0.01%（枯草芽孢杆菌 、凝结芽孢杆菌 、地衣芽孢杆菌 ）)。', url: 'http://shccpet.com/zhenxuanyouhuxilie/232.html', score: 77, grade: 'B', reliability: 'ok', coverage: 98  },
    { name: '宠创 鸡肉＋鸽肉配方猫粮', species: '猫', price: null,
      ingredients: '鸡肉 34.66%、牛肉 17.23%、鸽肉 8.5%、红薯颗粒 7%、木薯颗粒 7%、酶解鲜鸡肝 6%、豌豆 4%、冻干鸡肉沫 3%、鸡油 1.8%、精制牛油 0.42%、深海鱼油 0.2%、全蛋粉、乳铁蛋白肽 0.16%、亚麻籽、完整苹 果、南瓜、车前子、蓝莓粉、苜蓿草颗粒。 。添加剂组成：氯化胆碱、牛磺酸、硫酸软骨素、低聚半乳糖 (0.2%)、果寡糖 (0.2%)、甘露寡糖(0.2%)、维生素A乙酸酯、维生素 D3,dl-α-生育酚乙酸酯、L-抗坏血酸 (维生素 C)、烟酰胺、维生素B1、D- 泛酸钙、维生素B2、维 生素B6、碘、叶酸、D- 生物素、维生素B12、蛋氨酸锌螯合物、蛋氨酸铁螯合物、蛋氨酸锰螯合物、蛋氨酸铜螯合物、酵母硒、磷酸氢钙、类固醇萨酒皂角苷(源自丝兰)茶多酚、迷迭香提取物、布拉氏酵母 菌 (0.02%)、复合益生菌(0.01%（枯草芽孢杆菌 、凝结芽孢杆菌 、地衣芽孢杆菌 ）)。', url: 'http://shccpet.com/zhenxuanyouhuxilie/231.html', score: 77, grade: 'B', reliability: 'ok', coverage: 95  },
    { name: '宠创 冻干羊奶兔血 犬粮5kg', species: '犬', price: null,
      ingredients: '部分：冰鲜鸡肉(44%)、冰鲜带骨鸡肉(18%)、红薯颗粒、木薯颗粒、冻干冻干羊奶兔血 、烘烤鸡胸肉(5%)、鸡油(4.7%)、冰鲜鸡肝(4%)、酶解鸡肉膏(3.3%)、酵母水解物(2.3%)、苜蓿草颗粒、甜菜粕颗粒、牛油(1.1%)、鱼油(0.5%) 。 。添加剂组成：复合酶（蛋白酶、β-葡聚糖酶、淀粉酶、纤维素酶）、L-赖氨酸、牛磺酸、氯化胆碱、维生素A乙酸酯、维生素D3、dl-α-生育酚乙酸酯、硝酸硫胺、维生素B1 维生素B2、维生素B6、维生素B12、D-生物素、D-泛酸钙、叶酸、烟酰胺、L-抗坏血酸（维生素C）、蛋氨酸铁螯合物、蛋氨酸锰螯合物、蛋氨酸锌螯合物、酵母硒、碘、氯化钠、氯化钾、磷酸氢钙、轻质碳酸钙、酿酒酵母', score: 98, grade: 'A', reliability: 'ok', coverage: 98  },
    { name: '宠创 冻干兔肉荷包蛋 犬粮5kg', species: '犬', price: null,
      ingredients: '部分：冰鲜鸡肉(44%)、冰鲜带骨鸡肉(18%)、红薯颗粒、木薯颗粒、冻干兔肉荷包蛋 、烘烤鸡胸肉(5%)、鸡油(4.7%)、冰鲜鸡肝(4%)、酶解鸡肉膏(3.3%)、酵母水解物(2.3%)、苜蓿草颗粒、甜菜浆、牛油(1.1%)、鱼油(0.5%) 。 。添加剂组成：复合酶（蛋白酶、β-葡聚糖酶、淀粉酶、纤维素酶）、L-赖氨酸、牛磺酸、氯化胆碱、维生素A乙酸酯、维生素D3、dl-α-生育酚乙酸酯、硝酸硫胺、维生素B1 维生素B2、维生素B6、维生素B12、D-生物素、D-泛酸钙、叶酸、烟酰胺、L-抗坏血酸（维生素C）、蛋氨酸铁螯合物、蛋氨酸锰螯合物、蛋氨酸锌螯合物、酵母硒、碘、氯化钠、氯化钾、磷酸氢钙、轻质碳酸钙、酿酒酵母', score: 98, grade: 'A', reliability: 'ok', coverage: 98  },
    { name: '宠味子 宠维滋经典系列 全价猫粮 鸡肉金枪鱼配方', species: '猫', price: null,
      ingredients: '鸡肉粉（23%）、玉米、大米、小麦、鸭肉粉、鱼粉（金枪鱼6%）、牛肉粉、牛肉骨粉、牛油、鸡油、甜菜粕、宠物饲料复合调味料、蛋粉（3%）、全脂羊乳粉、奶酪、车前子、丝兰粉（0.08%）。添加剂组成：牛磺酸、维生素A、维生素D3、维生素E、酵母硒、硫酸锌、氯化胆碱、氨基酸铁络合物、氨基酸锌络合物、山梨酸钾、抗氧化剂、硫酸锰、硫酸铜、氯化钠。', url: 'http://www.chongweizi.com/chongweizi2020/chongweizi-product-classic-1qjmjrjqy.html', score: 56, grade: 'C', reliability: 'ok', coverage: 100  },
    { name: '宠味子 宠维滋经典系列 全价成年期犬粮 鸭肉蛋粉配方', species: '犬', price: null,
      ingredients: '鸭肉粉 （23%） 、鸡肉粉、玉米、大米、小麦、牛肉粉、牛肉骨粉、鸡油、牛油、甜菜粕、宠物饲料复合调味料、蛋粉 （3%）、丝兰粉（0.08%）。添加剂组成：维生素A、维生素E、酵母硒、硫酸锌、氯化胆碱、氨基酸铁络合物、氨基酸锌络合物、维生素D3、山梨酸钾、抗氧化剂、硫酸锰、硫酸铜、氯化钠。', url: 'http://www.chongweizi.com/chongweizi2020/chongweizi-product-classic-2qjcyrd.html', score: 58, grade: 'C', reliability: 'ok', coverage: 100  },
    { name: '宠味子 宠维滋经典系列 全价幼年期、妊娠期、哺乳期犬粮', species: '犬', price: null,
      ingredients: '鸡肉粉（23%）、鸭肉粉、玉米、大米、小麦、牛肉粉、牛肉骨粉、鸡油、牛油、甜菜粕、宠物饲料复合调味料、蛋粉 、全脂羊乳粉（3%） 、丝兰粉（0.08%）。添加剂组成：维生素A、维生素E、酵母硒、硫酸锌、氯化胆碱、氨基酸铁络合物、氨基酸锌络合物、维生素D3、山梨酸钾、抗氧化剂、硫酸锰、硫酸铜、氯化钠。', url: 'http://www.chongweizi.com/chongweizi2020/chongweizi-product-classic-3yqjryr.html', score: 58, grade: 'C', reliability: 'ok', coverage: 100  },
    { name: '宠味子 全价成年期犬粮（经典）', species: '犬', price: null,
      ingredients: '玉米、大米、小麦、鸭肉粉、鸡肉粉、牛肉粉、牛肉骨粉、鸡油、牛油、甜菜粕、宠物饲料复合调味料、蛋粉。添加剂组成：维生素A、维生素E、酵母硒、硫酸锌、氯化胆碱、氨基酸铁络合物、氨基酸锌络合物、维生素D3、山梨酸钾、抗氧化剂、硫酸锰、硫酸铜、氯化钠。', url: 'http://www.chongweizi.com/chongweizi2020/chongweizi-product-classic-dba.html', score: 33, grade: 'F', reliability: 'ok', coverage: 100  },
    { name: '宠味子 全价幼年期、妊娠期、哺乳期犬粮（经典）', species: '犬', price: null,
      ingredients: '玉米、大米、小麦、鸭肉粉、鸡肉粉、牛肉粉、牛肉骨粉、鸡油、牛油、甜菜粕、宠物饲料复合调味料、蛋粉、全脂羊乳粉。添加剂组成：维生素A、维生素E、酵母硒、硫酸锌、氯化胆碱、氨基酸铁络合物、氨基酸锌络合物、维生素D3、山梨酸钾、抗氧化剂、硫酸锰、硫酸铜、氯化钠。', url: 'http://www.chongweizi.com/chongweizi2020/chongweizi-product-classic-dby.html', score: 33, grade: 'F', reliability: 'ok', coverage: 100  },
    { name: '宠味子 全价幼年期、 妊娠期、哺乳期犬粮 奶糕（经典）', species: '犬', price: null,
      ingredients: '玉米、大米、小麦、鸭肉粉、鸡肉粉、牛肉粉、牛肉骨粉、鸡油、牛油、甜菜粕、宠物饲料复合调味料、蛋黄粉、全脂羊乳粉。添加剂组成：维生素A、维生素C、维生素E、维生素D3、硫酸锌、氯化胆碱、氨基酸铁络合物、氨基酸锌络合物、抗氧化剂、山梨酸钾、氯化钠、硫酸锰、硫酸铜。', url: 'http://www.chongweizi.com/chongweizi2020/chongweizi-product-classic-dym.html', score: 33, grade: 'F', reliability: 'ok', coverage: 100  },
    { name: '宠味子 全价猫粮 鱼肉味（经典）', species: '猫', price: null,
      ingredients: '玉米、大米、小麦、鸭肉粉、鸡肉粉、牛肉粉、牛肉骨粉、鱼粉、牛油、鸡油、甜菜粕、宠物饲料复合调味料、蛋粉(2%)、全脂羊乳粉、奶酪。添加剂组成：牛磺酸、维生素A、维生素D3、维生素E、酵母硒、硫酸锌、氯化胆碱、氨基酸铁络合物、氨基酸锌络合物、山梨酸钾、抗氧化剂、硫酸锰、硫酸铜、氯化钠。', url: 'http://www.chongweizi.com/chongweizi2020/chongweizi-product-classic-cf.html', score: 31, grade: 'F', reliability: 'ok', coverage: 100  },
    { name: '宠味子 全价幼年期、妊娠期、哺乳期猫粮 鱼肉味（经典）', species: '猫', price: null,
      ingredients: '玉米、大米、小麦、鸭肉粉、鸡肉粉、牛肉粉、牛肉骨粉、鱼粉、牛油、鸡油、甜菜粕、宠物饲料复合调味料、蛋粉(2%)、全脂羊乳粉、奶酪。添加剂组成：牛磺酸、维生素A、维生素D3、维生素E、酵母硒、硫酸锌、氯化胆碱、氨基酸铁络合物、氨基酸锌络合物、山梨酸钾、抗氧化剂、硫酸锰、硫酸铜、氯化钠。', url: 'http://www.chongweizi.com/chongweizi2020/chongweizi-product-classic-cyf.html', score: 31, grade: 'F', reliability: 'ok', coverage: 100  },
    { name: '比瑞吉 比瑞吉无谷六种鱼全价猫粮（全期）', species: '猫', price: null,
      ingredients: '三文鱼粉（20.0%），鲣鱼粉（20.0%），鸭油，马铃薯干，甘薯干，豌豆，冻金枪鱼（2.5%），冻鳕鱼（2.5%），冻鲭鱼（2.5%），冻沙丁鱼（2.5%），冻三文鱼（2.5%），冻鲣鱼（2.5%），啤酒酵母粉，甜菜粕颗粒，鸡蛋黄粉，三文鱼油 ( 2.0%)，冻鸡肉（0.5%），羊奶粉，亚麻籽（0.1%）, 薏苡仁（0.1%），胡萝卜粒 (0.1%)，海藻粒 ( 0.1%)，紫薯干（0.1%），苹果干，牛油果干 (0.1% )，蓝莓粉，蔓越莓粉，南瓜干，花椰菜干，西蓝花干，梨干，鲣鱼花（0.1%），绿贻贝粉', url: 'http://www.naturebridge.cn/product/detail/138.html', score: 86, grade: 'A', reliability: 'ok', coverage: 94  },
    { name: '比瑞吉 比瑞吉无谷精选全价猫粮（全期） 添加三文鱼昆布蓝莓', species: '猫', price: null,
      ingredients: '三文鱼粉，鸡肉粉，豌豆，甘薯干，鸭油，鹰嘴豆，啤酒酵母粉，冻三文鱼（2.5%），冻金枪鱼，冻鳕鱼，冻鲭鱼，冻沙丁鱼，冻鲣鱼，鸡蛋黄粉，苜蓿草颗粒（2.0%），纤维素（1.5%），鲑鱼油，水解鱼蛋白粉，冻鸡肉（0.5%），昆布（0.2%），蓝莓粉（0.15%），鲣鱼花（0.1%），车前子（0.1%），茯苓（0.1%），荷叶（0.1%），山楂（0.1%），山药（0.1%），紫薯干（0.1%），胡萝卜粒（0.1%），蔓越莓粉，海藻粒，苹果干，牛油果干，番茄干，花椰菜干，西兰花干，梨干', url: 'http://www.naturebridge.cn/product/detail/141.html', score: 86, grade: 'A', reliability: 'ok', coverage: 100  },
    { name: '比瑞吉 比瑞吉无谷冻干全价猫粮（全期） 添加三文鱼海藻', species: '猫', price: null,
      ingredients: '鸡肉粉，鲣鱼粉，马铃薯干，甘薯干，豌豆，鸭油，金枪鱼粉，啤酒酵母粉，鸡蛋黄粉，甜菜粕颗粒，冻干三文鱼肉（4.0%），鱼油，冻鸡肉（0.3%），海藻粒（0.1%），绿茶粒，花椰菜干，西兰花干，蓝莓干，香蕉干，樱桃干，黄瓜干，梨干，雪莲果干，甜椒干，山楂，胡萝卜粒（0.1%），紫薯干（0.1%），车前子（0.1%），茯苓（0.1%），枸杞子，菊花', url: 'http://www.naturebridge.cn/product/detail/142.html', score: 86, grade: 'A', reliability: 'ok', coverage: 87  },
    { name: '比瑞吉 比瑞吉无谷益生菌全价幼年期猫粮', species: '猫', price: null,
      ingredients: '鸡肉粉，鲣鱼粉，马铃薯干，甘薯干，豌豆，鸭油，金枪鱼粉，啤酒酵母粉，鸡蛋黄粉，甜菜粕颗粒，鱼油，冻鸡肉（0.3%），海藻粒，苹果干，西兰花干，番茄干，花椰菜干，南瓜干，菊花，枸杞子，胡萝卜粒（0.1%），紫薯干（0.1%），山药（0.1%），山楂（0.1%），绿茶粒', url: 'http://www.naturebridge.cn/product/detail/144.html', score: 86, grade: 'A', reliability: 'ok', coverage: 100  },
    { name: '比瑞吉 比瑞吉无谷益生菌全价成年期猫粮', species: '猫', price: null,
      ingredients: '鸡肉粉，马铃薯干，鲣鱼粉，甘薯干，豌豆，鸭油，金枪鱼粉，啤酒酵母粉，鸡蛋黄粉，甜菜粕颗粒，冻鸡肉（0.3%），海藻粒，苹果干，西兰花干，番茄干，花椰菜干，南瓜干，菊花，枸杞子，胡萝卜（0.1%），紫薯干（0.1%），山药（0.1%），山楂（0.1%），绿茶粒', url: 'http://www.naturebridge.cn/product/detail/145.html', score: 81, grade: 'A', reliability: 'ok', coverage: 100  },
    { name: '比瑞吉 比瑞吉无谷草本全价成年期猫粮（肾脏） 添加菟丝子', species: '猫', price: null,
      ingredients: '鸡肉粉，鲣鱼粉，甘薯干，马铃薯干，豌豆，鸭油，啤酒酵母粉，甜菜粕颗粒，鸡蛋黄粉 （2.0%） ，鲑鱼油 （1.0%） ，冻干鸡肉（0.7%），黄芪，茯苓（0.24%），菟丝子（0.1%），车前子（0.1%）,白术，番茄干，蔓越莓干，南瓜，紫薯干（0.1%），胡萝卜粒（0.1%）', url: 'http://www.naturebridge.cn/product/detail/122.html', score: 86, grade: 'A', reliability: 'ok', coverage: 100  },
    { name: '比瑞吉 比瑞吉无谷草本全价成年期猫粮（体重管理）', species: '猫', price: null,
      ingredients: '鸡肉粉，鲣鱼粉，甘薯干，马铃薯干，豌豆，鸭油，啤酒酵母粉，甜菜粕颗粒，鸡蛋黄粉，冻干鸡肉（0.7%），苜蓿草颗粒，茯苓，薏苡仁，番茄干，黄瓜干、亚麻籽（0.1%）、荷叶（0.1%），山楂（0.1%），南瓜，紫薯干（0.1%），胡萝卜粒（0.1%）', url: 'http://www.naturebridge.cn/product/detail/123.html', score: 81, grade: 'A', reliability: 'ok', coverage: 100  },
    { name: '比瑞吉 比瑞吉无谷草本全价成年期猫粮（毛球管理）', species: '猫', price: null,
      ingredients: '鸡肉粉，鲣鱼粉，甘薯干，马铃薯干，豌豆，鸭油，，啤酒酵母粉，甜菜粕颗粒，鸡蛋黄粉，苜蓿草颗粒(2%)，冻干鸡肉（0.7%），海藻粒，茯苓，薏苡仁，燕麦草，香蕉干，山楂（0.1%），亚麻籽（0.1%），车前子（0.1%），荷叶（0.1%），南瓜，紫薯干（0.1%），胡萝卜粒（0.1%）', url: 'http://www.naturebridge.cn/product/detail/124.html', score: 81, grade: 'A', reliability: 'ok', coverage: 96  },
    { name: '比瑞吉 比瑞吉无谷草本全价成年期猫粮（泌尿道） 添加车前子', species: '猫', price: null,
      ingredients: '鸡肉粉，鲣鱼粉，甘薯干，马铃薯干，豌豆，鸭油，啤酒酵母粉，甜菜粕颗粒，鸡蛋黄粉，鲑鱼油（1.0%），冻干鸡肉（0.7%），牛油果干（0.1%），茯苓，枸杞子，番茄干,薏苡仁（0.1%），亚麻籽（0.1%），南瓜，紫薯干（0.1%），胡萝卜粒（0.1%）', url: 'http://www.naturebridge.cn/product/detail/125.html', score: 86, grade: 'A', reliability: 'ok', coverage: 100  },
    { name: '比瑞吉 比瑞吉无谷草本全价猫粮(胃肠道全期) 添加山楂', species: '猫', price: null,
      ingredients: '鸡肉粉，鲣鱼粉，甘薯干，马铃薯干，豌豆，鸭油，啤酒酵母粉，甜菜粕颗粒，鸡蛋黄粉（2.0%），鲑鱼油（1.0%），冻干鸡肉（0.7%），甘草，西兰花干，番茄干，苹果干，山楂（0.1%），山药（0.1%），南瓜，紫薯干（0.1%），胡萝卜粒（0.1%）', url: 'http://www.naturebridge.cn/product/detail/127.html', score: 86, grade: 'A', reliability: 'ok', coverage: 100  },
    { name: '比瑞吉 比瑞吉无谷草本全价猫粮（挑嘴全期）', species: '猫', price: null,
      ingredients: '鸡肉粉，鲣鱼粉，甘薯干，马铃薯干，豌豆，鸭油，啤酒酵母粉，甜菜粕颗粒，鸡蛋黄粉，鲑鱼油，冻干鸡肉（0.7%），茯苓，西兰花，番茄干，蔓越莓干，荷叶（0.1%），山楂（0.1%），山药（0.1%），南瓜，紫薯干（0.1%），胡萝卜粒（0.1%）', url: 'http://www.naturebridge.cn/product/detail/128.html', score: 86, grade: 'A', reliability: 'ok', coverage: 100  },
    { name: '比瑞吉 比瑞吉全价犬处方粮 泌尿道', species: '犬', price: null,
      ingredients: '鸡肉粉，大米，鸭油，鸡蛋黄粉，甜菜粕颗粒，胡萝卜粒，花椰菜干，南瓜，茯苓，车前子，泽泻，麦冬', url: 'http://www.naturebridge.cn/product/detail/227.html', score: null, grade: null, reliability: 'unusable', coverage: null  },
    { name: '比瑞吉 比瑞吉俱乐部全价成年期犬粮 添加山药海苔1.6kg', species: '犬', price: null,
      ingredients: '肉类及其制品（鸡肉粉22.0%），玉米，小麦，大米，玉米蛋白粉，鱼粉（4.0%），鸡蛋黄粉，茯苓，山药（0.1%），西兰花干，胡萝卜粒，海苔粒（0.1%）', url: 'http://www.naturebridge.cn/product/detail/280.html', score: 54, grade: 'C', reliability: 'ok', coverage: 100  },
    { name: '比瑞吉 比瑞吉全价幼年期犬粮（奶糕） 适用于怀孕/哺乳期母犬10kg', species: '犬', price: null,
      ingredients: '鸡肉粉（30.0%），玉米，小麦，鸭油，大米，玉米蛋白粉，鱼粉（4.0%），鸡蛋黄粉（2.0%），茯苓，山药（0.1%），西兰花干，胡萝卜粒，海苔粒 相关产品推荐 比瑞吉经典全价幼年期猫粮(奶糕) 比瑞吉经典全价幼年期犬粮(奶糕) 会员积分福利商城 获取“比特币” 抖音官方账号 Naturebridge 小红书 938794424 官方微信 Naturebridge 产品家族 新养宠指南 品牌故事 品牌信任', url: 'http://www.naturebridge.cn/product/detail/278.html', score: 63, grade: 'C', reliability: 'low', coverage: 67  },
    { name: '比瑞吉 比瑞吉全价幼年期猫粮（奶糕） 适用于怀孕/哺乳期母猫1.5kg', species: '猫', price: null,
      ingredients: '鸡肉粉，玉米，鸭肉粉，鸭油，小麦，玉米蛋白粉，啤酒酵母粉，甜菜粕颗粒，鸡水解粉，鲑鱼油（1.0%），枸杞子（0.1%），胡萝卜粒，车前子，菊苣根粉（0.1%），全脂羊奶粉（0.1%），丝兰粉', url: 'http://www.naturebridge.cn/product/detail/277.html', score: 68, grade: 'B', reliability: 'ok', coverage: 100  },
    { name: '比瑞吉 比瑞吉经典全价幼年期猫粮(奶糕)', species: '猫', price: null,
      ingredients: '鸡肉粉，鸭肉粉，大米，豌豆，鸭油，鲣鱼粉，啤酒酵母粉，糙米，鸡蛋黄粉(1.4%)，海藻粒(1.4%)，鲑鱼油，山药，甘草，胡萝卜粒，西兰花干，蓝莓干，羊奶粉(0.1%)', url: 'http://www.naturebridge.cn/product/detail/41.html', score: 86, grade: 'A', reliability: 'ok', coverage: 100  },
    { name: '比瑞吉 比瑞吉经典全价幼年期犬粮(奶糕)', species: '犬', price: null,
      ingredients: '鸡肉粉，鸭肉粉，大米，豌豆，鸭油，甜菜粕颗粒，鲣鱼粉，鸡蛋黄粉(1.4%)，海藻粒(1.4%)，鲑鱼油，山药，啤酒酵母粉，胡萝卜粒，西兰花干，蓝莓干，羊奶粉(0.1%)', url: 'http://www.naturebridge.cn/product/detail/38.html', score: 86, grade: 'A', reliability: 'ok', coverage: 100  },
    { name: '比瑞吉 比瑞吉经典D315高蛋白无谷中大型全期犬粮11kg', species: '犬', price: null,
      ingredients: '肉类及其制品65.0%（鲜鸡肉35.0%，鸭肉粉21.0%，鸭油9.0%），甘薯干（10.0%），木薯片（9.0%），豌豆（6.0%），水解鱼蛋白粉（2.0%），苜蓿草颗粒（2.0%），冻干蛋黄粒（1.5%），鱼油（来自鳀鱼，1.0%），海苔粒（0.2%），亚麻籽（0.1%），胡萝卜粒（0.1%），西兰花干（0.1%），蓝莓粉（0.1%），葡萄糖胺盐酸盐（ ）', url: 'http://www.naturebridge.cn/product/detail/275.html', score: 91, grade: 'A', reliability: 'ok', coverage: 100  },
    { name: '比瑞吉 比瑞吉经典D30高蛋白无谷小成犬粮1.5kg', species: '犬', price: null,
      ingredients: '肉类及其制品64.0%（鲜鸡肉35.0%，鸭肉粉20.0%，鸭油9.0%），甘薯干（10.0%），木薯片（10.0%），豌豆（6.0%），水解鱼蛋白粉（2.0%），苜蓿草颗粒（2.0%），冻干蛋黄粒（1.5%），鱼油（来自鳀鱼，1.0%），海苔粒（0.2%），亚麻籽（0.1%），胡萝卜粒（0.1%），西兰花干（0.1%），蓝莓粉（0.1%），菊花（0.1%），枸杞子（0.1%）', url: 'http://www.naturebridge.cn/product/detail/274.html', score: 91, grade: 'A', reliability: 'ok', coverage: 100  },
    { name: '比瑞吉 比瑞吉经典D31高蛋白无谷泰迪全期犬粮1.5kg', species: '犬', price: null,
      ingredients: '肉类及其制品65.0%（鲜鸡肉35.0%，鸭肉粉21.0%，鸭油9.0%），甘薯干（10.0%），木薯片（9.0%），豌豆（6.0%），水解鱼蛋白粉（2.0%），苜蓿草颗粒（2.0%），冻干蛋黄粒（1.5%），鱼油（来自鳀鱼，1.0%），海苔粒（0.2%），亚麻籽（0.1%），胡萝卜粒（0.1%），西兰花干（0.1%），蓝莓粉（0.1%），菊花（0.1%），枸杞子（0.1%），全脂羊奶粉（0.1%）', url: 'http://www.naturebridge.cn/product/detail/273.html', score: 91, grade: 'A', reliability: 'ok', coverage: 100  },
    { name: '比瑞吉 比瑞吉经典D34高蛋白无谷奶糕幼犬粮1.5kg', species: '犬', price: null,
      ingredients: '肉类及其制品70.0%（鲜鸡肉35.0%，鸭肉粉25.0%，鸭油10.0%），甘薯干（8.0%），木薯片（8.0%），豌豆（5.0%），水解鱼蛋白粉（2.0%），冻干蛋黄粒（1.5%），鱼油（来自鳀鱼，1.0%），苜蓿草颗粒（1.0%），海苔粒（0.2%），山药（0.1%），亚麻籽（0.1%），胡萝卜粒（0.1%），西兰花干（0.1%），蓝莓粉（0.1%），菊花（0.1%），枸杞子（0.1%），全脂羊奶粉（0.1%）', url: 'http://www.naturebridge.cn/product/detail/272.html', score: 91, grade: 'A', reliability: 'ok', coverage: 100  },
    { name: '比瑞吉 比瑞吉摇摇乐益生菌无谷全价犬粮(全期通用)1.5kg', species: '犬', price: null,
      ingredients: '鲜鸡肉 (26.0%), 鸡肉粉 鲜鸡肉 (26.0%), 鸡肉粉 (16.0%)，鸭肉粉 (15.0%)，鸭油 (12.0%),甘薯干 (12.0%), 木薯片 (12.0%), 水解鱼蛋白粉 (2.0%)，苜蓿草颗粒 (1.0%)，鱼油 ( 来自鳀鱼，1.0%)，海苔粒 (0.2%)，苹果干 (0.1%)，西兰花干 (0.1%)，胡萝下粒 (0.1%)，山药 (0.1%)', url: 'http://www.naturebridge.cn/product/detail/271.html', score: 91, grade: 'A', reliability: 'ok', coverage: 87  },
    { name: '派得 全价成年期犬粮', species: '犬', price: null,
      ingredients: '鸭肉粉、鸡肉粉、大米、玉米、牛肉骨粉、小麦、鸡油、牛油、甜菜粕、宠物饲料复合调味料、蛋粉（2%）、全脂乳粉。添加剂组成：维生素A、维生素E、维生素D3、氯化胆碱、氨基酸锌络合物、氨基酸铁络合物、氯化钠、山梨酸钾、抗氧化剂、硫酸锰、硫酸铜、硫酸锌、酵母硒。', url: 'http://www.xtpaide.com/paide2020/paide-product-vip-da.html', score: 68, grade: 'B', reliability: 'ok', coverage: 100  },
    { name: '派得 全价幼年期、妊娠期、哺乳期犬粮', species: '犬', price: null,
      ingredients: '鸭肉粉、鸡肉粉、大米、玉米、牛肉骨粉、小麦、鸡油、牛油、甜菜粕、宠物饲料复合调味料、蛋粉（2%）、全脂乳粉。添加剂组成：维生素A、维生素E、维生素D3、氯化胆碱、氨基酸锌络合物、氨基酸铁络合物、氯化钠、山梨酸钾、抗氧化剂、硫酸锰、硫酸铜、硫酸锌、酵母硒。', url: 'http://www.xtpaide.com/paide2020/paide-product-vip-dy.html', score: 68, grade: 'B', reliability: 'ok', coverage: 100  },
    { name: '派得 全价贵宾犬粮', species: '犬', price: null,
      ingredients: '玉米、大米、小麦、鸭肉粉、鸡肉粉、牛肉骨粉、鸡油、牛油、甜菜粕、宠物饲料复合调味料、蛋粉（2%）、全脂乳粉。添加剂组成：维生素A、维生素E、维生素D3、氯化胆碱、氨基酸锌络合物、氨基酸铁络合物、山梨酸钾、抗氧化剂、氯化钠、硫酸锰、硫酸铜、硫酸锌、酵母硒。', url: 'http://www.xtpaide.com/paide2020/paide-product-vip-dg.html', score: 33, grade: 'F', reliability: 'ok', coverage: 100  },
    { name: '派得 全价猫粮', species: '猫', price: null,
      ingredients: '鸭肉粉、鸡肉粉、大米、玉米、小麦、鱼粉、牛肉骨粉、鸡油、牛油、甜菜粕、宠物饲料复合调味料、蛋粉（2%）、全脂乳粉、奶酪。添加剂组成：维生素A、牛磺酸、维生素E、维生素D3、氯化胆碱、氨基酸锌络合物、氨基酸铁络合物、氯化钠、山梨酸钾、抗氧化剂、酵母硒、硫酸锌、硫酸锰、硫酸铜。', url: 'http://www.xtpaide.com/paide2020/paide-product-vip-c.html', score: 68, grade: 'B', reliability: 'ok', coverage: 100  },
    { name: '派得 全价成年期犬粮（经典）', species: '犬', price: null,
      ingredients: '玉米、大米、小麦、鸡肉粉、鸭肉粉、牛肉粉、牛肉骨粉、鸡油、牛油、甜菜粕、宠物饲料复合调味料。添加剂组成：维生素A、维生素C、维生素E、维生素D3、氯化胆碱、氨基酸锌络合物、氨基酸铁络合物、氯化钠、山梨酸钾、抗氧化剂、硫酸锰、硫酸铜、硫酸锌。', url: 'http://www.xtpaide.com/paide2020/paide-product-classic-da20.html', score: 33, grade: 'F', reliability: 'ok', coverage: 100  },
    { name: '派得 全价幼年期、妊娠期、哺乳期犬粮（经典）', species: '犬', price: null,
      ingredients: '大米、玉米、小麦、鸡肉粉、鸭肉粉、牛肉粉、牛肉骨粉、鸡油、牛油、甜菜粕、宠物饲料复合调味料。添加剂组成：维生素A、维生素C、维生素E、维生素D3、氯化胆碱、氨基酸锌络合物、氨基酸铁络合物、山梨酸钾、抗氧化剂、氯化钠、硫酸锰、硫酸铜、硫酸锌。', url: 'http://www.xtpaide.com/paide2020/paide-product-classic-dy.html', score: 33, grade: 'F', reliability: 'ok', coverage: 100  },
    { name: '派得 全价幼年期、妊娠期、哺乳期犬粮 奶糕（经典）', species: '犬', price: null,
      ingredients: '玉米、大米、小麦、鸭肉粉、鸡肉粉、牛肉粉、牛肉骨粉、鸡油、牛油、甜菜粕、宠物饲料复合调味料、蛋粉。添加剂组成：维生素A、维生素C、维生素E、维生素D3、硫酸锌、氯化胆碱、氨基酸锌络合物、氨基酸铁络合物、氯化钠、硫酸铜、硫酸锰、山梨酸钾、抗氧化剂。', url: 'http://www.xtpaide.com/paide2020/paide-product-classic-dym.html', score: 33, grade: 'F', reliability: 'ok', coverage: 100  },
    { name: '派得 全价猫粮 牛肉味（经典）', species: '猫', price: null,
      ingredients: '大米、玉米、小麦、牛肉粉、鸭肉粉、鸡肉粉、牛肉骨粉、鸡油、牛油、甜菜粕、宠物饲料复合调味料、奶酪。添加剂组成：维生素A、维生素C、维生素E、维生素D3、氯化胆碱、氨基酸锌络合物、氨基酸铁络合物、氯化钠、山梨酸钾、抗氧化剂、硫酸锰、硫酸铜、硫酸锌、牛磺酸。', url: 'http://www.xtpaide.com/paide2020/paide-product-classic-cb.html', score: 31, grade: 'F', reliability: 'ok', coverage: 100  },
    { name: '派得 全价猫粮 鱼肉味（经典）', species: '猫', price: null,
      ingredients: '大米、玉米、小麦、鸡肉粉、鸭肉粉、牛肉骨粉、鸡油、牛油、甜菜粕、鱼粉、宠物饲料复合调味料、奶酪。添加剂组成：维生素A、维生素C、维生素E、维生素D3、氯化胆碱、氨基酸锌络合物、氨基酸铁络合物、氯化钠、山梨酸钾、抗氧化剂、硫酸锰、硫酸铜、硫酸锌、牛磺酸。', url: 'http://www.xtpaide.com/paide2020/paide-product-classic-cf.html', score: 31, grade: 'F', reliability: 'ok', coverage: 100  },
    { name: '派得 全价幼年期猫粮（经典）', species: '猫', price: null,
      ingredients: '玉米、大米、小麦、鸭肉粉、鸡肉粉、牛肉粉、牛肉骨粉、牛油、鸡油、鱼粉、甜菜粕、宠物饲料复合调味料、奶酪。添加剂组成：维生素A、维生素E、维生素D3、氯化胆碱、氨基酸锌络合物、氨基酸铁络合物、山梨酸钾、抗氧化剂、氯化钠、硫酸锰、硫酸铜、硫酸锌、牛磺酸、酵母硒。', url: 'http://www.xtpaide.com/paide2020/paide-product-classic-cy.html', score: 31, grade: 'F', reliability: 'ok', coverage: 100  },
    { name: '皇仕 皇仕·饭拌侣', species: '猫', price: null,
      ingredients: '牛肉味：冻鸡肉、冻牛脾、冻鸡肝、玉米淀粉、大豆分离蛋白、玉米油、豆油宠物饲料符合调味料。鱼肉味：冻鱼肉、冻鸡肉、冻牛脾、冻鸡肝玉米淀粉、大豆分离蛋白、玉米油豆油、宠物饲料符合调味料。 鸡肉味：冻鸡肉、冻牛脾、冻鸡肝、玉米淀粉、大豆分离蛋白、玉米油、豆油、宠物饲料符合调味料。 每日建议饲喂量：幼猫：1-2包/天、幼犬：1-2包/天成猫：2包/天、成犬：2包/天温馨提示:根据自家爱宠实际情况，酌量增加或减少。 上一个 皇仕三合一猫砂 下一个 皇仕宠物零食猫用罐头 信息发送SAUNDERS WRITE A MESSAGE TO US * 留言内容： 手机： 邮箱： * 验证码： 提交 皇仕宠物零食猫用罐头 品牌: 皇仕 宠物零食种类: 罐头/湿粮包 食品口味: 金枪鱼 金枪鱼+明虾 金枪鱼+鸡肉 混合口味 生产厂家名称: 河北皇仕宠物食品有限公司 MORE  皇仕·饭拌侣 品牌: 皇仕·饭拌侣 宠物零食种类: 罐头/湿粮包 食品口味: 三文鱼/牛肉/鸡肉 生产厂家名称: 河北皇仕宠物食品有限公司 MORE  皇仕三合一猫砂 品牌: 皇仕 香味: 原味 重量: ～', score: null, grade: null, reliability: 'unusable', coverage: null  },
    { name: '皇仕 迈蒂全价宠物食品猫粮', species: '猫', price: null,
      ingredients: '鸭肉粉（20%）、玉米、大米、小麦、牛肉粉、玉米蛋白粉、鱼粉（6%）、牛肉骨粉、牛油、鸡油、甜菜粕（4%）、鸡肉粉、宠物饲料复合调味料、蛋黄粉（0.3%）、丝兰粉。添加剂组成：维生素A、维生素C、维生素E、维生素D3、硫酸锌、氯化胆碱、氨基酸铁络合物、氨基酸锌络合物、硫酸锰、硫酸铜、氯化钠、牛磺酸。', score: 56, grade: 'C', reliability: 'ok', coverage: 100  },
    { name: '皇仕 迈蒂全价幼年期犬粮', species: '犬', price: null,
      ingredients: '鸡肉粉（20%）、玉米、大米、小麦、牛肉粉（8%）、玉米蛋白粉、鸡油、牛肉骨粉（4%）、鸭肉粉、甜菜粕（4%）、宠物饲料复合调味料、蛋黄粉（0.1%）、丝兰粉。添加剂组成：维生素A、维生素C、维生素E、维生素D3、硫酸锌、氯化胆碱、氨基酸铁络合物、氨基酸锌络合物、硫酸锰、硫酸铜、氯化钠。', score: 58, grade: 'C', reliability: 'ok', coverage: 100  },
    { name: '皇仕 迈蒂全价成年期犬粮', species: '犬', price: null,
      ingredients: '鸡肉粉（20%）、玉米、大米、小麦、牛肉粉（8%）、玉米蛋白粉、鸡油、牛肉骨粉（4%）、鸭肉粉、甜菜粕（4%）、宠物饲料复合调味料、蛋黄粉（0.1%）、丝兰粉。添加剂组成：维生素A、维生素C、维生素E、维生素D3、硫酸锌、氯化胆碱、氨基酸铁络合物、氨基酸锌络合物、硫酸锰、硫酸铜、氯化钠。', score: 58, grade: 'C', reliability: 'ok', coverage: 100  },
    { name: '皇仕 迈蒂全价幼年期猫粮', species: '猫', price: null,
      ingredients: '鸭肉粉（20%）、玉米、大米、小麦、玉米蛋白粉、鱼粉（三文鱼6%、金枪鱼、鳕鱼）、牛油、鸡油、牛肉骨粉、牛肉粉（4%）、甜菜粕（4%）、鸡肉粉、宠物饲料复合调味料、蛋黄粉（0.5%）、全脂羊乳粉（0.5%）、海藻粉（0.1%）、丝兰粉。添加剂组成：牛磺酸、维生素A、维生素D3、维生素E、氯化胆碱、酵母硒、氨基酸铁络合物、氨基酸锌络合物、果寡糖、氯化钠、硫酸锌、硫酸铜、硫酸锰。', score: 46, grade: 'D', reliability: 'ok', coverage: 100  },
    { name: '皇仕 凯锐·丛林盛宴全价幼年期猫粮', species: '猫', price: null,
      ingredients: '鸭肉粉（20%）、玉米、大米、小麦、玉米蛋白粉、鱼粉（鲣鱼6%、金枪鱼、鳕鱼）、牛油、鸡油、牛肉骨粉、牛肉粉（4%）、甜菜粕（4%）、鸡肉粉、宠物饲料复合调味料、蛋黄粉（0.5%）、奶酪粉（0.5%）、海藻粉（0.1%）、丝兰粉。添加剂组成：牛磺酸、维生素A、维生素D3、维生素E、氯化胆碱、酵母硒、氨基酸铁络合物、氨基酸锌络合物、氯化钠、硫酸锌、硫酸铜、硫酸锰。', score: 45, grade: 'D', reliability: 'ok', coverage: 100  },
    { name: '皇仕 凯锐·丛林盛宴全价猫粮', species: '猫', price: null,
      ingredients: '鸭肉粉（20%）、玉米、大米、小麦、牛肉粉、玉米蛋白粉、鱼粉（6%）、牛肉骨粉、牛油、鸡油、甜菜粕（4%）、鸡肉粉、宠物饲料复合调味料、蛋黄粉（0.3%）、丝兰粉。添加剂组成：维生素A、维生素C、维生素E、维生素D3、硫酸锌、氯化胆碱、氨基酸铁络合物、氨基酸锌络合物、硫酸锰、硫酸铜、氯化钠、牛磺酸。', score: 56, grade: 'C', reliability: 'ok', coverage: 100  },
    { name: '皇仕 凯锐·丛林盛宴全价幼犬粮', species: '犬', price: null,
      ingredients: '鸡肉粉（20%）、玉米、大米、小麦、牛肉粉（8%）、玉米蛋白粉、牛肉骨粉、鸡油、甜菜粕（4%）、鸭肉粉、宠物饲料复合调味料、蛋黄粉（0.1%）、丝兰粉。添加剂组成：维生素A、维生素E、维生素D3、硫酸锌、氯化胆碱、氨基酸铁络合物、氨基酸锌络合物、氯化钠、硫酸锰、硫酸铜。', score: 58, grade: 'C', reliability: 'ok', coverage: 100  },
    { name: '皇仕 凯锐·丛林盛宴全价成犬粮', species: '犬', price: null,
      ingredients: '鸡肉粉（20%）、玉米、大米、小麦、牛肉粉（8%）、玉米蛋白粉、鸡油、牛肉骨粉（4%）、鸭肉粉、甜菜粕（4%）、宠物饲料复合调味料、蛋黄粉（0.1%）、丝兰粉。添加剂组成：维生素A、维生素C、维生素E、维生素D3、硫酸锌、氯化胆碱、氨基酸铁络合物、氨基酸锌络合物、硫酸锰、硫酸铜、氯化钠。', score: 58, grade: 'C', reliability: 'ok', coverage: 100  },
    { name: '皇仕 斑队长全价宠物食品成犬粮', species: '犬', price: null,
      ingredients: '牛肉骨粉、鸡肉粉、小麦、甜菜粕、玉米蛋白粉、鸡油、玉米、大米、磷酸氢钙、赖氨酸、维生素A、维生素C、天然维生素E、硫酸锌 严选牛肉：丰富蛋白低脂肪，补钙、增肌、健骨，助力生长发育。新鲜果蔬：富含微量元素矿物质，促使肠道消化、吸收，舒缓口臭、便臭。适口颗粒量身设计：心形小颗粒，酥脆易消化，补钙固齿，每—颗都是爱你的形状。 上一个 没有了 下一个 斑队长全价宠物食品犬粮（通用） 信息发送SAUNDERS WRITE A MESSAGE TO US * 留言内容： 手机： 邮箱： * 验证码： 提交 斑队长全价宠物食品猫粮 品牌: 斑队长 产品名称: 斑队长全价宠物食品猫粮', score: 51, grade: 'C', reliability: 'unusable', coverage: 46  },
    { name: '皇仕 斑队长全价宠物食品犬粮（通用）', species: '犬', price: null,
      ingredients: '牛肉骨粉、鸡肉粉、小麦、甜菜粕、玉米蛋白粉、鸡油、玉米、大米、磷酸氢钙、赖氨酸、维生素A、维生素C、天然维生素E、硫酸锌 添加牛肉强筋健骨：甄选新鲜牛肉，含丰富蛋白质与脂肪增肌壮骨添加果蔬靓毛明眸：富含丰富的维生素A、Ω-3， 顺毛亮毛眼无泪痕 上一个 斑队长全价宠物食品成犬粮 下一个 斑队长三合一混合猫砂 信息发送SAUNDERS WRITE A MESSAGE TO US * 留言内容： 手机： 邮箱： * 验证码： 提交 斑队长全价宠物食品猫粮 品牌: 斑队长 产品名称: 斑队长全价宠物食品猫粮', score: 51, grade: 'C', reliability: 'unusable', coverage: 50  },
    { name: '皇仕 斑队长全价宠物食品犬粮', species: '犬', price: null,
      ingredients: '玉米、鸡肉粉、鸭肉粉、玉米蛋白粉、牛肉骨粉、小麦、大米、鸡油、甜菜粕、宠物饲料复合调味料。添加剂组成：磷酸氢钙、氯化胆碱、丝兰提取物、赖氨酸、维生素A、维生素D、维生素E、氨基酸锌络合物、氨基酸铁络合物、酵母硒、乳酸钙、硫酸铜、硫酸锰、硫酸锌等。 将新鲜肉肉放在-38°℃的真空环境下急冻，升华其中水分，直至干燥。冻干工艺保留了原料中的', score: 28, grade: 'F', reliability: 'ok', coverage: 89  },
    { name: '皇仕 斑队长全价宠物食品猫粮', species: '猫', price: null,
      ingredients: '牛肉骨粉、鸡肉粉、小麦、甜菜粕、玉米蛋白粉、鸡油、玉米、大米、磷酸氢钙、赖氨酸、维生素A、维生素C天然维生素E、硫酸锌 将新鲜肉肉放在-38°℃的真空环境下急冻,升华其中水分，直至干燥。冻干工艺保留了原料中的营养成分,杀灭可能存在的微生物细菌，真正做到美味健康。添加深海鱼油，靓丽毛发滋润发根，添加2.7%深海鱼油，以2- 成猫—天建议饲养量 计算折合 (约一泵量)，达到液态鱼油保健品的建议摄入量—粒冻干=5倍鲜肉,有冻干生活好滋味,轻盈的一份冻干颗粒，由5倍肉浓缩而来。冻干双拼粮,进食无腹担,适合猫咪梅花立体小颗粒，加鸡肉冻干，好吃美味，喂食更放心。 上一个 斑队长全价宠物食品犬粮 下一个 没有了 信息发送SAUNDERS WRITE A MESSAGE TO US * 留言内容： 手机： 邮箱： * 验证码： 提交 斑队长全价宠物食品猫粮 品牌: 斑队长 产品名称: 斑队长全价宠物食品猫粮', score: null, grade: null, reliability: 'unusable', coverage: null  },
    { name: '皇仕 欧悦·大厨驾到全价幼年期猫粮', species: '猫', price: null,
      ingredients: '鸭肉粉（20%）、玉米、大米、小麦、玉米蛋白粉、鱼粉（三文鱼6%、金枪鱼、鳕鱼）、牛油、鸡油、牛肉骨粉、牛肉粉（4%）、甜菜粕（4%）、鸡肉粉、宠物饲料复合调味料、蛋黄粉（0.5%）、全脂羊乳粉（0.5%）、海藻粉（0.1%）、丝兰粉。添加剂组成：牛磺酸、维生素A、维生素D3、维生素E、氯化胆碱、酵母硒、氨基酸铁络合物、氨基酸锌络合物、氯化钠、硫酸锌、硫酸铜、硫酸锰。', score: 45, grade: 'D', reliability: 'ok', coverage: 100  },
    { name: '皇仕 凯锐全价宠物食品幼犬粮', species: '犬', price: null,
      ingredients: '鸡肉粉(20%)、玉米、大米、小麦、牛肉粉(8%)、玉米蛋白粉、牛肉骨粉、鸡油、甜菜粕(4%)、鸭肉粉、宠物饲料复合调味料、蛋黄粉（0.1%)、丝兰粉。', score: 55, grade: 'C', reliability: 'ok', coverage: 100  },
    { name: '皇仕 欧悦全价猫咪专用粮', species: '猫', price: null,
      ingredients: '鸡肉粉（23%）、鸭肉粉、玉米、大米、小麦、鱼粉（沙丁鱼7%）、牛肉粉、牛肉骨粉、牛油、鸡油、蛋黄粉（5%）、甜菜粕（4%）、宠物饲料复合调味料、全脂羊乳粉、奶酪、车前子（0.5%）、燕麦、蔓越莓粉、丝兰粉。添加剂组成：牛磺酸、维生素A、维生素D3、维生素E、酵母硒、硫酸锌、氯化胆碱、氨基酸铁络合物、氨基酸锌络合物、硫酸锰、硫酸铜、氯化钠。', score: 56, grade: 'C', reliability: 'ok', coverage: 100  },
    { name: '皇仕 欧悦全价幼年期犬粮', species: '犬', price: null,
      ingredients: '鲜鸡肉（28%）、玉米、糙米、全小麦粉、鸭肉粉、鸡肉粉、鸡油、牛油、鲜牛肉（3%）、蛋黄粉（3%）、紫薯、牛肉骨粉、甜菜、宠物饲料复合调味料、谷朊粉、脱水牛肉、脱水鸡肉、脱水鸭肉、全脂羊乳粉、冻牛骨髓（0.5%）、螺旋藻粉、蔓越莓粉、丝兰粉。添加剂组成：维生素A、维生素D3、维生素E、酵母硒、硫酸锌、氯化胆碱、氨基酸锌络合物、氨基酸铁络合物、硫酸锰、硫酸铜、氯化钠。', score: 66, grade: 'B', reliability: 'ok', coverage: 97  },
    { name: '皇仕 欧悦全价成年期犬粮', species: '犬', price: null,
      ingredients: '鲜鸡肉（28%）、玉米、全小麦粉、糙米、鸡肉粉、鸭肉粉、鸡油、牛油、鲜鸭肉（3%）、鲜牛肉（3%）、燕麦、牛肉骨粉、蛋黄粉、甜菜、宠物饲料复合调味料、冻牛骨、冻鸡骨、椰子油（0.5%）、酵母水解物、鸡水解粉、鸭水解粉、蔓越莓、丝兰粉。添加剂组成：维生素A、维生素D3、维生素E、氯化胆碱、酵母硒、氨基酸铁络合物、氨基酸锌络合物、硫酸铜、硫酸锰、硫酸锌、氯化钠。', score: 59, grade: 'C', reliability: 'ok', coverage: 97  },
    { name: '科盛 趣友 全价成犬犬粮（中大型犬专用）', species: '犬', price: 10.6, priceSource: 'tmall-2026-10-18: 2.5kg装¥53.10常卖价折算',
      ingredients: '新鲜鸡肉70%、红薯颗粒、酶解鸡肝2%、亚麻籽、深海鱼油0.5%、蓝莓、西兰花、鸡蛋0.5%。添加剂组成：硫酸软骨素（关节呵护）、天然类固醇萨洒皂角苷(源自丝兰)、甘露寡糖（MOS益生元）、果寡糖（FOS益生元）、维生素（A、B1、B2、B6、B12、D3、E）、烟酰胺、D-泛酸钙、D-生物素、叶酸、氯化胆碱、微量元素（蛋氨酸锌螯合物、甘氨酸铁螯合物、蛋氨酸铜螯合物、酵母硒）、磷酸氢钙、氯化钾、L-赖氨酸、DL-蛋氨酸、迷迭香提取物', url: 'https://www.ksfeed.com/proDetail/58.html', score: 97, grade: 'A', reliability: 'ok', coverage: 97  },
    { name: '科盛 趣友 全价成犬犬粮（小型犬专用）', species: '犬', price: 11.7, priceSource: 'tmall-2026-10-18: 1.5kg装¥35.10常卖价折算',
      ingredients: '新鲜鸡肉71%、红薯颗粒、酶解鸡肝2%、亚麻籽、深海鱼油0.5%、蓝莓、西兰花、鸡蛋0.5%。添加剂组成：天然类固醇萨洒皂角苷(源自丝兰)、甘露寡糖（MOS益生元）、果寡糖（FOS益生元）、维生素（A、B1、B2、B6、B12、D3、E）、烟酰胺、D-泛酸钙、D-生物素、叶酸、氯化胆碱、微量元素（蛋氨酸锌螯合物、甘氨酸铁螯合物、蛋氨酸铜螯合物、酵母硒）、磷酸氢钙、氯化钾、L-赖氨酸、DL-蛋氨酸、迷迭香提取物', url: 'https://www.ksfeed.com/proDetail/56.html', score: 97, grade: 'A', reliability: 'ok', coverage: 100  },
    { name: '科盛 趣友 K40全价全期无谷猫粮（线下专供款）', species: '猫', price: null,
      ingredients: '冻鸡肉(部分酶解)44%、鸡肉粉(特级)15%、冻鳀鱼13%、冻鳕鱼6.5%、红薯颗粒、木薯粉、鸡油3.5%、冻金枪鱼2.5%、甜菜粕(天然益生元)、啤酒酵母粉、豌豆、鸡肝粉1%、深海鱼油1%、南瓜、蔓越莓干、胡萝卜、苹果粒、芹菜、车前子。添加剂组成：果寡糖(F0S益生元)、枯草芽孢杆菌(益生菌)、牛磺酸、天然类固醇萨洒皂角苷(源自丝兰)、维生素及类维生素(A、B1、B2、B6、B12、D3、dl-α-生育酚乙酸酯、烟酰胺、D-泛酸钙、D-生物素、叶酸、氯化胆碱)、微量元素(蛋氨酸锌螯合物、甘氨酸铁螯合物、蛋氨酸铜螯合物、酵母硒、硫酸锰)、柠檬酸、磷酸氢钙、氯化钾、L-赖氨酸、DL-蛋氨酸、迷迭香提取物', url: 'https://www.ksfeed.com/proDetail/62.html', score: 98, grade: 'A', reliability: 'ok', coverage: 96  },
    { name: '科盛 趣友 K33全价全期无谷犬粮（线下专供款）', species: '犬', price: 13.7, priceSource: 'tmall-2026-10-18: 10kg装¥273.10常卖价折算',
      ingredients: '冻鸡肉45%、鸡肉粉(部分酶解)10%、红薯颗粒、冻鳕鱼7.5%、冻牛肉7%、木薯粉、豌豆、鸡油3%、酶解鸡肝3%、马铃薯粉、亚麻籽(含α-亚麻酸)、甜菜粕(天然益生元)、深海鱼油0.5%、蔓越莓干、蓝莓、菠菜、南瓜、葡萄糖胺盐酸盐。添加剂组成：天然叶黄素(源自万寿菊)、果寡糖(FOS益生元)、甘露寡糖(MOS益生元)、硫酸软骨素、天然类固醇萨洒皂角苷(源自丝兰)、维生素(A、B1、B2、B6、B12、D3、E)、烟酰胺、D-泛酸钙、D-生物素、叶酸、氯化胆碱、微量元素(蛋氨酸锌螯合物、甘氨酸铁螯合物、蛋氨酸铜螯合物、酵母硒)、磷酸氢钙、氯化钾、L-赖氨酸、DL-蛋氨酸、迷迭香提取物', url: 'https://www.ksfeed.com/proDetail/63.html', score: 97, grade: 'A', reliability: 'ok', coverage: 100  },
    { name: '科盛 它核 全价无谷猫粮（红标·双拼三文鱼冻干）', species: '猫', price: null,
      ingredients: '冻鸡肉20%、冻金枪鱼15%(EPA与DHA的天然来源)、三文鱼粉12%、木薯粉、红薯颗粒、豌豆、冻牛肉6%、冻鸡肝(部分酶解)5%、鸡油4%、牛肉骨粉4%、冻干三文鱼 3%、甜菜粕、啤酒酵母粉(富含膳食纤维)、鱼油(富含OMEGA-3)1%、蛋粉0.6%、番茄粉、胡萝卜粉、菠菜粉、丝兰粉。添加剂组成：维生素及类维生素(A，B1，B2，B6，B12，D3，dl-α-生育酚乙酸酯、K3、烟酰胺、D-泛酸钙、D-生物素、叶酸、氯化胆碱)、微量元素(蛋氨酸锌螯合物、甘氨酸铁螯合物、蛋氨酸铜螯合物、酵母硒、硫酸锰)、牛磺酸、柠檬酸、磷酸氢钙、氯化钾、L-赖氨酸、DL-蛋氨酸、果寡糖(FOS)、迷迭香提取物', url: 'https://www.ksfeed.com/proDetail/66.html', score: 99, grade: 'A', reliability: 'ok', coverage: 100  },
    { name: '科盛 它核 全价无谷猫粮（棕标·双拼鸡肉冻干）', species: '猫', price: null,
      ingredients: '冻鸡肉20%、冻金枪鱼15%(EPA与DHA的天然来源)、三文鱼粉12%、木薯粉、红薯颗粒、豌豆、冻牛肉6%、冻鸡肝(部分酶解)5%、鸡油4%、牛肉骨粉4%、冻干鸡肉 3%、甜菜粕、啤酒酵母粉(富含膳食纤维)、鱼油(富含OMEGA-3)1%、蛋粉0.6%、番茄粉、胡萝卜粉、菠菜粉、丝兰粉。添加剂组成：维生素及类维生素(A，B1，B2，B6，B12，D3，dl-α-生育酚乙酸酯、K3、烟酰胺、D-泛酸钙、D-生物素、叶酸、氯化胆碱)、微量元素(蛋氨酸锌螯合物、甘氨酸铁螯合物、蛋氨酸铜螯合物、酵母硒、硫酸锰)、牛磺酸、柠檬酸、磷酸氢钙、氯化钾、L-赖氨酸、DL-蛋氨酸、果寡糖(FOS)、迷迭香提取物', url: 'https://www.ksfeed.com/proDetail/65.html', score: 99, grade: 'A', reliability: 'ok', coverage: 100  },
    { name: '科盛 它核 全价无谷猫粮（经典款）', species: '猫', price: null,
      ingredients: '冻鸡肉20%、冻金枪鱼15%(EPA与DHA的天然来源)、三文鱼粉12%、木薯粉、红薯颗粒、豌豆、冻牛肉6%、冻鸡肝(部分酶解)5%、鸡油4%、牛肉骨粉4%、甜菜粕、啤酒酵母粉(富含膳食纤维)、鱼油(富含OMEGA-3)1%、蛋粉0.6%、番茄粉、胡萝卜粉、菠菜粉、丝兰粉。添加剂组成：维生素及类维生素(A，B1，B2，B6，B12，D3，dl-α-生育酚乙酸酯、K3、烟酰胺、D-泛酸钙、D-生物素、叶酸、氯化胆碱)、微量元素(蛋氨酸锌螯合物、甘氨酸铁螯合物、蛋氨酸铜螯合物、酵母硒、硫酸锰)、牛磺酸、柠檬酸、磷酸氢钙、氯化钾、L-赖氨酸、DL-蛋氨酸、果寡糖(FOS)、迷迭香提取物', url: 'https://www.ksfeed.com/proDetail/64.html', score: 99, grade: 'A', reliability: 'ok', coverage: 100  },
    { name: '科盛 它核 全价无谷猫粮（蓝标·三拼鳕鱼蛋黄冻干）', species: '猫', price: null,
      ingredients: '冻鸡肉20%、冻金枪鱼15%(EPA与DHA的天然来源)、三文鱼粉12%、木薯粉、红薯颗粒、豌豆、冻牛肉6%、冻鸡肝(部分酶解)5%、鸡油4%、牛肉骨粉4%、冻干鳕鱼 3%、冻干蛋黄 2%、甜菜粕、啤酒酵母粉(富含膳食纤维)、鱼油(富含OMEGA-3)1%、蛋粉0.6%、番茄粉、胡萝卜粉、菠菜粉、丝兰粉。添加剂组成：维生素及类维生素(A，B1，B2，B6，B12，D3，dl-α-生育酚乙酸酯、K3、烟酰胺、D-泛酸钙、D-生物素、叶酸、氯化胆碱)、微量元素(蛋氨酸锌螯合物、甘氨酸铁螯合物、蛋氨酸铜螯合物、酵母硒、硫酸锰)、牛磺酸、柠檬酸、磷酸氢钙、氯化钾、L-赖氨酸、DL-蛋氨酸、果寡糖(FOS)、迷迭香提取物', url: 'https://www.ksfeed.com/proDetail/67.html', score: 99, grade: 'A', reliability: 'ok', coverage: 100  },
    { name: '科盛 它核 全价无谷猫粮（黑金标·四拼鸡肉蛋黄鸡肝粒）', species: '猫', price: null,
      ingredients: '冻鸡肉20%、冻金枪鱼15%(EPA与DHA的天然来源)、三文鱼粉12%、木薯粉、红薯颗粒、豌豆、冻牛肉6%、冻鸡肝(部分酶解)5%、鸡油4%、牛肉骨粉4%、冻干鸡肉 3%、甜菜粕、啤酒酵母粉(富含膳食纤维)、鸡肝粒 1%、冻干蛋黄 1%、鱼油(富含OMEGA-3)1%、蛋粉0.6%、番茄粉、胡萝卜粉、菠菜粉、丝兰粉。添加剂组成：维生素及类维生素(A，B1，B2，B6，B12，D3，dl-α-生育酚乙酸酯、K3、烟酰胺、D-泛酸钙、D-生物素、叶酸、氯化胆碱)、微量元素(蛋氨酸锌螯合物、甘氨酸铁螯合物、蛋氨酸铜螯合物、酵母硒、硫酸锰)、牛磺酸、柠檬酸、磷酸氢钙、氯化钾、L-赖氨酸、DL-蛋氨酸、果寡糖(FOS)、迷迭香提取物', url: 'https://www.ksfeed.com/proDetail/69.html', score: 99, grade: 'A', reliability: 'ok', coverage: 100  },
    { name: '科盛 它核 全价无谷猫粮（金标·三拼生骨肉鸡肝粒）', species: '猫', price: null,
      ingredients: '冻鸡肉20%、冻金枪鱼15%(EPA与DHA的天然来源)、三文鱼粉12%、木薯粉、红薯颗粒、豌豆、冻牛肉6%、冻鸡肝(部分酶解)5%、鸡油4%、牛肉骨粉4%、生骨肉冻干 3%、鸡肝粒 2%、甜菜粕、啤酒酵母粉(富含膳食纤维)、鱼油(富含OMEGA-3)1%、蛋粉0.6%、番茄粉、胡萝卜粉、菠菜粉、丝兰粉。添加剂组成：维生素及类维生素(A，B1，B2，B6，B12，D3，dl-α-生育酚乙酸酯、K3、烟酰胺、D-泛酸钙、D-生物素、叶酸、氯化胆碱)、微量元素(蛋氨酸锌螯合物、甘氨酸铁螯合物、蛋氨酸铜螯合物、酵母硒、硫酸锰)、牛磺酸、柠檬酸、磷酸氢钙、氯化钾、L-赖氨酸、DL-蛋氨酸、果寡糖(FOS)、迷迭香提取物', url: 'https://www.ksfeed.com/proDetail/68.html', score: 99, grade: 'A', reliability: 'ok', coverage: 100  },
    { name: '科盛 它核 全价全期犬粮（蓝标·双拼鸭肉冻干）', species: '犬', price: null,
      ingredients: '冻牛肉15%、冻鸡肉12%、鸡肉粉10%、豌豆、糙米、燕麦、红薯干、金枪鱼粉8%、冻鸡肝(部分酶解)5%、鸡油4%、冻干鸭肉 3%、牛肉骨粉3%、木薯粉、鸡肝脏粉1%、海带粉、胡萝卜粉、亚麻籽、啤酒酵母粉(富含膳食纤维)、奶酪0.5%、南瓜粉、番茄粉、丝兰粉。添加剂组成：维生素及类维生素(A、B1、B2、B6、B12、D3、E、K3、烟酰胺、D-泛酸钙、D-生物素、叶酸、氯化胆碱)、微量元素(蛋氨酸锌螯合物、甘氨酸铁螯合物、甘氨酸铜螯合物、酵母硒)、迷迭香提取物', url: 'https://www.ksfeed.com/proDetail/72.html', score: 91, grade: 'A', reliability: 'ok', coverage: 100  },
    { name: '科盛 它核 全价无谷猫粮（添加2％鸡肉冻干）', species: '猫', price: null,
      ingredients: '冻鲜鸡肉56%、脱水鸡肉10%、木薯淀粉、鸡油5%、红薯干、冻三文鱼4%、鸡肉冻干 2%、冻鸡肝(部分酶解)2%、鲜鸡蛋1%、苜蓿草颗粒、三文鱼油(源自智利)1%、鸡肝粉1%、丝兰粉。添加剂组成：果寡糖(FOS益生元)、牛磺酸(亮眼护心)、维生素及类维生素(A、B1、B2、B6、B12、D3、dl-α-生育酚乙酸酯、K3、烟酰胺、D-泛酸钙、D-生物素、叶酸、氯化胆碱)、微量元素(蛋氨酸锌螯合物、甘氨酸铁螯合物、甘氨酸铜螯合物、酵母硒、碘酸钙)、磷酸氢钙、氯化钠、氯化钾、L-赖氨酸、DL-蛋氨酸、迷迭香提取物', url: 'https://www.ksfeed.com/proDetail/70.html', score: 99, grade: 'A', reliability: 'ok', coverage: 95  },
    { name: '科盛 它核 全价全期犬粮（经典款）', species: '犬', price: null,
      ingredients: '冻牛肉15%、冻鸡肉12%、鸡肉粉10%、豌豆、糙米、燕麦、红薯干、金枪鱼粉8%、冻鸡肝(部分酶解)5%、鸡油4%、牛肉骨粉3%、木薯粉、鸡肝脏粉1%、海带粉、胡萝卜粉、亚麻籽、啤酒酵母粉(富含膳食纤维)、奶酪0.5%、南瓜粉、番茄粉、丝兰粉。添加剂组成：维生素及类维生素(A、B1、B2、B6、B12、D3、E、K3、烟酰胺、D-泛酸钙、D-生物素、叶酸、氯化胆碱)、微量元素(蛋氨酸锌螯合物、甘氨酸铁螯合物、甘氨酸铜螯合物、酵母硒)、迷迭香提取物', url: 'https://www.ksfeed.com/proDetail/71.html', score: 91, grade: 'A', reliability: 'ok', coverage: 100  },
    { name: '科盛 它核 全价全期犬粮（金标·四拼鸡肉鸡肝蛋黄冻干）', species: '犬', price: null,
      ingredients: '冻牛肉15%、冻鸡肉12%、鸡肉粉10%、豌豆、糙米、燕麦、红薯干、金枪鱼粉8%、冻鸡肝(部分酶解)5%、鸡油4%、冻干鸡肉 3%、牛肉骨粉3%、木薯粉、鸡肝粒 1%、冻干蛋黄 1%、鸡肝脏粉1%、海带粉、胡萝卜粉、亚麻籽、啤酒酵母粉(富含膳食纤维)、奶酪0.5%、南瓜粉、番茄粉、丝兰粉。添加剂组成：维生素及类维生素(A、B1、B2、B6、B12、D3、E、K3、烟酰胺、D-泛酸钙、D-生物素、叶酸、氯化胆碱)、微量元素(蛋氨酸锌螯合物、甘氨酸铁螯合物、甘氨酸铜螯合物、酵母硒)、迷迭香提取物', url: 'https://www.ksfeed.com/proDetail/73.html', score: 91, grade: 'A', reliability: 'ok', coverage: 100  },
    { name: '美兹 大师精选全价鲜肉猫粮', species: '猫', price: null,
      ingredients: '鲜鸡胸肉40%,鲜带骨鸡肉20%、鸡肉粉10%、鲜鸡肝 5%、鲜鸡心 5%、鳕鱼粉 5%、木薯粉、马铃薯粉、鸡油 3%、三文鱼油 2%、纤维素(来自冷杉,1%)、亚麻籽粉、啤酒酵母粉、蓝莓0.2%、石榴 0.2%、苹果 0.2%、沙棘果 0.2%、蔓越莓 0.2%、树莓 0.2%、丝兰提取物。添加剂组成：酿酒酵母培养物*(0.3%)、果寡糖(0.2%)、维生素B1、维生素B2、维生素B6、维生素B12、维生素D3、叶酸，dl-a-生育酚、烟酰胺、氯化钠、氯緦轧钓化蛺驼雒驊霹方、D-泛酸钙緘鯎蟎释崴锯蛋白铜、蛋白铁、蛋白锌、蛋白锰碘化钾、亚硒酸钠、:牛磺酸、氯化胆碱、丙酸钙、茶多酚、迷迭香提取物 *酿酒酵母培养物为XPC后生元来源', url: 'https://www.metzpet.com/Products_details/2.html', score: 99, grade: 'A', reliability: 'ok', coverage: 93  },
    { name: '美兹 优活全价猫粮', species: '猫', price: null,
      ingredients: '冻带骨鸡腿肉（26%）、鸡肉粉（26%）、大米、牛油、鸡肝水解粉、鸡油、蔓越莓粉（3%）、蓝莓粉（3%）、啤酒酵母粉、纤维素、甜菜粕颗粒、蛋粉（1%）、奶酪粉（1%）、鳀鱼油（1%）、姜粉（1%）、菠菜粉、西红柿粉、胡萝卜粉、丝兰粉。添加剂组成：果寡糖（0.2%）、磷酸氢钙、氯化钠、氯化钾、DL-蛋氨酸、牛磺酸、氯化胆碱、柠檬酸、L-赖氨酸盐酸盐、丙酸钙、迷迭香提取物、维生素A、维生素D3、dl-α-生育酚、烟酰胺、硫酸锌、维生素B2、D-泛酸钙、硫酸亚铁、维生素B6、硫酸铜、维生素B1、硫酸锰、碘化钾、叶酸、亚硒酸钠、维生素B12', url: 'https://www.metzpet.com/Products_details/6.html', score: 90, grade: 'A', reliability: 'ok', coverage: 98  },
    { name: '美兹 发酵双萃全价猫粮', species: '猫', price: null,
      ingredients: '肉类及其制品（冻鸡肉20%、鸡肉粉20%、鸡水解粉10%、鸡肝水解粉5%、冻鸡肝5%、鸡肉骨粉5%、牛油、冻鸡骨（提供2%肌腱）、鸡油）、马铃薯片、豌豆、鳕鱼粉（7%）、芒草干粉（2%）、鳀鱼鱼油、啤酒酵母粉、甜菜粕颗粒、发酵果蔬渣（0.2%）*、车前子（0.2%）、丝兰粉、姜黄（0.1%） *发酵果蔬渣为菠萝汁、猕猴桃汁、黄瓜汁、芹菜汁、胡萝卜汁、柠檬汁、山楂、生姜经复合乳酸菌纯种发酵制得。添加剂组成：果寡糖（0.2%）、甘露寡糖（0.2%）、氯化钠、柠檬酸、氯化钾、维生素A、维生素D3、dl-α-生育酚、烟酰胺、硫酸锌、维生素B2、D-泛酸钙、丙酸钙、硫酸亚铁、维生素B6、硫酸铜、维生素B1、硫酸锰、碘化钾、叶酸、亚硒酸钠、维生素B12、DL-蛋氨酸、甘氨酸、牛磺酸、迷迭香提取物', url: 'https://www.metzpet.com/Products_details/7.html', score: 92, grade: 'A', reliability: 'ok', coverage: 94  },
    { name: '美兹 鲜又鲜全价鲜肉猫粮', species: '猫', price: null,
      ingredients: '肉类及其制品（鲜鸡肉36%、鸡肉粉、鲜鸡心10%、鲜鸡肝4%、鸡肝水解粉、牛油、鸡油）、鳕鱼粉、马铃薯片、豌豆、亚麻籽、啤酒酵母粉、甜菜粕颗粒、纤维素、羊奶粉（0.5%）、接骨木莓（0.5%）、姬松茸（0.5%）、鲑鱼（鱼籽，0.5%）、丝兰粉。添加剂组成：氯化钠、氯化钾、维生素A、维生素D3、dl-α-生育酚、烟酰胺、硫酸锌、维生素B2、D-泛酸钙、硫酸亚铁、维生素B6、硫酸铜、维生素B1、硫酸锰、碘化钾、叶酸、亚硒酸钠、维生素B12、牛磺酸、氯化胆碱、DL-蛋氨酸、L-赖氨酸盐酸盐、丙酸钙、迷迭香提取物', url: 'https://www.metzpet.com/Products_details/4.html', score: 89, grade: 'A', reliability: 'ok', coverage: 98  },
    { name: '美兹 SUPER冻干全价鲜肉粮', species: '犬', price: null,
      ingredients: '冻鸡胸肉76%、冻鳕鱼10%、冻鸡肝3%、冻蛋黄4%、冻鸭肉3%、浓缩鱼油2%、藻油0.2%。添加剂组成：酿酒酵母培养物、果寡糖、乳铁蛋白（0.1%）、牛磺酸、迷迭香提取物、蛋白铁、蛋白铜、蛋白锌、蛋白锰、酵母硒、碘化钾、碳酸钙、维生素A、维生素B1、维生素B2、烟酸、维生素B6、维生素B12、维生素E、维生素D3、D-泛酸、D-生物素、叶酸、氯化胆碱', url: 'https://www.metzpet.com/Products_details/1296877953456742400.html', score: 96, grade: 'A', reliability: 'ok', coverage: 97  },
    { name: '美兹 醇鲜之旅冻干全价猫粮', species: '猫', price: null,
      ingredients: '鸡肉粉（24%）、大米、冷冻鸡肉（17%）、牛油、鸡油、玉米蛋白、小米（2%）、纤维素、甜菜粕颗粒、冷冻干燥三文鱼（1.2%）、冷冻干燥带骨鸡肉（1.2%）、啤酒酵母、亚麻籽、水解鸡肝粉、大豆油、苹果粉（0.4%）、菠菜粉（0.4%）、南瓜粉（0.4%）、甘蓝粉（0.4%）、紫薯粉（0.4%）、丝兰粉 、三文鱼油（0.15%）、三文鱼骨粉（0.15%）、冷冻干燥鸡心（0.12%）、冷冻干燥鸡肝（0.09%）、冷冻干燥鸡胗（0.09%）。添加剂组成：氯化钾、氯化钠、DL-蛋氨酸、L-赖氨酸、牛磺酸、氯化胆碱、山梨酸钾、柠檬酸、抗氧化剂、维生素D3、维生素E 、维生素K3、维生素B1、维生素B2、维生素B6、维生素B12、D-生物素、DL-泛酸钙、叶酸、烟酸、蛋氨酸锌、蛋氨酸铜、硫酸锰、碘化钾、酵母硒', url: 'https://www.metzpet.com/Products_details/8.html', score: 95, grade: 'A', reliability: 'ok', coverage: 96  },
    { name: '美兹 营养鲜食全价鲜肉猫粮', species: '猫', price: null,
      ingredients: '鲜鸡肉20%、鲜带骨鸡肉15%、鸡肉粉15%、鳕鱼粉10%、马铃薯粉、鲜鸡肝5%牛油4%、鸡油3%、红薯粉、山药粉、大米、南极磷虾粉1.5%、鱼油1.5%、纤维素、甜菜粕颗粒、啤酒酵母粉、亚麻籽1%、胡萝卜粉1%、蓝莓粉1%、番茄1%、菊苣根粉、洋车前子壳粉0.4%、丝兰粉。添加剂组成：天然叶黄素0.1%、果寡糖0.2%、牛磺酸、氯化钾、氯化钠、DL-蛋氨酸,L-赖氨酸盐酸盐、磷酸氢钙、维生素D,、dl-a-生育酚、维生素K,、维生素B,、维生素B,、维生素B,、维生素B.、D-生物素、D-泛酸钙、叶酸、烟酰胺、氯化胆碱、蛋氨酸锌、蛋氨酸铜、硫酸锰、碘化钾、酵母硒、丙酸钙、迷迭香提取物', url: 'https://www.metzpet.com/Products_details/5.html', score: 99, grade: 'A', reliability: 'ok', coverage: 96  },
    { name: '美兹 低温烘焙全价猫粮', species: '猫', price: null,
      ingredients: '冷冻保鲜鹅肉（35%）、冷冻保鲜鸡肉（25%）、冷冻保鲜鸡骨肉（15%）、冷冻保鲜鸡肝（7%）、冷冻保鲜鸡心（7%）、鳕鱼（6%）、山药粉、啤酒酵母粉、纤维素、西红柿、生姜（0.1%）。添加剂组成：酿酒酵母培养物*（0.2%）、氯化钾、果寡糖、牛磺酸、维生素C、氯化胆碱、丙酸钙、迷迭香提取物、维生素D3、dl-α-生育酚、维生素B1、维生素B2、维生素B6、维生素B12、D-生物素、D-泛酸钙、叶酸、烟酰胺、蛋白铜、蛋白锰、蛋白锌、碘化钾、酵母硒', url: 'https://www.metzpet.com/Products_details/9.html', score: 95, grade: 'A', reliability: 'ok', coverage: 91  },
    { name: '美兹 云朵慕斯全价主食猫罐', species: '猫', price: null,
      ingredients: '冻鸡胸肉(33.5%)、冻带骨鸡肉(30%)、水、冻鸡肝(8%)、冻鸡心(7%)、车前子、南瓜粉、山药粉、纤维素。添加剂组成：酿酒酵母代谢物(0.05%)、牛磺酸、维生素E、维生素B,、维生素B,、DL-泛酸钙、烟酰胺、维生素B,、叶酸、维生素B,,、氯化钾、氯化钠、硫酸钙、氯化胆碱、硫酸铜、硫酸锌、碘化钾、硫酸锰', url: 'https://www.metzpet.com/Products_details/11.html', score: 93, grade: 'A', reliability: 'ok', coverage: 96  },
    { name: '美兹 大白罐全价主食猫罐', species: '猫', price: null,
      ingredients: '冻鸡肉（65%）、冻鸡肝（10%）、水、冻鸡心（5%）、蛋黄粉、纤维素、木薯粉、吞拿鱼油（0.5%）、羊奶粉（0.5%）。添加剂组成：牛磺酸、氯化钾、氯化钠、硫酸钙、氯化胆碱、硫酸铜、硫酸锌、碘化钾、硫酸锰、维生素E、维生素B1、维生素B2、DL-泛酸钙、烟酰胺、维生素B6、叶酸、维生素B12', url: 'https://www.metzpet.com/Products_details/10.html', score: 98, grade: 'A', reliability: 'ok', coverage: 100  },
    { name: '美兹 优活全价犬粮', species: '犬', price: null,
      ingredients: '冻带骨鸭腿肉（26%）、鸡肉粉（20%）、大米、黄豌豆、木薯粉、鸡油、牛肉骨粉（7%）、鸡肝水解粉、甜菜粕颗粒、梨粉（3%）、纤维素、亚麻籽、啤酒酵母粉、鳀鱼油（1%）、蛋粉（1%）、奶酪粉（1%）、枸杞粉（1%）、菠菜粉、西红柿粉、胡萝卜粉、甜菜粉、丝兰粉。添加剂组成：果寡糖、磷酸氢钙、氯化钠、氯化钾、氯化胆碱、L-赖氨酸盐酸盐、丙酸钙、迷迭香提取物、维生素A、维生素D3、dl-α-生育酚、烟酰胺、硫酸锌、维生素B2、D-泛酸钙、硫酸亚铁、维生素B6、硫酸铜、维生素B1、硫酸锰、碘化钾、叶酸、亚硒酸钠、维生素B12', url: 'https://www.metzpet.com/Products_details/13.html', score: 84, grade: 'A', reliability: 'ok', coverage: 96  },
    { name: '美兹 低温烘焙全价犬粮', species: '犬', price: null,
      ingredients: '冷冻保鲜鸭肉（40%）、冷冻保鲜鸡骨肉（38%）、冷冻保鲜鸡心（7%）、山药粉、梨干（3%）、啤酒酵母粉、纤维素、西红柿、野菊花（1%）。添加剂组成：叶黄素（0.01%）、氯化钾、果寡糖、维生素C、氯化胆碱、丙酸钙、迷迭香提取物、维生素D3、dl-α-生育酚、维生素B1、维生素B2、维生素B6、维生素B12、D-生物素、D-泛酸钙、叶酸、烟酰胺、蛋白铜、蛋白锰、蛋白锌、碘化钾、酵母硒', url: 'https://www.metzpet.com/Products_details/14.html', score: 93, grade: 'A', reliability: 'ok', coverage: 97  },
    { name: '美兹 小红砖全价鲜肉犬粮', species: '犬', price: null,
      ingredients: '鲜带骨鸡肉30%、鸡肉粉20%、牛肉粉8%、鸡肉水解粉7%、鲜鸡肝5%、冷冻干燥带骨鸡肉5%（含带血鸽肉5%、绿唇贻贝粉4%、覆盆子粉1%）、甜菜粕颗粒、马铃薯粉、纤维素、紫薯粉、木薯粉、橄榄油2%、啤酒酵母粉、黄豌豆、丝兰粉。添加剂组成：虾青素0.01%、果寡糖、L-赖氨酸、柠檬酸、氯化钾、维生素A、维生素D3、dl-α-生育酚、烟酰胺、蛋白锌、维生素B2、D-泛酸钙、丙酸钙、蛋白铁、维生素B6、蛋白铜、维生素B1、蛋白锰、碘化钾、叶酸、酵母硒、维生素B12、DL-蛋氨酸、迷迭香提取物', url: 'https://www.metzpet.com/Products_details/12.html', score: 85, grade: 'A', reliability: 'ok', coverage: 97  },
    { name: '美兹 发酵生鲜全价猫粮', species: '猫', price: null,
      ingredients: '冻鸡肉（22%）、鸡肉粉、大米、鳕鱼肉（17%）、水解鸡肉粉（10%）、牛油、银鱼（6%）、水解鸡肝粉（5%）、冻鸡肝、鸡油、纤维素、鱼油、大豆油、甜菜粕颗粒、车前子、丝兰粉、啤酒酵母粉。添加剂组成：磷酸氢钙、果寡糖（0.2%）、甘露寡糖（0.2%）、氯化钠、柠檬酸、氯化钾、维生素A、维生素D3、dl-α-生育酚、烟酰胺、硫酸锌、维生素B2、D-泛酸钙、硫酸亚铁、维生素B6、硫酸铜、维生素B1、硫酸锰、碘化钾、叶酸、亚硒酸钠、维生素B12、DL-蛋氨酸、甘氨酸、牛磺酸、L-肉碱、山梨酸钾、抗氧化剂', url: 'https://www.metzpet.com/Products_details/15.html', score: 92, grade: 'A', reliability: 'ok', coverage: 100  },
    { name: '美兹 原味臻选冻干全价猫粮', species: '猫', price: null,
      ingredients: '鳕鱼(28%)、马铃薯粉、冷冻鸡肉(18%)、鸡肉粉(15%)、冷冻鸡肝(5%)、银鱼(4%)、牛油、鸡油、豌豆、纤维素、甜菜粕颗粒、啤酒酵母粉、鱼油、冷冻干燥鸡肉(2%)、冷冻干燥南极磷虾(1%)、大豆油、螺旋藻粉(0.5%)、水解鸡肝粉、丝兰粉。添加剂组成：碳酸钙、磷酸氢钙、氯化钠、氯化钾、维生素A、维生素D3、dl-α-生育酚、烟酰胺、硫酸锌、维生素B2、D-泛酸钙、硫酸亚铁、维生素B6、硫酸铜、维生素B1、硫酸锰、碘化钾、叶酸、亚硒酸钠、维生素B12、牛磺酸、氯化胆碱、DL-蛋氨酸、L-赖氨酸盐酸盐、山梨酸钾、抗氧化剂', url: 'https://www.metzpet.com/Products_details/16.html', score: 98, grade: 'A', reliability: 'ok', coverage: 100  },
    { name: '美兹 全价猫粮繁育专供', species: '猫', price: null,
      ingredients: '鳕鱼肉（35%）、冻鸡肉（25%）、鸡肉粉、牛油、马铃薯片、鸡油、豌豆、冻鸡肝、木薯粉、亚麻籽、啤酒酵母粉、甜菜粕颗粒、纤维素、奶酪（1.5%）、鳀鱼油、丝兰粉。添加剂组成：β-胡萝卜素（0.004%）、果寡糖（0.2%）、甘露寡糖（0.2%）、牛磺酸、氯化钠、氯化钾、维生素A、维生素D3、dl-α-生育酚、烟酰胺、硫酸锌、维生素B2、D-泛酸钙、硫酸亚铁、维生素B6、硫酸铜、维生素B1、硫酸锰、碘化钾、叶酸、亚硒酸钠、维生素B12、氯化胆碱、DL-蛋氨酸、L-赖氨酸盐酸盐、丙酸钙、迷迭香提取物', url: 'https://www.metzpet.com/Products_details/17.html', score: 99, grade: 'A', reliability: 'ok', coverage: 100  },
    { name: '美兹 无谷物生鲜系列猫粮', species: '猫', price: null,
      ingredients: '鳕鱼肉(25%)、冻鸡肉(15%)、鸡肉粉、南极磷虾粉(5%)、马铃薯粉、冻鸡肝(5%)、木薯粉、豌豆、牛油、鸡油、亚麻籽、啤酒酵母粉、甜菜粕颗粒、纤维素、奶酪(1.5%)、鳀鱼鱼油、大豆油、鸡肝水解粉、丝兰粉。添加剂组成：碳酸钙、磷酸氢钙、氯化钠、氯化钾、维生素A、维生素D3、dl-α-生育酚、烟酰胺、蛋白锌、维生素B2、D-泛酸钙、蛋白铁、维生素B6、蛋白铜、维生素B1、蛋白锰、碘化钾、叶酸、亚硒酸钠、维生素B12、牛磺酸、氯化胆碱、DL-蛋氨酸、L-赖氨酸盐酸盐', url: 'https://www.metzpet.com/Products_details/18.html', score: 91, grade: 'A', reliability: 'ok', coverage: 100  },
    { name: '美兹 闪耀全价鲜肉猫粮', species: '猫', price: null,
      ingredients: '鲜鸡肉（35%）、鲜带骨鸡肉（20%）、鸡肉粉（15%）、鳕鱼粉（5%）、南极磷虾粉(5%)、马铃薯颗粒、红薯颗粒、鸡油（3%）、山药粉、鲜鸡肝（2%）、啤酒酵母粉、甜菜粕颗粒、纤维素、橄榄油、丝兰粉。添加剂组成：果寡糖（0.2%）、酿酒酵母培养物（0.2%）、维生素A、维生素B1、维生素B2、维生素B6、维生素B12、维生素D3、叶酸、dl-α-生育酚、烟酰胺、蛋白锌、氯化钠、氯化钾、D-泛酸钙、蛋白铁、蛋白铜、蛋白锰、碘化钾、酵母硒、牛磺酸、氯化胆碱、丙酸钙、迷迭香提取物', url: 'https://www.metzpet.com/Products_details/19.html', score: 97, grade: 'A', reliability: 'ok', coverage: 100  },
    { name: '美兹 GET+1 全价主食猫罐', species: '猫', price: null,
      ingredients: '冻鸡肉（65%）、冻鸡肝（10%）、水、冻鸡心（5%）、蛋黄粉、纤维素、木薯粉、吞拿鱼油（0.5%）、石榴粉（0.5%）。添加剂组成：牛磺酸、氯化钾、氯化钠、硫酸钙、氯化胆碱、硫酸铜、硫酸锌、碘化钾、硫酸锰、维生素E、维生素B1、维生素B2、DL-泛酸钙、烟酰胺、维生素B6、叶酸、维生素B12', url: 'https://www.metzpet.com/Products_details/21.html', score: 98, grade: 'A', reliability: 'ok', coverage: 100  },
    { name: '美兹 发酵双萃全价犬粮', species: '犬', price: null,
      ingredients: '肉类及其制品（冻鸡肉20%、鸡肉粉15%、鸡水解粉10%、鸡肝水解粉5%、鸡油、冻鸡肝5%、冻鸡骨（提供2%肌腱））、马铃薯片、豌豆、山药粉（3%）、啤酒酵母粉、甜菜粕颗粒、西兰花粉（1%）、发酵果蔬渣（0.2%）*、丝兰粉、姜黄（0.1%） *发酵果蔬渣为菠萝汁、猕猴桃汁、黄瓜汁、芹菜汁、胡萝卜汁、柠檬汁、山楂、生姜经复合乳酸菌纯种发酵制得。添加剂组成：磷酸氢钙、果寡糖（0.2%）、甘露寡糖（0.2%)、氯化钠、氯化钾、维生素A、维生素D3、dl-α-生育酚、烟酰胺、硫酸锌、D-泛酸钙、丙酸钙、硫酸亚铁、维生素B2、维生素B6、硫酸锰、硫酸铜、叶酸、维生素B1、碘化钾、亚硒酸钠、碳酸钙、维生素B12、L-赖氨酸盐酸盐、氯化胆碱、迷迭香提取物', url: 'https://www.metzpet.com/Products_details/22.html', score: 88, grade: 'A', reliability: 'ok', coverage: 96  },
    { name: '美兹 鲜又鲜全价鲜肉犬粮', species: '犬', price: null,
      ingredients: '肉类及其制品（鲜鸡肉36%、鸡肉粉、鲜鸡心10%、鲜鸡肝4%、鸡肝水解粉、鸡油）、马铃薯片、豌豆、亚麻籽、啤酒酵母粉、甜菜粕颗粒、纤维素、姬松茸（0.5%）、鲑鱼（鱼籽，0.5%）、丝兰粉、牛初乳（0.05%）。添加剂组成：β-1,3-D-葡聚糖（源自酿酒酵母，0.02%）、磷酸氢钙、氯化钠、氯化钾、维生素A、维生素D3、dl-α-生育酚、烟酰胺、硫酸锌、维生素B2、D-泛酸钙、硫酸亚铁、维生素B6、硫酸铜、维生素B1、硫酸锰、碘化钾、叶酸、亚硒酸钠、维生素B12、氯化胆碱、DL-蛋氨酸、L-赖氨酸盐酸盐、丙酸钙、迷迭香提取物', url: 'https://www.metzpet.com/Products_details/23.html', score: 87, grade: 'A', reliability: 'ok', coverage: 100  },
    { name: '美兹 营养鲜食全价鲜肉犬粮', species: '犬', price: null,
      ingredients: '鲜鸭肉28%、鲜鸡肉12%、鸡肉粉12%、马铃薯粉、鸭肉粉5%、鸡肝粉5%、鸡油5%、香梨3%、红薯粉、山药粉、大米、南极磷虾粉1.5%、鳀鱼鱼油1.5%、纤维素、甜菜粕颗粒、啤酒酵母粉、亚麻籽1%、蓝莓粉1%、枸杞1%、紫薯1%、菊苣根粉、丝兰粉。添加剂组成：天然叶黄素0.1%、果寡糖0.2%、牛磺酸、氯化钾、氯化钠、DL-蛋氨酸、L-赖氨酸盐酸盐、磷酸氢钙、维生素D3、dl-a-生育酚、维生素K3、维生素B1、维生素B2、维生素B6、维生素B12、D-生物素、D-泛酸钙、叶酸、烟酰胺、氯化胆碱、蛋氨酸锌、蛋氨酸铜、硫酸锰、碘化钾、酵母硒、丙酸钙、迷迭香提取物', url: 'https://www.metzpet.com/Products_details/24.html', score: 97, grade: 'A', reliability: 'ok', coverage: 100  },
    { name: '美兹 大师精选全价鲜肉幼年期猫粮', species: '猫', price: null,
      ingredients: '鲜鸡胸肉40%、鲜带骨鸡肉20%,鸡肉粉13%、鲜鸡肝5%、鲜鸡心5%、鲜鸡心5%%、木薯粉、马铃薯粉、绵羊奶粉3%、鸡油2%、三文鱼油2%、亚麻籽粉、啤酒酵母粉、纤维素、酿酒酵母培养物*0.3%、蓝莓0.2%、石榴0.2%、苹果0.2%、沙棘果0.2%、蔓越莓0.2%、树莓0.2%、丝兰粉。添加剂组成：果寡糖0.2%、甘露寡糖0.2%、B-1,3-D-葡聚糖(源自酿酒酵母,0.1%)、维生素A维生素B、维生素B,维生素B、维生素B,维生素D,、叶酸、dl-a-生育酚、烟酰胺、氯化钠、氯化钾、D-泛酸钙、甘氨酸铜螯合物、蛋氨酸锌螯合物、蛋氨酸锰螯合物、碘酸钾、亚硒酸钠、牛磺酸、氯化胆碱、丙酸钙、茶多酚、迷迭香提取物。酿酒酵母培养物为XPC后生元来源', url: 'https://www.metzpet.com/Products_details/25.html', score: 99, grade: 'A', reliability: 'ok', coverage: 93  },
    { name: '美兹 全价鲜肉猫粮', species: '猫', price: null,
      ingredients: '鲜鸡肉(34%)、鲜带骨鸡肉(26%)、鸡肉粉(10%)、鳕鱼粉(5%(6)、鲜鸡肝(5%)、马铃薯颗粒、红薯颗粒、山药、鸡油(3%)、牛油(2%(纤维素、南极磷虾粉(1%)、微藻油(来自裂壶藻,1%)、啤酒酵母粉、西蓝花、苹果、丝兰粉、酿酒酵母培养物(0.2%)。添加剂组成：果寡糖(0.2%)、卵磷脂(0.5%) "、D-生物素( )"、DL-蛋氨酸 0.2%)*、维生素A、维生素Ds、dl-a-生育酚、烟酰胺、硫酸锌、维生素B维生素B2、维生素B6、维生素B12、牛磺酸、叶酸、氯化钠、氯化钠、氯化钠、氯化甲、D-泛酸钙、硫酸亚铁、硫酸铜、硫酸锰、碘化钾、亚硒酸钠、氯化胆碱、丙酸钙、迷迭香提取物', url: 'https://www.metzpet.com/Products_details/27.html', score: 99, grade: 'A', reliability: 'ok', coverage: 93  },
    { name: '美兹 全价孕幼鲜肉猫粮', species: '猫', price: null,
      ingredients: '鲜带骨鸡腿肉（30%）、鲜鸡肉（17%）、鸡肉粉（17%）、马铃薯粉、牛油（4%）、鸡油（4%）、鲜鸡肝（3%）、苹果粉（3%）、山药粉、大米、啤酒酵母粉、纤维素、甜菜粕、牛初乳（1%）、鲜鸡蛋（1%）、奶酪粉（1%）、羊奶粉（1%）、鳀鱼油（1%）、菠菜粉（0.1%）、西红柿粉（0.1%）、胡萝卜粉（0.1%）、牛初乳（0.1%）、丝兰粉。添加剂组成：β-1,3-D-葡聚糖（源自酿酒酵母，0.02%）、果寡糖（0.2%）、牛磺酸、磷酸氢钙、氯化钠、氯化钾、DL-蛋氨酸、氯化胆碱、柠檬酸、L-赖氨酸盐酸盐、丙酸钙、迷迭香提取物、维生素A、维生素D3、dl-α-生育酚、烟酰胺、硫酸锌、维生素B2、D-泛酸钙、维生素B6、碱式氯化铜、维生素B1、硫酸锰、碘酸钾、叶酸、亚硒酸钠、维生素B12', url: 'https://www.metzpet.com/Products_details/26.html', score: 99, grade: 'A', reliability: 'ok', coverage: 100  },
    { name: '美兹 全价全期鲜肉犬粮', species: '犬', price: null,
      ingredients: '鲜带骨鸭腿肉（27%）、鸭肉粉（18%）、鲜鸭肉（13%）、鸡油（6%）、马铃薯粉、大米、黄豌豆、鸭肉水解粉（4%）、甜菜粕、梨粉（3%）、纤维素、亚麻籽、啤酒酵母粉、鳀鱼油（1%）、鲜鸡蛋（1%）、奶酪粉（1%）、枸杞粉（1%）、菠菜粉（0.1%）、西红柿粉（0.1%）、胡萝卜粉（0.1%）、牛初乳（0.1%）、丝兰粉。添加剂组成：果寡糖（0.2%）、磷酸氢钙、氯化钠、氯化钾、氯化胆碱、L-赖氨酸盐酸盐、丙酸钙、迷迭香提取物、维生素A、维生素D3、dl-α-生育酚、烟酰胺、硫酸锌、维生素B2、D-泛酸钙、维生素B6、碱式氯化铜、维生素B1、硫酸锰、碘酸钾、叶酸、亚硒酸钠、维生素B12', url: 'https://www.metzpet.com/Products_details/28.html', score: 91, grade: 'A', reliability: 'ok', coverage: 96  },
    { name: '美兹 全价全期鲜肉猫粮', species: '猫', price: null,
      ingredients: '鲜带骨鸡腿肉（28%）、鸡肉粉（18%）、鲜鸡肉（17%）、鸡肉粉（17%）、马铃薯粉、鲜鸡肝（5%）、牛油、鸡油（5%）、牛油（4%）、蓝莓粉（3%）、山药粉、大米、啤酒酵母粉、纤维素、甜菜粕甜菜浆、牛初乳（1%）、鲜鸡蛋（1%）、奶酪粉（1%）、鳀鱼油（1%）、姜黄（0.5%）、菠菜粉（0.1%）、西红柿粉（0.1%）、胡萝卜粉（0.1%）、牛初乳（0.1%）、丝兰粉。添加剂组成：果寡糖（0.2%）、牛磺酸、磷酸氢钙、氯化钠、氯化钾、DL-蛋氨酸、氯化胆碱、柠檬酸、L-赖氨酸盐酸盐、丙酸钙、迷迭香提取物、维生素A、维生素D3、dl-α-生育酚、烟酰胺、硫酸锌、维生素B2、D-泛酸钙、维生素B6、碱式氯化铜、维生素B1、硫酸蛋白锰、碘酸钾、叶酸、亚硒酸钠、维生素B12', url: 'https://www.metzpet.com/Products_details/30.html', score: 99, grade: 'A', reliability: 'ok', coverage: 96  },
    { name: '美兹 大师精选全价鲜肉犬粮', species: '犬', price: null,
      ingredients: '鲜鸡胸肉35%、鲜带骨鸡肉23%、鸡肉粉7%、马铃薯粉、鲜鸡肝6%、鲜鸡心6%、木薯粉、鸡油3%、磷虾油2%、亚麻籽、啤酒酵母粉、纤维素、酿酒酵母培养物*0.3%、蓝莓0.2%、石榴0.2%、苹果0.2%、沙棘果0.2%、蔓越莓0.2%、蔓越莓0.2%、苹果0.2%、沙棘果0.2%、沙棘果0.2%、蔓越莓0.2%、树莓0.2%、丝兰粉、猪胆粉(含胆汁酸)0.02%。添加剂组成：维生素A、维生素B,维生素B,、维生素B、维生素B,维生素D,、叶酸、dl-c生育酚、烟酰胺、氯化钠、氯化钾、D-泛酸钙、碱式氯化铜、硫酸锌、硫酸亚铁、硫酸锰、碘酸钾、亚硒酸钠、牛磺酸、氯化胆碱、丙酸钙、茶多酚0.1%、迷迭香香提取物酿酒酵母培养物为XPC后生元来源', url: 'https://www.metzpet.com/Products_details/29.html', score: 93, grade: 'A', reliability: 'ok', coverage: 96  },
    { name: '美兹 发酵鲜萃全价肠护鲜肉犬粮', species: '犬', price: null,
      ingredients: '鲜鸭肉35%、鸭肉水解液15%*、鸡肉粉10%、马铃薯粉、鲜鸡肝5%、鲜鸡软骨5%(含2%肌腱)、鸡油3%、鳀鱼鱼油2%、纤维素2%(来自冷乡)、红薯粉、姜黄0.5%、啤酒酵母粉、发酵果蔬粉0.2%**、酿酒酵母培养物0.2%***、圆苞车前子壳粉0.2%、丝兰粉。 *鸭肉水解液为经复合乳酸菌发酵制得 **发酵果蔬为菠萝、猕猴桃、黄瓜、芹菜、胡萝卜、柠檬、山楂、生姜经复合乳酸菌发酵制得 ***为XPC后生元来源。添加剂组成：果寡糖0.2%、甘露寡糖0.2%、氯化钠、柠檬酸、氯化钾、维生素A、维生素D、dl-a-生育酚、烟酰胺、硫酸锌、维生素B,、D-泛酸钙、丙酸钙、硫酸亚铁、维生素B、、硫酸铜、维生素B、硫酸锰、碘化钾、叶酸、亚硒酸钠、维生素B,2、L-赖氨酸盐酸盐、氯化胆碱、迷迭香提取物', url: 'https://www.metzpet.com/Products_details/32.html', score: 97, grade: 'A', reliability: 'ok', coverage: 96  },
    { name: '美兹 全价孕幼鲜肉犬粮', species: '犬', price: null,
      ingredients: '鲜带骨鸡腿肉（28%）、鸡肉粉（17%）、鲜鸡肉（12%）、鸡油（6%）、马铃薯粉、大米、黄豌豆、鸡肝水解粉（4%）、甜菜粕、南瓜（3%）、纤维素、亚麻籽、啤酒酵母粉、牛初乳（1%）、羊奶粉（1%）、鳀鱼油（1%）、鲜鸡蛋（1%）、奶酪粉（1%）、菠菜粉（0.1%）、西红柿粉（0.1%）、胡萝卜粉（0.1%）、丝兰粉。添加剂组成：β-1,3-D-葡聚糖（源自酿酒酵母，0.02%）、果寡糖（0.2%）、磷酸氢钙、氯化钠、氯化钾、氯化胆碱、L-赖氨酸盐酸盐、丙酸钙、迷迭香提取物、维生素A、维生素D3、dl-α-生育酚、烟酰胺、硫酸锌、维生素B2、D-泛酸钙、维生素B6、碱式氯化铜、维生素B1、硫酸锰、碘酸钾、叶酸、亚硒酸钠、维生素B12', url: 'https://www.metzpet.com/Products_details/33.html', score: 88, grade: 'A', reliability: 'ok', coverage: 100  },
    { name: '美兹 发酵鲜萃全价肠护鲜肉猫粮', species: '猫', price: null,
      ingredients: '鲜鸡肉40%、鸡肉水解液15%*、鸡肉粉10%、马铃薯粉、鲜鸡肝5%、鲜鸡软骨5%(含2%肌腱)、鲜鸡心4%、牛油2%、鸡油2%、鳀鱼鱼油2%、纤维素2%(来自冷杉)、红薯粉、姜黄0.5%、啤酒酵母粉、发酵果蔬粉0.2%**、酿酒酵母培养物0.2%前子壳粉0.2%、丝兰粉。、圆苞车 *鸡肉水解液为经复合乳酸菌发酵制得 **发酵果蔬为菠萝、猕猴桃、黄瓜、芹菜、胡萝卜、柠檬、山楂、生姜经复合乳酸菌发酵制得 ***为XPC后生元来源。添加剂组成：添加剂组成:果寡糖0.2%、甘露寡糖0.2%、氯化钠、柠檬酸、氯化钙、维生素A、维生素D、dl-a-生育酚、烟酰胺、硫酸锌、维生素B,、D-泛酸钙、丙酸钙、硫酸亚铁、维生素B、、硫酸铜、维生素B,、硫酸锰、碘化钾、叶酸、亚硒酸钠、维生素B,,,DI-蛋氨酸、甘氨酸、牛磺酸、迷迭香提取物', url: 'https://www.metzpet.com/Products_details/31.html', score: 99, grade: 'A', reliability: 'ok', coverage: 90  },
    { name: '美兹 小红砖全价鲜肉猫粮', species: '猫', price: null,
      ingredients: '鲜鸡胸肉20%、鲜带骨鸡肉20%、鸡肉粉18%、木薯粉、鲜鸡肝6%、鸡肉水解粉5%、鲜鸡心4%、鸡肝水解粉4%、冷冻干燥带骨鸡肉3%（含带血鸽肉5%、绿唇贻贝粉4%、覆盆子粉1%）、纤维素、甜菜粕颗粒、酿酒酵母细胞壁、丝兰粉。添加剂组成：果寡糖0.2%、甘露寡糖0.2%、牛磺酸、柠檬酸、氯化钾、维生素A、维生素D3、dl-α-生育酚、烟酰胺、蛋白锌、维生素B2、D-泛酸钙、丙酸钙、蛋白铁、维生素B6、蛋白铜、维生素B1、蛋白锰、碘化钾、叶酸、酵母硒、维生素B12、DL-蛋氨酸、甘氨酸、迷迭香提取物', url: 'https://www.metzpet.com/Products_details/34.html', score: 87, grade: 'A', reliability: 'ok', coverage: 100  },
    { name: '美兹 全价高鲜肉冻干猫粮（无谷配方）', species: '猫', price: null,
      ingredients: '鲜鸡肉38%、鲜带骨鸡肉16%、鳕鱼9%、鸡肉粉7%、冷冻干燥带骨鸡肉7%、木薯颗粒、南极磷虾粉4.5%、冷冻干燥鸡肉碎3.5%、鲜鸡肝3%、鸡油、鳕鱼油1%、酵母提取物(含核苷酸)1%、纤维素、姜黄0.5%、树莓粉0.5%、南瓜粉、啤酒酵母粉、丝兰粉、酿酒酵母培养物(02%,后生元来源)、绵羊乳粉0.1%。添加剂组成：乳铁蛋白0.01%、果寡糖、甘露寡糖、B-1,3-D-葡聚糖0.01%、卵磷脂、维生素A、硝酸硫胺、核黄素(维生素B:)、盐酸吡哆醇(维生素B。)、氰钻胺(维生素B12)、烟酰胺、维生素D、叶酸、dl-a-生育酚、烟酰胺、氯化钠、氯化钾、D-泛酸钙、甘氨酸铜螯合物、蛋氨酸锌螯合物、蛋氨酸锰螯合物、碘酸钾、亚硒酸钠、牛磺酸、氯化胆碱、丙酸钙、茶多酚、迷迭香提取物', url: 'https://www.metzpet.com/Products_details/35.html', score: 97, grade: 'A', reliability: 'ok', coverage: 90  },
    { name: '美兹 全价高鲜肉猫粮（无谷配方）', species: '猫', price: null,
      ingredients: '鲜鸡肉42%、鲜带骨鸡肉18%、鳕鱼10%、鸡肉粉10%、木薯颗粒、南极磷虾粉5%、鲜鸡肝3%、鸡油、鳕鱼油1%、酵母提取物(含核苷酸)1%、纤维素、姜黄0.5%、树莓粉0.5%、南瓜粉、啤酒酵母粉、丝兰粉、全脂羊乳粉0.1%。添加剂组成：果寡糖0.2%、甘露寡糖0.2%、B-1,3-D-葡聚糖0.01%、卵磷脂、维生素A、硝酸硫胺、核黄素(维生素B。)、盐酸吡哆醇(维生素B。)、氰钻胺(维生素B12)、烟酰胺、维生素D3、叶酸、dl-a-生育酚、烟酰胺、氯化钠、氯化钾、D-泛酸钙、甘氨酸铜螯合物、蛋氨酸锌螯合物、蛋氨酸锰螯合物、碘酸钾、亚硒酸钠、牛磺酸、氯化胆碱、丙酸钙、茶多酚、迷迭香提取物', url: 'https://www.metzpet.com/Products_details/36.html', score: 97, grade: 'A', reliability: 'ok', coverage: 93  },
    { name: '美兹 全价鲜肉主食犬罐牛肉胡萝卜配方', species: '犬', price: null,
      ingredients: '鲜牛肉32%、鲜鸡胸肉25%、水、鲜鸡肝5%、鲜鸡心4%、山药、胡萝卜3%、三文鱼油、奶酪、奇亚籽粉0.1%。添加剂组成：果寡糖0.02%、甘氨酸铁络合物、甘氨酸铜络合物、蛋氨酸锌络合物、蛋氨酸锰络合物、维生素E、维生素A、维生素B+、维生素B2、烟酰胺、维生素Bs、D-生物素、叶酸、维生素B12、D-泛酸钙碘化钾、氯化钾、氯化胆碱/生产商/经销商:玫斯江苏宠物食品', url: 'https://www.metzpet.com/Products_details/39.html', score: 95, grade: 'A', reliability: 'ok', coverage: 79  },
    { name: '美兹 全价鲜肉主食犬罐鸡肉南瓜配方', species: '犬', price: null,
      ingredients: '鲜鸡胸肉58%、水、鲜鸡肝5%、鲜鸡心4%、山药、南瓜3%、三文鱼油、奶酪。添加剂组成：硫酸软骨素(鲨鱼来源)0.01%、果寡糖0.02%、甘氨酸铁络合物、甘氨酸铜络合物、蛋氨酸锌络合物、蛋氨酸锰络合物、维生素E、维生素A、维生素B1、维生素B2、烟酰胺、维生素B6、D-生物素、叶酸、维生素B12、D泛酸钙、碘化钾、氯化钾、氯化胆碱', url: 'https://www.metzpet.com/Products_details/40.html', score: 97, grade: 'A', reliability: 'ok', coverage: 96  },
    { name: '美兹 全价酥化系列鸭肉雪梨配方', species: '犬', price: null,
      ingredients: '鲜鸭肉30%、鸡肉粉22%、红薯块、木薯粉、鲜鸭肝、鲜鸡心、雪梨粉3.5%、甜菜粕、蛋粉、鸡油、鱼油1%、亚麻籽0.5%、南瓜粉、胡萝萝卜粉0.1%、万寿菊粉0.1%、蓝莓粉0.1%、丝兰粉、葡萄糖胺盐酸盐0.05%', url: 'https://www.metzpet.com/Products_details/44.html', score: 93, grade: 'A', reliability: 'ok', coverage: 94  },
    { name: '美兹 喵渔记全价全期猫粮', species: '猫', price: null,
      ingredients: '鳕鱼15%、鳀鱼15%、鱼粉、鸡肉粉、红薯粉、豌豆、鸡油、三文鱼3%、金枪鱼3%、沙丁鱼3%、鱼油2%、啤酒酵母粉、纤维素、胡萝卜粒0.3%、南瓜粉0.3%、番茄粉0.3%、西兰花 粉0.3%、蔓越莓粉0.3%、车前子、丝兰粉(后生元来源)0.02%', url: 'https://www.metzpet.com/Products_details/42.html', score: 91, grade: 'A', reliability: 'ok', coverage: 100  },
    { name: '美兹 全价简护系列鸡肉配方', species: '犬', price: null,
      ingredients: '原料组成(主粮):鲜鸡肉22%、鸡肉粉18%、牛肉粉、大米、鲜鸡心、豌豆、鸡油、鸡肝水解粉、冷冻干燥带骨鸡肉粉2%、鸡蛋粉、鱼油1%、啤酒酵母粉1%、胡萝卜、西蓝花、丝兰粉0.1%、乳钙0.1%原料组成(鲜肉夹心酥):鲜牛肉30%、鲜鸡肝、木薯粉分、马铃薯粉、鲜鸡肉、牛油、蛋黄粉、鸡油、纤维素、野樱莓1%、蓝莓1%、树莓1%、决明于子1%、枸杞子1%。添加剂组成：(鲜肉夹心酥):迷迭香提取物、丙酸钙、谁生素E 产品分析保证值 粗蛋白质24.0% 粗灰分 10.0% 钙1.2% 粗脂肪14.0% 总磷1.0% 赖氨酸1.0% 粗纤维5.0% 水分10.0% 水溶性氯化物(以CL计)0.45%', url: 'https://www.metzpet.com/Products_details/43.html', score: 88, grade: 'A', reliability: 'ok', coverage: 84  },
    { name: '美兹 牛骨鲫鱼汤', species: '犬', price: null,
      ingredients: '水、鲜牛骨棒15%、鲜鲫鱼6%、鲜鸡胸肉2%、乳钙0.1%%、酿酒酵母培养物(后生元来源)0.02%。添加剂组成：果寡糖0.03%、 β-1,3-D-葡聚糖0.01%、牛磺酸、dl-a-生育首酚 产品分析保证值 粗蛋白质4.00% 粗脂肪0.40% 粗纤维0.80% 粗灰分2.00% 牛磺酸0.02% 水分90.00%', url: 'https://www.metzpet.com/Products_details/50.html', score: 49, grade: 'D', reliability: 'ok', coverage: 88  },
    { name: '美兹 蔓越莓鸡汤', species: '犬', price: null,
      ingredients: '水、鲜带骨鸡肉15%、鲜鸡胸肉8%、鲜鸡肝、苹果粉0.1%、蔓越莓粉0.1%、蒲公英0.1%、车前子0.1%。添加剂组成：果寡糖0.03%、β-1,3-D-葡聚糖0.01%、牛磺酸 产品分析保证值 粗蛋白质4.00% 粗脂肪0.40% 粗纤维0.80% 粗灰分2.00% 牛磺酸0.02% 水分90.00%', url: 'https://www.metzpet.com/Products_details/51.html', score: 49, grade: 'D', reliability: 'ok', coverage: 89  },
    { name: '美兹 鸭肉雪梨汤', species: '犬', price: null,
      ingredients: '水、鲜带骨鸭肉15%、鲜鸭胸肉8%、鲜鸭肝、雪梨粉1%、金银花0.1%、决明子0.1%、绿唇贻贝0.1%。添加剂组成：果寡糖0.03%、β-1,3-D-葡聚糖0.01%、天然叶黄素(源自万寿菊)0.01%、L-赖氨酸 产品分析保证值 粗蛋白质4.00% 粗脂肪0.40% 粗纤维0.80% 粗灰分2.00% 赖氨酸0.40% 水分90.00%', url: 'https://www.metzpet.com/Products_details/53.html', score: 49, grade: 'D', reliability: 'low', coverage: 70  },
    { name: '臻威 小型全价成年期犬粮（经典）', species: '犬', price: null,
      ingredients: '玉米、小麦、大米、鸡肉粉、鸭肉粉、牛肉骨粉、鸡油、牛油、甜菜粕（4%）、全脂乳粉、蛋黄粉、宠物饲料复合调味料；。添加剂组成：维生素A、维生素D（ ）、维生素E、氯化胆碱、氨基酸锌络合物（ ）、氨基酸铁络合物、抗氧化剂、酵母硒、乳酸钙、硫酸铜、硫酸锰、硫酸锌等。', url: 'http://www.xtpaide.com/zhenwei2020/zhenwei-product-classic-dsa.html', score: 33, grade: 'F', reliability: 'ok', coverage: 100  },
    { name: '臻威 小型犬 全价幼年期、妊娠期、哺乳期犬粮（经典）', species: '犬', price: null,
      ingredients: '玉米、小麦、大米、鸡肉粉、鸭肉粉、牛肉骨粉、鸡油、牛油、甜菜粕（4%）、全脂乳粉、蛋黄粉、宠物饲料复合调味料；。添加剂组成：维生素A、维生素D（ ）、维生素E、氯化胆碱、氨基酸锌络合物（ ）、氨基酸铁络合物、抗氧化剂、酵母硒、乳酸钙、硫酸铜、硫酸锰、硫酸锌等。', url: 'http://www.xtpaide.com/zhenwei2020/zhenwei-product-classic-dsy.html', score: 33, grade: 'F', reliability: 'ok', coverage: 100  },
    { name: '臻威 全价犬粮（经典）', species: '犬', price: null,
      ingredients: '玉米、小麦、大米、鸡肉粉、鸭肉粉、牛肉骨粉、鸡油、牛油、甜菜粕（4%）、全脂乳粉、蛋黄粉、宠物饲料复合调味料；。添加剂组成：维生素A、维生素D（ ）、维生素E、氯化胆碱、氨基酸锌络合物（ ）、氨基酸铁络合物、抗氧化剂、酵母硒、乳酸钙、硫酸铜、硫酸锰、硫酸锌等。', url: 'http://www.xtpaide.com/zhenwei2020/zhenwei-product-classic-d.html', score: 33, grade: 'F', reliability: 'ok', coverage: 100  },
    { name: '臻威 全价贵宾犬粮（经典）', species: '犬', price: null,
      ingredients: '玉米、小麦、大米、鸡肉粉、鸭肉粉、牛肉骨粉、鸡油、牛油、甜菜粕（4%）、全脂乳粉、蛋黄粉、宠物饲料复合调味料；。添加剂组成：维生素A、维生素D（ ）、维生素E、氯化胆碱、氨基酸锌络合物（ ）、氨基酸铁络合物、抗氧化剂、酵母硒、乳酸钙、硫酸铜、硫酸锰、硫酸锌等。', url: 'http://www.xtpaide.com/zhenwei2020/zhenwei-product-classic-dg.html', score: 33, grade: 'F', reliability: 'ok', coverage: 100  },
    { name: '臻威 全价猫粮（经典）', species: '猫', price: null,
      ingredients: '玉米、小麦、大米、鸡肉粉、鸭肉粉、牛肉骨粉、鱼粉、牛油、鸡油、甜菜粕（4%）、全脂乳粉、蛋黄粉、奶酪、宠物饲料复合调味料；。添加剂组成：牛磺酸（0.1%）、维生素A、维生素D、维生素E、氯化胆碱、氨基酸锌络合物（ ）、氨基酸铁络合物、抗氧化剂，酵母硒、乳酸钙、硫酸铜、硫酸锰、硫酸锌等。', url: 'http://www.xtpaide.com/zhenwei2020/zhenwei-product-classic-cf.html', score: 31, grade: 'F', reliability: 'ok', coverage: 100  },
    { name: '法国皇家 英国短毛成猫专属配方', species: '猫', price: null,
      ingredients: '脱水家禽蛋白、小麦麸质*、米、玉米、动物脂肪、蔬菜纤维、水解动物蛋白、玉米麸质、.菊苣浆、矿物质、大豆油、鱼油、酵母产品、果寡糖、酵母水解物（甘露寡糖来源）、琉璃苣油、水解甲壳类（葡萄糖胺来源）、金盏花提取物（叶黄素来源）、水解软骨（软骨素来源）。添加剂（每千克）：营养添加剂：维生素A 30500国际单位、维生素D3 800国际单位、E1（铁） 、E2（碘） 、E4（铜） 、E5（锰） 、E6（锌） 、E8（硒） ；技术性添加剂：沸石粉 ；保存剂；抗氧化物。', score: 57, grade: 'C', reliability: 'ok', coverage: 90  },
    { name: '法国皇家 幼猫营养配方 10KG', species: '猫', price: null,
      ingredients: '脱水家禽蛋白、米、植物分离蛋白*、动物脂肪、水解动物蛋白、玉米麸质、小麦面粉、玉米粉、酵母及酵母提取物、矿物质、蔬菜纤维、甜菜浆、鱼油、大豆油、洋车前子壳及籽、果寡糖(0.39%)、酵母水解物（甘露寡糖来源）、酵母抽提物（β-葡聚糖来源）、金盏花提取物（叶黄素来源）。*L.I.P.：极易消化性蛋白质添加剂（每千克）：营养添加剂：维生素A 21000国际单位、维生素D3 800国际单位、维生素E 、E1（铁） 、E2（碘） 、E4（铜） 、E5（锰） 、E6（锌） 、E8（硒） ；技术性添加剂：沸石粉 ；保存剂；抗氧化物。', score: 62, grade: 'C', reliability: 'ok', coverage: 95  },
    { name: '法国皇家 成猫全效健康营养配方 4kg', species: '猫', price: null,
      ingredients: '脱水家禽蛋白、米、植物分离蛋白*、小麦、玉米、动物脂肪、小麦面粉、水解动物蛋白、蔬菜纤维、矿物质、酵母及酵母提取物、玉米麸质、甜菜浆、大豆油、鱼油、洋车前子壳及籽、酵母水解物（甘露寡糖来源）、金盏花提取物（叶黄素来源）。*L.I.P.：极易消化性蛋白质 添加剂（每千克）：营养添加剂：维生素A 13000国际单位、维生素D3 700国际单位、E1（铁） 、E2（碘） 、E4（铜） 、E5（锰） 、E6（锌） 、E8（硒） ；风味添加剂：宠物食品添加剂：氯化铵 ；保存剂；抗氧化物。', score: 43, grade: 'D', reliability: 'ok', coverage: 100  },
    { name: '法国皇家 成猫敏感肠胃营养配方 10kg', species: '猫', price: null,
      ingredients: '脱水家禽蛋白、米、动物脂肪、植物分离蛋白*、小麦面粉、水解动物蛋白、玉米、小麦、玉米麸质、酵母及酵母提取物、甜菜浆、矿物质、鱼油、蔬菜纤维、大豆油、果寡糖。*L.I.P.：极易消化性蛋白质添加剂（每千克）：营养添加剂：维生素A 19000国际单位、维生素D3 1000国际单位、E1（铁） 、E2（碘） 、E4（铜） 、E5（锰） 、E6（锌） 、E8（硒） ；技术性添加剂：沸石粉 ；宠物食品添加剂：氯化铵 ；保存剂；抗氧化物。', score: 70, grade: 'B', reliability: 'ok', coverage: 100  },
    { name: '法国皇家 緬因成猫专属配方 2kg', species: '猫', price: null,
      ingredients: '脱水家禽蛋白、米、玉米、动物脂肪、玉米麸质、小麦麸质*、蔬菜纤维、水解动物蛋白、甜菜浆、矿物质、鱼油、大豆油、酵母产品、果寡糖、洋车前子壳及籽、酵母水解物（甘露寡糖来源）、琉璃苣油、水解甲壳类（葡萄糖胺来源）、金盏花提取物（叶黄素来源）、水解软骨（软骨素来源）。添加剂（每千克）：营养添加剂：维生素A 30500国际单位、维生素D3 800国际单位、E1（铁） 、E2（碘） 、E4（铜） 、E5（锰） 、E6（锌） 、E8（硒） ；技术性添加剂：沸石粉 ；风味添加剂：茶叶提取物（多酚来源） ；保存剂；抗氧化物。', score: 38, grade: 'D', reliability: 'ok', coverage: 96  },
    { name: '法国皇家 英国短毛幼猫专属配方 2kg', species: '猫', price: null,
      ingredients: '脱水禽肉蛋白，大米，分离植物蛋白*，动物脂肪，玉米，水解动物蛋白，玉米蛋白，小麦粉，甜菜浆，植物纤维，鱼油，矿物质，大豆油，酵母及其部分，洋车前子及種子（0.5％），果寡糖，酵母水解物（甘露寡糖来源），酵母提取物（贝塔葡聚醣来源），琉璃苣油，金盏花提取物（叶黄素来源），水解甲壳类动物（葡萄糖胺来源），水解软骨（软骨素的来源）。 添加剂（每KG）：营养添加剂：维他命A： ，维他命D3： ，维他命E： ，E1（铁）： ，E2（碘）： ，E4（铜）： ，E5（锰）： ，E6（锌）： ，E8（硒）： ，左旋肉碱： -技术添加剂：沉积来源的斜发沸石： -防腐剂-抗氧化剂。 分析原料组成：蛋白质：38％-脂肪含量：20％-粗灰分：8％-膳食纤维：2.2％。 * L.I.P.：一種具有极易吸收特性的蛋白质。 分析原料组成：蛋白质-38％ - 脂肪含量-20％ - 膳食纤维-2.2％ - 粗灰分-8％ - NFE- 26.1％', score: 52, grade: 'C', reliability: 'ok', coverage: 90  },
    { name: '法国皇家 成猫全效健康营养配方 15kg', species: '猫', price: null,
      ingredients: '脱水家禽蛋白、米、植物分离蛋白*、小麦、玉米、动物脂肪、小麦面粉、水解动物蛋白、蔬菜纤维、矿物质、酵母及酵母提取物、玉米麸质、甜菜浆、大豆油、鱼油、洋车前子壳及籽、酵母水解物（甘露寡糖来源）、金盏花提取物（叶黄素来源）。*L.I.P.：极易消化性蛋白质 添加剂（每千克）：营养添加剂：维生素A 13000国际单位、维生素D3 700国际单位、E1（铁） 、E2（碘） 、E4（铜） 、E5（锰） 、E6（锌） 、E8（硒） ；风味添加剂：宠物食品添加剂：氯化铵 ；保存剂；抗氧化物。', score: 43, grade: 'D', reliability: 'ok', coverage: 100  },
    { name: '法国皇家 离乳猫及母猫营养配方', species: '猫', price: null,
      ingredients: '脱水禽肉蛋白、动物脂肪、米、小麦麸质*、玉米粉、水解动物蛋白(家禽、鱼肉)、酵母产品、矿物、甜菜浆、蔬菜纤维、大豆油、鱼油、果寡糖、酵母水解物(甘露寡糖及3 -葡聚糖来源)、裂殖壺藻油( D H A来源)、金盏花。*L.I.P. :严选消化率90 %以上的蛋白质添加剂(每千克) :营养添加剂 维他命A 25500国际单位、维生素D3 1000国际单位、El (铁) 、E2 (碘) 、EL (铜) 、E5 (锰) 、E6 (锌) 、E8 ( 硒) 0 ;技术性添加剂:沸石粉 ;保存剂:抗氧化物。 了解更多', score: 47, grade: 'D', reliability: 'ok', coverage: 89  },
    { name: '法国皇家 成猫亮毛及皮肤加护主食湿糧（肉汁）85G', species: '猫', price: null,
      ingredients: '肉类和动物衍生物，谷物，鱼和鱼的衍生物，油脂，植物来源的衍生物，植物蛋白提取物，矿物质，各種糖。 添加剂（每KG）：营养添加剂：维他命D3： ，E1（铁）： ，E2（碘）： ，E4（铜）： ，E5（锰）： ，E6（锌 ）： 。 分析原料组成：蛋白质：12％-脂肪含量：3.7％-粗灰分：1.3％-膳食纤维：1.1％-水分：78％-Omega 3脂肪酸：0.18％-Omega 6脂肪酸：1％。 喂食指引：请参考表格。批次编号，工厂登記编号及最佳食用日期：请参阅包裝上的信息。需存放在陰涼干燥处。', score: 61, grade: 'C', reliability: 'low', coverage: 71  },
    { name: '法国皇家 成猫敏感肠胃营养配方 4kg', species: '猫', price: null,
      ingredients: '脱水家禽蛋白、米、动物脂肪、植物分离蛋白*、小麦面粉、水解动物蛋白、玉米、小麦、玉米麸质、酵母及酵母提取物、甜菜浆、矿物质、鱼油、蔬菜纤维、大豆油、果寡糖。*L.I.P.：极易消化性蛋白质添加剂（每千克）：营养添加剂：维生素A 19000国际单位、维生素D3 1000国际单位、E1（铁） 、E2（碘） 、E4（铜） 、E5（锰） 、E6（锌） 、E8（硒） ；技术性添加剂：沸石粉 ；宠物食品添加剂：氯化铵 ；保存剂；抗氧化物。', score: 70, grade: 'B', reliability: 'ok', coverage: 100  },
    { name: '法国皇家 中型成犬营养配方 4KG', species: '犬', price: 19.3, priceSource: 'jd-2026-10-18: 4kg装¥154常卖价折算',
      ingredients: '脱水家禽蛋白、玉米、玉米粉、小麦面粉、动物脂肪、小麦、水解动物蛋白、甜菜浆、矿物质、鱼油、大豆油、酵母及酵母提取物、酵母水解物（甘露寡糖来源）。添加剂（每千克）：营养添加剂：维生素A 12500国际单位、维生素D3 800国际单位、E1（铁） 、E2（碘） 、E4（铜） 、E5（锰） 、E6（锌） 、E8（硒） ；保存剂；抗氧化物。', score: 56, grade: 'C', reliability: 'ok', coverage: 100  },
    { name: '法国皇家 英国短毛成猫专属主食湿糧（肉汁）85G', species: '猫', price: null,
      ingredients: '肉类和动物衍生物，谷物，鱼和鱼衍生物，植物蛋白提取物，油脂，植物来源的衍生物，矿物质，各種糖。 添加剂（每KG）：营养添加剂：维他命D3： ，E1（铁）： ，E2（碘）： ，E4（铜）： ，E5（锰）： ，E6（锌 ）： 。 分析原料组成：蛋白质：9％-脂肪含量：3.2％-粗灰分：1.2％-膳食纤维：0.8％-水分：81％。 喂食指引：请参考表格。批次编号，工厂登記编号及最佳食用日期：请参阅包裝上的信息。需存放在陰涼干燥处。', score: 61, grade: 'C', reliability: 'low', coverage: 71  },
    { name: '法国皇家 波斯成猫专属配方', species: '猫', price: null,
      ingredients: '脱水家禽蛋白、动物脂肪、植物分离蛋白*、米、玉米、玉米粉、蔬菜纤维、水解动物蛋白、玉米麸质、小麦面粉、酵母及酵母提取物、矿物质、菊苣浆、鱼油、大豆油、果寡糖、洋车前子壳及籽、酵母水解物（甘露寡糖来源）、琉璃苣油、金盏花提取物（叶黄素来源）。*L.I.P.：极易消化性蛋白质添加剂（每千克）：营养添加剂：维生素A 31500国际单位、维生素D3 800国际单位、E1（铁） 、E2（碘） 、E4（铜） 、E5（锰） 、E6（锌） 、E8（硒） ；技术性添加剂：沸石粉 ；保存剂；抗氧化物。', score: 52, grade: 'C', reliability: 'ok', coverage: 100  },
    { name: '法国皇家 成猫全效健康营养配方 10kg', species: '猫', price: null,
      ingredients: '脱水家禽蛋白、米、植物分离蛋白*、小麦、玉米、动物脂肪、小麦面粉、水解动物蛋白、蔬菜纤维、矿物质、酵母及酵母提取物、玉米麸质、甜菜浆、大豆油、鱼油、洋车前子壳及籽、酵母水解物（甘露寡糖来源）、金盏花提取物（叶黄素来源）。*L.I.P.：极易消化性蛋白质 添加剂（每千克）：营养添加剂：维生素A 13000国际单位、维生素D3 700国际单位、E1（铁） 、E2（碘） 、E4（铜） 、E5（锰） 、E6（锌） 、E8（硒） ；风味添加剂：宠物食品添加剂：氯化铵 ；保存剂；抗氧化物。', score: 43, grade: 'D', reliability: 'ok', coverage: 100  },
    { name: '法国皇家 大型幼犬营养配方 4kg', species: '犬', price: null,
      ingredients: '脱水禽肉蛋白、小麦麸质*、米、玉米粉、动物脂肪、矿物质、玉米、小麦面粉、水解动物蛋白(家禽)、玉米麸质、甜菜浆、蔬菜纤维、大豆油、鱼油、洋车前子及壳、果寡糖、酵母水解物(甘露寡糖及3-葡聚糖来源) ( 0 30 % )、裂殖壺藻油(DHA来源)、金盏花、发酵来源之葡萄糖胺、丝兰汁、水解软骨(软骨素来源)。 · *L.I.P. :严选消化率90 %以上的蛋白质添加剂(每千克) :营养添加剂:维他命A 15500 国际单位、维他命D3 1000国际单位、El (铁) 、E2 (碘) 、EL (铜) 、E5 (锰) 、E6 (锌) 、E8 (硒) 0 ;技术性添加剂:沸石粉 ;保存剂;抗氧化物。', score: 47, grade: 'D', reliability: 'ok', coverage: 83  },
    { name: '法国皇家 成猫泌尿道加护主食湿糧（肉汁）85G', species: '猫', price: null,
      ingredients: '肉类和动物衍生物，谷物，植物来源的衍生物，矿物质，各種糖。 添加剂（每KG）：营养添加剂：维他命D3： ，E1（铁）： ，E2（碘）： ，E4（铜）： ，E5（锰）： ，E6（锌 ）： 。 分析原料组成：蛋白质：9.2％-脂肪含量：3％-粗灰分：1.4％-膳食纤维：0.9％-水分：82％。 喂食指引：请参考表格。批次编号，工厂登記编号及最佳食用日期：请参阅包裝上的信息。需存放在陰涼干燥处。', score: 61, grade: 'C', reliability: 'ok', coverage: 100  },
    { name: '希尔思 成犬羊飯细粒糧 3KG', species: '犬', price: null,
      ingredients: '羊肉粉、糙米、啤酒米、全麦高粱、全麦小麦、玉米麸、鸡脂肪、裂粒珍珠大麦、鸡肝香精、干甜菜浆、黄豆油、亚麻籽、乳酸、猪肝香精、氯化钾、碘盐、L-赖氨酸、胆碱氯化物、维生素（维生素 E 补充剂、L-抗壞血酸-2-多磷酸盐（维生素 C 来源）、烟酸补充剂、硫胺素单硝酸盐、维生素 A 补充剂、泛酸钙、核黄素补充剂、生物素、维生素 B12 补充剂、吡哆醇盐酸盐、叶酸、维生素 D3 补充剂）、碳酸钙、牛磺酸、矿物质（硫酸亚铁、氧化锌、硫酸铜、氧化锰、碘酸钙、亚硒酸钠）、新鲜混合生育酚、天然香料、β-胡萝卜素 营养分析： 粗蛋白质（最小值）：23.8% 粗脂肪（最小值）：16.7% 粗纤维（最大值）：1.7% 碳水化合物（NFE）：51.4% 钙：1.09% 磷：0.80% 钠：0.39% 钾：0.85% 镁：0.102% 维生素 C：144 ppm 维生素 E： Omega-3脂肪酸总量：0.70% Omega-6脂肪酸总量：3.73% 喂食指南：体重 5 磅（2.3 公斤）：1/2 杯（50克）/每日 体重 10 磅（4.5 公斤）：1 杯（100克）/每日 体重 20 磅（9.1 公斤）：1 1/2 杯（150克）/每日 体重 30 磅（14 公斤）：2 1/4 杯（225克）/每日 体重 40 磅（18 公斤）：2 2/3 杯（265克）/每日 体重 50 磅（23 公斤）：3 1/4 ', score: 72, grade: 'B', reliability: 'unusable', coverage: 63  },
    { name: '希尔斯 大型高齡犬糧 12KG', species: '犬', price: null,
      ingredients: '鸡肉粉，大麦米粉，啤酒米，全谷物小麦，全谷物玉米，全谷物高粱，全谷物燕麦，鸡肉脂肪，甜菜浆，大豆粉，鸡肉肝味，大豆油，乳酸，亚麻籽， 氯化钾，碳酸钙，碘化盐，氯化胆碱，维生素（维生素E补充剂，L-抗壞血酸-2-多磷酸酯（维生素C的来源），烟酸补充剂，单硝酸硫胺素，维生素A补充剂， 泛酸钙，核黄素补充剂，生物素，维生素B12补充剂，盐酸吡rid醇，叶酸，维生素D3补充剂，L-赖氨酸，矿物质（硫酸亚铁，氧化锌，硫酸铜，氧化锰，碘酸钙，亚硒酸钠）， 牛磺酸，DL-蛋氨酸，燕麦纤维，混合生育酚新鲜度，天然香料，左旋肉碱，β-胡萝卜素，苹果，西兰花，胡萝卜，蔓越莓，青豆。 官方網頁 https://www.hillspet.hk/zh-hk', score: 84, grade: 'A', reliability: 'ok', coverage: 89  },
    { name: 'Purina Cat Chow 普瑞納 妙多乐 成猫 15lb', species: '猫', price: null,
      ingredients: '鸡肉副产物粉、研磨黄玉米粉、玉米麸质粉、全谷小麦、米、大豆粉、牛脂（含维生素E）、鸡肉、鱼粉、香料（含鸡肝）、磷酸、碳酸钙、氯化钠、氯化钾、氯化胆碱、矿物质（硫酸锌, 硫酸亚铁, 硫酸锰, 硫酸铜, 碘酸钙, 亚硒酸钠）、牛磺酸、维生素（E, 烟碱酸, 本多酸钙, B1, B2, B12, B6, 叶酸, D3, 生物素, K）、DL-蛋胺酸、食用红色四十号、食用黄色4号、食用蓝色2号 营养分析 蛋白质 32% 脂肪 12% 纤维 3% 水分 12% 钙 1.1% 磷 0.9% 硒 亚麻油酸 1.25% 牛磺酸 0.15% 维生素A 维生素E 喂食方法: 2.幼猫：3~4周齡即可开始啃咬固体食物, 建議將本产品润湿软化, 让您的幼猫可随時食用，直到幼猫成長到6-8周齡完全斷奶为止:當幼猫斷奶後，可繼续提供略微湿软或干燥的本产品。 3.孕哺猫：本产品可提供孕哺期所需的额外营养需求。孕期的母猫食物攝取量可能会有所改变(2-4倍),因此必须提供母猫所需营养以维持理想体重。 *有关幼猫及孕哺猫每日所需攝食量，建議詢問专业獸医師 请参考建議喂饲表, 以決定每日喂饲量', score: 34, grade: 'F', reliability: 'ok', coverage: 78  },
    { name: 'Purina Dog Chow 普瑞納 康多乐 成犬 32lb', species: '犬', price: null,
      ingredients: '全麦玉米、肉骨粉、玉米蛋白粉、混合生育酚醃制奶油、豆粕、鸡副产品粉、鸡蛋和鸡肉香料、全麦小麦、天然香料、盐、氯化钾、碳酸钙、 L-赖氨酸盐酸盐、氯化胆碱、磷酸一钙和磷酸二钙、矿物质（硫酸锌、硫酸亚铁、硫酸锰、硫酸铜、碘酸钙、亚硒酸钠）、维生素（维生素E补充剂、烟碱酸（维生素B-3）、维生素A补充剂、泛酸钙（维生素B-5）、盐酸吡哆醇（维生素B-6）、维生素B-12 补充剂、单硝酸硫胺素（维生素B -1）、维生素D-3 补充剂、核黄素补充剂（维生素B-2）、甲萘醌亚硫酸氫钠复合物（维生素K）、叶酸（维生素B-9）、生物素（维生素B -7））、黄6、L-色氨酸、黄5、红40、蓝2、大蒜油 营养分析: 蛋白质 21% 脂肪 10% 纤维 4.5% 水分 12% 钙 1% 磷 0.8% 亚麻油酸 1.5% 牛磺酸 0.15% 维生素A 维生素E', score: 51, grade: 'C', reliability: 'unusable', coverage: 62  },
    { name: 'Mon Petit 鲜味湯系列 40G x 12包一盒', species: '犬', price: null,
      ingredients: '海鲜(鱼提取物、白鱼提取物)、植物油、调味料、增稠剂、酸化剂、维生素E 白汁纯湯-雙鱼鲜味 原料组成: 海鲜(鱼提取物、白鱼提取物)、牛奶、植物油、调味料、增稠剂、酸化剂、著色剂 吞拿鱼及鲣鱼 原料组成: 吞拿鱼、仿蟹肉、鲣鱼、鱼提取物、增稠剂、水、维生素E 吞拿鱼及白飯鱼 原料组成: 吞拿鱼、仿蟹肉、銀鱼、鱼提取物、增稠剂、水、维生素E', score: 82, grade: 'A', reliability: 'unusable', coverage: 54  },
    { name: 'Mon Petit 主食猫干糧什錦鱼口味 600G', species: '猫', price: null,
      ingredients: '谷类（玉米、玉米蛋白、小麦、米等）、肉类（鸡肉粉等）、动物性油脂、鱼介类（鲔鱼、鲣鱼、鲑鱼）、蛋白质水解物、风味混合物（鲷鱼、小鱼等）、矿物质（钙、磷、钾、钠、氯化物、铁、铜、锰、锌、碘、硒）、维生素（A、E、K、B1、B2、泛酸、烟碱酸、B6、叶酸、生物素、B12、胆碱）、氨基酸（甲硫氨酸、牛磺酸）、著色剂（焦糖色素、类胡萝卜素色素）', score: 14, grade: 'F', reliability: 'ok', coverage: 93  },
    { name: 'Mon Petit 主食猫干糧去毛球配方 600G', species: '猫', price: null,
      ingredients: '谷类（玉米、玉米蛋白、米、小麦、燕麦等）、肉类（鸡肉粉等）、大豆粉、动物性油脂、食物纤维、蛋白质水解物、鱼介类（鲔鱼、鲣鱼）、风味混合物（鲷鱼、海藻等）、矿物质（钙、磷、钾、钠、氯化物、铁、铜、锰、锌、碘、硒）、维生素（A、E、K、B1、B2、泛酸、烟碱酸、B6、叶酸、生物素、B12、胆碱）、氨基酸（甲硫氨酸、牛磺酸）、著色剂（焦糖色素、类胡萝卜素色素）', score: 14, grade: 'F', reliability: 'ok', coverage: 94  },
    { name: '韓国 Natural Signature 鸭肉天然有机配方狗糧 5.6KG', species: '犬', price: null,
      ingredients: '鸭肉粉，有机稻米，有机糙米，有机玉米，有机燕麦，有机大麦，天然香料，有机甜菜浆，鸡油，有机芝麻渣，有机向日葵粉，有机亚麻籽，有机向日葵種子，有机绿豆，有机荞麦，有机红薯，有机胡萝卜，有机南瓜，有机南瓜籽，维生素(A，D3，E，B1，B2，维生素B复合物，烟酸，B6，叶酸，生物素，B12)，矿物质 (铁，铜，锰，锌，磷，碘，钴，硒)，磷酸钙，低聚果糖，胆碱-Cl，丝兰提取物，碳酸钙，迷迭香提取物，维生素C，赖氨酸，蛋氨酸 营养分析 粗蛋白质 26% 粗脂肪 10% 粗纤维 6% 水份 11% 粗灰质 8% 钙 1% 磷 0.4%', score: 86, grade: 'A', reliability: 'ok', coverage: 97  },
    { name: '韓国 Natural Signature 鸭肉天然有机配方狗糧 1.8KG', species: '犬', price: null,
      ingredients: '鸭肉粉，有机稻米，有机糙米，有机玉米，有机燕麦，有机大麦，天然香料，有机甜菜浆，鸡油，有机芝麻渣，有机向日葵粉，有机亚麻籽，有机向日葵種子，有机绿豆，有机荞麦，有机红薯，有机胡萝卜，有机南瓜，有机南瓜籽，维生素(A，D3，E，B1，B2，维生素B复合物，烟酸，B6，叶酸，生物素，B12)，矿物质 (铁，铜，锰，锌，磷，碘，钴，硒)，磷酸钙，低聚果糖，胆碱-Cl，丝兰提取物，碳酸钙，迷迭香提取物，维生素C，赖氨酸，蛋氨酸 营养分析 粗蛋白质 26% 粗脂肪 10% 粗纤维 6% 水份 11% 粗灰质 8% 钙 1% 磷 0.4%', score: 86, grade: 'A', reliability: 'ok', coverage: 97  },
    { name: 'Feline Natural 脱水冻干生肉 320G', species: '犬', price: null,
      ingredients: '鸡肉，羊心，羊腰，羊肝，羊血，亚麻籽，紐西兰青口，海藻粉，牛磺酸，维生素E，氧化镁，锌蛋白，铜蛋白，锰蛋白，维生素B1，维生素D3，叶酸保证成分分析：粗蛋白质(最低) 48%粗脂肪(最低) 31%粗纤维(最高) 1%水分(最高) 8%牛磺酸(最低) 0.52% 羊肉三文鱼盛宴 原料组成:羊心，三文鱼，羊腰，羊肝，羊血，亚麻籽，紐西兰青口，海藻粉，牛磺酸，维生素E，氧化镁，锌蛋白，铜蛋白，锰蛋白，维生素B1，维生素D3，叶酸保证成分分析：保证成分分析粗蛋白质(最低) 30%粗脂肪(最低) 26.4%粗纤维(最高) 0.7%水分(最高) 8%牛磺酸(最低) 0.45% 牛肉蓝尖尾鳕鱼盛宴原料组成: 鸡肉，羊心，羊腰，羊肝，羊血，亚麻籽，紐西兰青口，海藻粉，牛磺酸，维生素E，氧化镁，锌蛋白，铜蛋白，锰蛋白，维生素B1，维生素D3，叶酸保证成分分析：粗蛋白质(最低) 48%粗脂肪(最低) 31%粗纤维(最高) 1%水分(最高) 8%牛磺酸(最低) 0.52% 牛肉盛宴 原料 牛肉、牛肚、牛心、牛肾、牛肝、牛脾、牛血、新西兰青口贝、鱼油、亚麻籽片、葵花籽油、磷酸二钾、海带、食盐、牛磺酸、维生素E补充剂、氧化镁 ，蛋白酸锌，蛋白酸铜，蛋白酸锰，单硝酸硫胺素，叶酸，维生素 D3 补充剂。保证分析最低粗蛋白 40%最低粗脂肪 40%最大粗纤维 2.5%最大水分 8%最大牛磺酸 0.3% 羊肉盛宴原', score: 78, grade: 'B', reliability: 'ok', coverage: 94  },
    { name: 'Feline Natural 脱水冻干生肉 800G', species: '犬', price: null,
      ingredients: '鸡肉，羊心，羊腰，羊肝，羊血，亚麻籽，紐西兰青口，海藻粉，牛磺酸，维生素E，氧化镁，锌蛋白，铜蛋白，锰蛋白，维生素B1，维生素D3，叶酸保证成分分析：粗蛋白质(最低) 48%粗脂肪(最低) 31%粗纤维(最高) 1%水分(最高) 8%牛磺酸(最低) 0.52% 羊肉三文鱼盛宴 原料组成:羊心，三文鱼，羊腰，羊肝，羊血，亚麻籽，紐西兰青口，海藻粉，牛磺酸，维生素E，氧化镁，锌蛋白，铜蛋白，锰蛋白，维生素B1，维生素D3，叶酸保证成分分析：保证成分分析粗蛋白质(最低) 30%粗脂肪(最低) 26.4%粗纤维(最高) 0.7%水分(最高) 8%牛磺酸(最低) 0.45% 牛肉蓝尖尾鳕鱼盛宴 原料组成: 鸡肉，羊心，羊腰，羊肝，羊血，亚麻籽，紐西兰青口，海藻粉，牛磺酸，维生素E，氧化镁，锌蛋白，铜蛋白，锰蛋白，维生素B1，维生素D3，叶酸保证成分分析：粗蛋白质(最低) 48%粗脂肪(最低) 31%粗纤维(最高) 1%水分(最高) 8%牛磺酸(最低) 0.52%', score: 66, grade: 'B', reliability: 'ok', coverage: 100  },
    { name: 'Signature 7 猫咪营养肉湯罐罐 70g', species: '猫', price: null,
      ingredients: '鸡肉、虾仁、大豆油、添加剂、酵母提取物、维生素及矿物质、金枪鱼提取物、瓜尔胶、牛磺酸、鲑鱼油 星期二 TUE 吞拿鱼+巴沙鱼主食罐 增強免疫 原料组成: 吞拿鱼、巴沙鱼、大豆油、添加剂、酵母提取物、维生素及矿物质、金枪鱼提取物、瓜尔胶、牛磺酸、L-赖氨酸 星期三 WED 鸡肉+三文鱼 体重控制 原料组成: 鸡肉、三文鱼、大豆油、添加剂、酵母提取物、维生素和矿物质、金枪鱼提取物、瓜尔胶、牛磺酸、益生元 星期四 THU 鲭鱼+非洲鯽 骨骼健康 原料组成: 吞拿鱼、鲷鱼、大豆油、添加剂、酵母提取物、维生素和矿物质、金枪鱼提取物、瓜尔胶、牛磺酸、鲔鱼油 星期五 FRI 鲭鱼+虾+蟹柳 消化及肠道健康 原料组成: 鲭鱼、羅非鱼、大豆油、添加剂、酵母提取物、维生素和矿物质、金枪鱼提取物、瓜尔胶、牛磺酸、硫酸葡萄糖 星期六 SAT 鸡肉+鱼浆 肝脏护理 原料组成: 鸡肉、蟹肉棒、大豆油、添加剂、酵母提取物、维生素和矿物质、金枪鱼提取物、瓜尔胶、牛磺酸、左旋肉碱 星期日 SUN 吞拿鱼+龙利鱼 泌尿健康', score: 66, grade: 'B', reliability: 'unusable', coverage: 69  },
    { name: '楓叶 OO Dog 無谷物犬用 鸡肉罐系列 250g', species: '犬', price: null,
      ingredients: '鸡肉、水、胡萝卜、南瓜、木薯淀粉、金枪鱼提取物 OO2 鸡肉+鸭肉 原料组成： 鸡肉、水、鸭肉、胡萝卜、南瓜、木薯淀粉、金枪鱼提取物 OO3 鸡肉+鲭鱼 原料组成： 鸡肉、水、鲭鱼、胡萝卜、南瓜、木薯淀粉、金枪鱼提取物 OO4 鸡肉+羊肉 原料组成： 鸡肉、水、羊肉、胡萝卜、南瓜、木薯淀粉、金枪鱼提取物 OO5 鸡肉+吞拿鱼 原料组成： 鸡肉、水、吞拿鱼、胡萝卜、南瓜、木薯淀粉、金枪鱼提取物 OO6 鸡肉+牛肉 原料组成： 鸡肉、水、牛肉、胡萝卜、南瓜、木薯淀粉、金枪鱼提取物 保证分析： 粗蛋白质(最低)：10 % 粗脂肪(最低)：5 % 粗纤维(最高)：1 % 水分(最高)：80 % 灰分(最高)：3 % 喂食建議： 幼犬重<1-5公斤：每日建議喂食量1/16 – 2/16罐 幼犬重5-10公斤：每日建議喂食量2/16 – 3/16罐 成犬重<5-10公斤：每日建議喂食量2/16 – 3/16罐 成犬重10-20公斤：每日建議喂食量3/16 – 6/16罐 未开封请置于陰涼干燥处；开封後须冷藏，並于24小時內食用完畢。', score: 61, grade: 'C', reliability: 'unusable', coverage: 63  },
    { name: '希尔思 成猫泌尿道健康及去毛球糧 3.5lb', species: '猫', price: null,
      ingredients: '鸡肉、全谷小麦、玉米蛋白粉、猪油、纤维素粉、小麦蛋白质、鸡肝口味、干菜頰渣、大豆油、乳酸、硫酸钙、鱼油、氯化胆碱、氯化钾、L-赖氨酸、碘盐酸钙、硫酸二钙、牛磺酸、维生素（维生素E补充剂、维生素C源（L-抗壞血酸-2-多聚磷酸盐）、烟酸补充剂、硝酸硫胺素、维生素A补充剂、泛酸钙、核黄素补充剂、生物素、维生素B12补充剂、盐酸吡哆醇、叶酸、维生素D3补充剂）、柠檬酸钾、矿物质（硫酸亚铁、氧化锌、硫酸铜、氧化锰、碘酸钙、亚硒酸钠）、L-肉碱、混合生育酚保鲜剂、天然香料、青豆、苹果、蔓越莓、胡萝卜、西兰花、β-胡萝卜素。', score: 44, grade: 'D', reliability: 'ok', coverage: 94  },
    { name: '希尔思 成猫泌尿道健康及去毛球糧 15.5lb', species: '猫', price: null,
      ingredients: '鸡肉、全谷小麦、玉米蛋白粉、猪油、纤维素粉、小麦蛋白质、鸡肝口味、干菜頰渣、大豆油、乳酸、硫酸钙、鱼油、氯化胆碱、氯化钾、L-赖氨酸、碘盐酸钙、硫酸二钙、牛磺酸、维生素（维生素E补充剂、维生素C源（L-抗壞血酸-2-多聚磷酸盐）、烟酸补充剂、硝酸硫胺素、维生素A补充剂、泛酸钙、核黄素补充剂、生物素、维生素B12补充剂、盐酸吡哆醇、叶酸、维生素D3补充剂）、柠檬酸钾、矿物质（硫酸亚铁、氧化锌、硫酸铜、氧化锰、碘酸钙、亚硒酸钠）、L-肉碱、混合生育酚保鲜剂、天然香料、青豆、苹果、蔓越莓、胡萝卜、西兰花、β-胡萝卜素。', score: 44, grade: 'D', reliability: 'ok', coverage: 94  },
    { name: 'Royal Canin - 獸医配方 - (Medium Dogs) 中型老犬处方干糧 10KG', species: '犬', price: null,
      ingredients: '玉米、脱水家禽蛋白、小麦粉、小麦、植物纤维、玉米粉、动物脂肪、脱水猪肉蛋白*、玉米面筋、水解动物蛋白、甜菜浆、矿物质、鱼油、豆油、幹番茄浆（番茄红素的来源) (0.84%)、低聚果糖、琉璃苣油、萬壽菊提取物（叶黄素的来源）。*LIP：因其非常高的消化率而选择的蛋白质。 添加剂（每公斤）： 营养添加剂：维生素 A：29 ，维生素 D3： ，铁（3b103）：39 毫克，碘（3b201，3b202）：3.9 毫克，铜（3b405，3b406）：12 毫克，锰（3b502，3b504） : 50 毫克, 锌 (3b603, 3b605, 3b606): 137 毫克, 硒 (3b801, 3b811, 3b812): 0.08 毫克 - 技术添加剂: 沉积来源的斜发沸石: 5 克, 三磷酸五钠: 3.5 克, 卵磷脂：1.6 克 - 感官添加剂：茶提取物（多酚来源）：150 毫克 - 防腐剂 - 抗氧化剂。 成分分析： 蛋白质：23.0% - 脂肪含量：14.0% - 粗灰分：5.7% - 粗纤维：7.2%。', score: null, grade: null, reliability: 'unusable', coverage: null  },
    { name: 'Royal Canin - 獸医配方 - 成犬絕育配方湿包 100g (原箱12包)', species: '犬', price: null,
      ingredients: '肉类和动物衍生物、谷物、植物来源的衍生物、植物性蛋白质提取物、油和脂肪、矿物质添加剂（每公斤）：营养添加剂：维生素 D3： 、铁：10 毫克、碘：0.24 毫克、铜：1.9 毫克、锰：3 毫克、锌：30 毫克 - 技术添加剂：沉积成因的斜发沸石：2 克。分析原料组成：蛋白质：8.5%，脂肪含量：2.5%，粗纤维：1.3%，EPA/DHA：0.059%。', score: 64, grade: 'C', reliability: 'ok', coverage: 75  },
    { name: 'V Plus 成猫海鲜味 8kg', species: '猫', price: null,
      ingredients: '玉米、黄豆、鱼肉粉、小麦麸、木薯、鸡脂、吞拿鱼油、香料、维生素与矿物质、牛磺酸、 尤卡植物提取物、锌氨基酸复合物、抗氧化剂', score: 43, grade: 'D', reliability: 'low', coverage: 67  },
    { name: '加好宝 ClassicPets 羊肉味狗糧 15kg', species: '犬', price: null,
      ingredients: '玉米、豆粕、鸡肉粉、木薯、米糠、鸡油、矿物质（钙、磷、钾、氯、钠、铁、铜、锌、锰、碘、硒）、维生素（A、D、E、胆碱、B3、B5、B1、B2、B6、叶酸、B12）、抗氧化剂 羊肉味 原料组成: 玉米、豆粕、木薯、米糠、鸡肉粉、鸡油、矿物质（钙、磷、钾、氯、钠、铁、铜、锌、锰、碘、硒）、羊肉粉、维生素（A、D、E、胆碱、B3、B5、B1、B2、B6、叶酸、B12）、抗氧化剂', score: 44, grade: 'D', reliability: 'ok', coverage: 88  },
    { name: 'Milkies 迷你猫猫牛奶 (15g x 20杯)', species: '猫', price: null,
      ingredients: '美容配方含锌 ：牛奶和乳衍生物、水果（0.1%） 活力配方含牛磺酸：牛奶和乳衍生物、谷物（0.1 % 麦芽）、水果（0.1 %） 平衡配方含维生素D+E：牛奶和乳衍生物、绿茶（0.15%） 和諧配方含麦芽：牛奶和乳衍生物、水果（0.1%）、谷物（0.1%麦芽） 蔬果混合口味 原料组成： 牛磺酸和蔬菜的"力量"：牛奶和乳衍生物、蔬菜（0.05%甜菜根） 维他命的"快乐"：牛奶和乳衍生物、蔬菜（0.09 % 胡萝卜） 熱带水果的"激情"：牛奶和乳衍生物、水果（0.12%菠萝） 野生浆果的"冒險"：牛奶和乳衍生物、水果（0.09%越橘） 营养分析： 蛋白质：6% 脂肪：7.5% 粗纤维：0.2% 粗灰分：1.5% 水分：76%', score: 72, grade: 'B', reliability: 'ok', coverage: 75  },
    { name: 'Me-O 咪歐 幼滑肉泥啾咪棒 15g x 4條', species: '犬', price: null,
      ingredients: '鸡肝、鸡肉、鸡肉⻣、添加剂、鸡油、修饰淀粉、胶凝剂、维生素 (维生素E )、矿 产品成分 物质(锌 )、DL-蛋氨酸（蛋氨酸）、牛磺酸、绿茶提取物 鸡肉南瓜口味 产品原料组成 : 鸡肉、鸡肝、南瓜、鸡油、添加剂、胶凝剂、修饰淀粉、膳⻝纤维、矿物质(锌 )、牛磺酸、DL-蛋氨酸（蛋氨酸）、⻝用色素 蟹肉口味 产品原料组成 : 鸡肉、鸡肝、鸡肉⻣、蟹粉、添加剂、鸡油、益生元(果寡糖)、修饰淀粉、胶凝剂、维生素(维生素E )、矿物质(锌 )、DL-蛋氨酸（蛋氨酸）、牛磺酸 三文鱼口味 产品原料组成 : 鸡肉、鸡肝、三文鱼粉、鸡肉⻣、水解三文鱼蛋白、鸡油、添加剂、修饰淀粉、胶凝剂、维生素(维生素E )、矿物质(锌 )、 DL-蛋氨酸（蛋氨酸）、牛磺酸、⻝用色素 鲣鱼口味 产品原料组成 : 鸡肉、鸡肝、鸡肉⻣、鲣鱼粉、纤维素、添加剂、鸡油、修饰淀粉、胶凝剂、维生素（维生素E ）、矿物质（锌 ）、DL-蛋氨酸（蛋氨酸）、牛磺酸 吞拿鱼扇贝口味 产品原料组成 : 吞拿鱼、扇贝提取物、胶凝剂、鸡油、修饰淀粉、牛磺酸、矿物质(锌 )、DL-蛋氨酸（蛋氨酸）、胶原蛋白、葡萄糖胺 吞拿鱼番茄口味 产品原料组成 : 吞拿鱼、番茄、鸡油、添加剂、胶凝剂、修饰淀粉、海藻粉、矿物质(锌 )、牛磺酸、DL-蛋氨酸（蛋氨酸）、⻝用色素 吞拿鱼羊奶口味 产品原料组成 : 吞拿鱼、羊奶、鸡油、添加剂、胶凝剂、修饰淀粉、', url: 'https://www.tbapet.com/zh-hant/products/csmeo-000-01', score: 97, grade: 'A', reliability: 'ok', coverage: 95  },
    { name: '韓国SARR - CAT SAND 2.0mm 18L', species: '猫', price: null,
      ingredients: '100%天然来源，安全無毒。🌱 🍊食品级豌豆纤维： * 高吸水性：迅速吸收液体，保持猫砂盆的干燥，避免潮湿和气味滋生。💧 * 舒适觸感：豌豆纤维柔软，提供猫咪舒适的如廁環境。😺 🍊功效： * **99% 去除異味能力，零異味煩惱！**🚫 * **超高吸水量，迅速凝結！**⚡ * **低粉塵工藝，確保家中不会变沙漠**🏜️ * **100% 天然，無需擔心誤食风險！**⚠️ * **約 8-12mm 的猫砂長度，给猫咪最舒适的踩踏感！**👣 * **可溶于水，冲马桶無負擔，遇水瞬間凝結！**🚽💨 輕松鏟除、快速冲洗，超強抗菌功能与高效除味，让你和毛孩的生活更環保、更健康！🌍❤️', score: 73, grade: 'B', reliability: 'unusable', coverage: 4  },
    { name: 'Jinny Complete 無谷物营养主食猫餐包 70g', species: '猫', price: null,
      ingredients: '野生吞拿鱼、大豆油、维生素、矿物质、凝胶剂、鲣鱼干、增強剂、瓜尔豆胶、鱼油、牛磺酸。 成分分析：蛋白质不少于7%、脂肪不少于4%、粗纤维不少于1%、灰分不多于2.5%、水份不多于85% 吞拿鱼 + 鲭鱼啫喱配方 （补充维生素） Jinny Complete 吞拿鱼 + 鲭鱼配方，满足您爱猫的维生素需求。- 富含复合维生素，有助于降低维生素缺乏症的风險。- 加入牛磺酸，促进猫咪健康成長。- 以天然水域捕撈的野生吞拿鱼制成。- 富含 Omega-3 脂肪酸，支持猫咪健康发育。- 美味健康，不添加盐、糖、人工色素、防腐剂、麸质、谷物或动物副产品。 原料组成：野生吞拿鱼、大豆油、鲭鱼、维生素、矿物质、凝胶剂、增強剂、瓜尔豆胶、鱼油、牛磺酸。 成分分析：蛋白质不少于7%、脂肪不少于4%、粗纤维不少于1%、灰分不多于2.5%、水份不多于85% 吞拿鱼 （增強免疫力） - 富含果寡糖 (FOS)，增強免疫系统，平衡消化道- 富含抗氧化维生素 A- 採用天然水域野生吞拿鱼制成- 富含 Omega-3 脂肪酸，促进猫咪健康发育- 美味健康，不添加盐、糖、色素、防腐剂、麸质、谷物和动物副产品原料组成：野生吞拿鱼、大豆油、维生素、矿物质、凝胶剂、增強剂、瓜尔胶、鱼油、果寡糖、牛磺酸。成分分析：蛋白质不少于7%、脂肪不少于4%、粗纤维不少于1%、灰分不多于2.5%、水份不多于85%​ 吞拿鱼 + 三文鱼啫', score: 80, grade: 'A', reliability: 'low', coverage: 65  },
    { name: 'Schesir 雪詩雅 猫主食罐 - 啫喱系列 85G', species: '猫', price: null,
      ingredients: '吞拿鱼 51%、鲈鱼 4%、白米 1.5%、精炼葵花籽油 2%、矿物质 吞拿鱼海鲷飯 主要原料组成: 吞拿鱼 51%、海鲷 4%、白米 1.5%、精炼葵花籽油 2%、矿物质 吞拿鱼三文鱼飯 主要原料组成: 吞拿鱼 51%、三文鱼 4%、白米 1.5%、精炼葵花籽油 2%、矿物质 吞拿鱼白飯鱼飯 主要原料组成: 吞拿鱼 51%、白飯鱼 4%、米飯 1.5%、精炼葵花籽油 2%、矿物质 吞拿鱼蟹柳飯 主要原料组成: 吞拿鱼 51%、蟹柳(鱼浆) 4%、米飯 1.5%、精炼葵花籽油 2%、矿物质 吞拿鱼飯 主要原料组成: 吞拿鱼 55%、白米 1.5%、精炼葵花籽油 2%、矿物质 吞拿鱼鲜虾飯 主要原料组成: 吞拿鱼 51%、鲜虾 4%、白米 1.5%、精炼葵花籽油 2%、矿物质 吞拿鱼鸡丝飯 主要原料组成: 吞拿鱼 51%、鸡柳 4%、白米 1.5%、精炼葵花籽油 2%、矿物质 三文鱼飯 主要原料组成: 三文鱼 55%、白米 1.5%、精炼葵花籽油 2%、矿物质 营养分析: 粗蛋白质≥11.0% 粗纤维≤0.5% 粗脂肪≥2.5% 粗灰分≤1% 水分≤84.0%', score: 49, grade: 'D', reliability: 'unusable', coverage: 68  },
    { name: '酷客 全价成年期犬粮（经典）', species: '犬', price: null,
      ingredients: '玉米、大米、小麦、鸭肉粉、鸡肉粉、牛肉粉、牛肉骨粉、鸡油、牛油、甜菜粕、宠物饲料复合调味料。添加剂组成：维生素A、维生素C、维生素E、维生素D3、硫酸锌、氯化胆碱、氨基酸铁络合物、氨基酸锌络合物、抗氧化剂、山梨酸钾、硫酸锰、硫酸铜、氯化钠。', url: 'http://www.xtpaide.com/kuake2020/kuake-product-classic-da20.html', score: 33, grade: 'F', reliability: 'ok', coverage: 100  },
    { name: '酷客 全价幼年期、妊娠期、哺乳期犬粮夸克宠物食品官方网站（经典）', species: '犬', price: null,
      ingredients: '玉米、大米、小麦、鸭肉粉、鸡肉粉、牛肉粉、牛肉骨粉、鸡油、牛油、甜菜粕、宠物饲料复合调味料。添加剂组成：维生素A、维生素E、维生素D3、维生素C、硫酸锌、氯化胆碱、氨基酸铁络合物、氨基酸锌络合物、抗氧化剂、山梨酸钾、氯化钠、硫酸锰、硫酸铜。', url: 'http://www.xtpaide.com/kuake2020/kuake-product-classic-dy.html', score: 33, grade: 'F', reliability: 'ok', coverage: 100  },
    { name: '酷客 全价幼年期、妊娠期、哺乳期犬粮（经典）', species: '犬', price: null,
      ingredients: '玉米、大米、小麦、鸡肉粉、鸭肉粉、牛肉粉、牛肉骨粉、鸡油、牛油、甜菜粕、宠物饲料复合调味料。添加剂组成：维生素A、维生素C、维生素E、维生素D3、硫酸锌、氯化胆碱、氨基酸铁络合物、氨基酸锌络合物、抗氧化剂、山梨酸钾、氯化钠、硫酸锰、硫酸铜。', url: 'http://www.xtpaide.com/kuake2020/kuake-product-classic-dy20.html', score: 33, grade: 'F', reliability: 'ok', coverage: 100  },
    { name: '酷客 全价幼年期、妊娠期、哺乳期犬粮 奶糕（经典）', species: '犬', price: null,
      ingredients: '玉米、大米、小麦、鸭肉粉、鸡肉粉、牛肉粉、牛肉骨粉、鸡油、牛油、甜菜粕、宠物饲料复合调味料、蛋粉。添加剂组成：维生素A、维生素C、维生素E、维生素D3、硫酸锌、氯化胆碱、氨基酸铁络合物、氨基酸锌络合物、抗氧化剂、山梨酸钾、硫酸锰、硫酸铜、氯化钠。', url: 'http://www.xtpaide.com/kuake2020/kuake-product-classic-dym.html', score: 33, grade: 'F', reliability: 'ok', coverage: 100  },
    { name: '酷客 全价猫粮 牛肉味（经典）', species: '猫', price: null,
      ingredients: '玉米、大米、小麦、鸭肉粉、鸡肉粉、牛肉粉、牛肉骨粉、牛油、鸡油、甜菜粕、宠物饲料复合调味料、奶酪。添加剂组成：维生素A、维生素C、维生素E、维生素D3、硫酸锌、氯化胆碱、氨基酸铁络合物、氨基酸锌络合物、抗氧化剂、山梨酸钾、氯化钠、硫酸锰、硫酸铜、牛磺酸。', url: 'http://www.xtpaide.com/kuake2020/kuake-product-classic-cb.html', score: 31, grade: 'F', reliability: 'ok', coverage: 100  },
    { name: '酷客 全价猫粮 鱼肉味（经典）', species: '猫', price: null,
      ingredients: '玉米、大米、小麦、鸭肉粉、鸡肉粉、牛肉粉、牛肉骨粉、牛油、鸡油、鱼粉、甜菜粕、宠物饲料复合调味料、奶酪。添加剂组成：维生素A、维生素C、维生素E、维生素D3、硫酸锌、氯化胆碱、氨基酸铁络合物、氨基酸锌络合物、抗氧化剂、山梨酸钾、硫酸锰、硫酸铜、氯化钠、牛磺酸。', url: 'http://www.xtpaide.com/kuake2020/kuake-product-classic-cf.html', score: 31, grade: 'F', reliability: 'ok', coverage: 100  },
    { name: '酷客 全价幼年期猫粮（经典）', species: '猫', price: null,
      ingredients: '玉米、大米、小麦、鸭肉粉、鸡肉粉、牛肉粉、牛肉骨粉、牛油、鸡油、鱼粉、甜菜粕、宠物饲料复合调味料、奶酪。添加剂组成：牛磺酸、维生素A、维生素D3、维生素E、酵母硒、硫酸锌、氯化胆碱、氨基酸铁络合物、氨基酸锌络合物、山梨酸钾、抗氧化剂、硫酸锰、硫酸铜、氯化钠。', url: 'http://www.xtpaide.com/kuake2020/kuake-product-classic-cy.html', score: 31, grade: 'F', reliability: 'ok', coverage: 100  },
    { name: '顶诺 全价猫粮（经典）', species: '猫', price: null,
      ingredients: '金枪鱼（20%）、鲜鸡肉（10%）、鲜鸭肉（6%）、玉米、糙米、全小麦粉、牛肉粉、鸭肉粉、鸡肉粉、三文鱼粉、牛肉骨粉、牛油、鸡油、甜菜粕、宠物饲料复合调味料、蛋黄粉、全脂羊乳粉（3%）、车前子（0.5%）、奶酪、蔓越莓粉(0.4%)、螺旋藻粉、丝兰粉。添加剂组成：牛磺酸、维生素A、维生素C、维生素D3、维生素E、烟酸、酵母硒、硫酸锌、氯化胆碱、山梨酸钾、抗氧化剂、氨基酸铁络合物、氨基酸锌络合物、硫酸锰、硫酸铜、氯化钠。', url: 'http://www.xtpaide.com/dingnuo2020/dingnuo-product-classic-cf.html', score: 69, grade: 'B', reliability: 'ok', coverage: 100  },
    { name: '顶诺 全价全期犬粮（经典）', species: '犬', price: null,
      ingredients: '牛肉粉（25%）、鸡肉粉（8%）、玉米、大米、小麦、牛肉骨粉、鸡油、牛油、甜菜粕、鸭肉粉、宠物饲料复合调味料、蛋黄粉（4%）、全脂羊乳粉（3%）、奶酪、丝兰粉。添加剂组成：维生素A、维生素C、维生素D3、维生素E、叶酸、山梨酸钾、抗氧化剂、氯化胆碱、酵母硒、氨基酸锌络合物、氨基酸铁络合物、硫酸铜、硫酸锰、硫酸锌、氯化钠。', url: 'http://www.xtpaide.com/dingnuo2020/dingnuo-product-classic-2qjq.html', score: 58, grade: 'C', reliability: 'ok', coverage: 100  },
    { name: '顶诺 全价成犬粮 鸭肉味（经典）', species: '犬', price: null,
      ingredients: '鸭肉粉、鸡肉粉、大米、玉米、小麦、牛肉粉、牛肉骨粉、牛油、鸡油、甜菜粕、宠物饲料复合调味料、蛋黄粉（2%）、全脂羊乳粉、奶酪。添加剂组成：维生素A、维生素C、维生素D3、维生素E、酵母硒、硫酸锌、氯化胆碱、氨基酸锌络合物、氨基酸铁络合物、山梨酸钾、抗氧化剂、硫酸锰、硫酸铜、氯化钠。', url: 'http://www.xtpaide.com/dingnuo2020/dingnuo-product-classic-da.html', score: 68, grade: 'B', reliability: 'ok', coverage: 100  },
    { name: '顶诺 小型犬发育组合 生长犬、孕犬、哺乳犬专用食品（经典）', species: '犬', price: null,
      ingredients: '玉米、小麦、大米、新鲜牛肉、鸡肉粉、牛肉骨粉、蛋粉、脱乳糖奶粉、甜菜粨、鸡油、DL—蛋氨酸、牛磺酸、维生素（A、B、C、D3、E）、β-胡萝卜素、酵母硒、硫酸锌、氯化胆碱、氨基酸铁络合物、氨基酸锌络合物。', url: 'http://www.xtpaide.com/dingnuo2020/dingnuo-product-classic-dy.html', score: 48, grade: 'D', reliability: 'ok', coverage: 85  },
    { name: '顶诺 全价全犬期犬粮 牛肉味（经典）', species: '犬', price: null,
      ingredients: '鸭肉粉、鸡肉粉、大米、玉米、小麦、牛肉粉、牛肉骨粉、牛油、鸡油、甜菜粕、宠物饲料复合调味料、蛋黄粉（2%）、全脂羊乳粉、奶酪。添加剂组成：维生素A、维生素C、维生素D3、维生素E、酵母硒、硫酸锌、氯化胆碱、氨基酸锌络合物、氨基酸铁络合物、山梨酸钾、抗氧化剂、硫酸锰、硫酸铜、氯化钠。', url: 'http://www.xtpaide.com/dingnuo2020/dingnuo-product-classic-d.html', score: 68, grade: 'B', reliability: 'ok', coverage: 100  },
    { name: '顶诺 全价贵宾犬专用粮 奶酪味（经典）', species: '犬', price: null,
      ingredients: '鸭肉粉、鸡肉粉、大米、玉米、小麦、牛肉粉、牛肉骨粉、牛油、鸡油、甜菜粕、宠物饲料复合调味料、蛋黄粉（2%）、全脂羊乳粉、奶酪。添加剂组成：维生素A、维生素C、维生素D3、维生素E、酵母硒、硫酸锌、氯化胆碱、氨基酸锌络合物、氨基酸铁络合物、山梨酸钾、抗氧化剂、硫酸锰、硫酸铜、氯化钠。', url: 'http://www.xtpaide.com/dingnuo2020/dingnuo-product-classic-dg.html', score: 68, grade: 'B', reliability: 'ok', coverage: 100  }
  ];


  // 启动时用当前字典重算产品库分数，替代硬编码（避免评分规则改动后分数漂移）
  function recalcProductLib() {
    for (const p of PRODUCT_LIB) {
      if (!p.ingredients) continue;
      try {
        const r = analyze(p.ingredients, { name: p.name, price: p.price, species: p.species });
        // 不适用评分的产品（零食/处方粮/保健品）：清分并标记 unusable，搜索/推荐不再展示（2026-11-15 P0）
        if (r.error) {
          p.score = null;
          p.grade = null;
          p.reliability = 'unusable';
          p.coverage = null;
          continue;
        }
        p.score = r.score.total;
        p.grade = r.score.grade;
        // 记录识别质量：unusable 的产品不参与搜索/推荐，避免展示不可信的分数
        p.reliability = r.reliability;
        p.coverage = r.meta && r.meta.coverage;
      } catch (e) { /* 重算失败则保留原始值 */ }
    }
  }

  // 同价位更优替代推荐：同物种、分数更高，价格接近者优先，取 top 3
  // 无更优时降级为「同梯队参考」（分差≤5 内最高分），带 note 提示（2026-08-26 修复高分粮无推荐）
  function findAlternatives(score, price, species) {
    var pool = PRODUCT_LIB.filter(function (p) { return p.species === species && p.reliability !== 'unusable'; });
    if (pool.length === 0) return null;
    var note = null;
    var candidates = pool.filter(function (p) { return p.score > score + 3; });
    if (candidates.length === 0) {
      candidates = pool.filter(function (p) { return p.score >= score - 5 && p.score !== score; });
      if (candidates.length === 0) candidates = pool.filter(function (p) { return p.score !== score; });
      note = '已是库内高分梯队，无更优选择，以下为分数相近参考';
    }
    candidates.sort(function (a, b) {
      // 价格未知的产品永远排在有价格的后面：否则 |null - price| 会被算成 price，
      // 反而比有价格的候选更「接近」，导致推荐位出现「没有价格」的款（2026-10-18 修复）
      if (a.price == null && b.price != null) return 1;
      if (b.price == null && a.price != null) return -1;
      if (price != null && a.price != null && b.price != null) {
        var da = Math.abs(a.price - price), db = Math.abs(b.price - price);
        if (Math.abs(da - db) > 5) return da - db;
      }
      return b.score - a.score;
    });
    // 品牌去重：同一品牌最多 1 款，避免推荐位被单一品牌包场
    // （曾出现：任何犬粮都推荐 3 款「科盛 趣友」，因为它们是唯一的 97A 犬粮且价格都在 ¥10-14）
    var brandKey = function (p) { return p.brand || String(p.name).split(/[\s\u3000]+/)[0]; };
    var picked = [], seenBrand = {};
    var hasPriced = candidates.some(function (p) { return p.price != null; });
    for (var ci = 0; ci < candidates.length && picked.length < 3; ci++) {
      var c = candidates[ci];
      if (hasPriced && c.price == null) continue; // 有价候选优先，无价只在兜底出现
      var bk = brandKey(c);
      if (seenBrand[bk]) continue;
      seenBrand[bk] = 1;
      picked.push(c);
    }
    // 严格候选不足 3 个：放宽分差，用「分数高于本款」的有价产品补足（仍品牌去重）
    if (picked.length < 3) {
      var more = pool.filter(function (p) {
        return p.price != null && p.score > score && picked.indexOf(p) < 0;
      });
      more.sort(function (a, b) {
        if (price != null) {
          var mda = Math.abs(a.price - price), mdb = Math.abs(b.price - price);
          if (Math.abs(mda - mdb) > 5) return mda - mdb;
        }
        return b.score - a.score;
      });
      for (var mi = 0; mi < more.length && picked.length < 3; mi++) {
        var mb = brandKey(more[mi]);
        if (seenBrand[mb]) continue;
        seenBrand[mb] = 1;
        picked.push(more[mi]);
      }
    }
    // 最后兜底：任意候选补足（含无价、允许同品牌），保证永远有推荐
    for (var cj = 0; cj < candidates.length && picked.length < 3; cj++) {
      if (picked.indexOf(candidates[cj]) < 0) picked.push(candidates[cj]);
    }
    return picked.map(function (p) {
      return { name: p.name, price: p.price, score: p.score, grade: p.grade, diff: p.score - score, url: null, note: note };
    });
  }

  // ── 繁体归一（港澳台/进口产品配料表常为繁体：脫水雞肉、鮭魚、胺基酸）──
  // 单字繁→简 + 港台术语→大陆术语。既服务采集入库，也让用户粘贴繁体配料表能正确识别（2026-10-04）
  var T2S_PAIRS = [
    // 肉类/水产
    ['雞', '鸡'], ['鴨', '鸭'], ['魚', '鱼'], ['豬', '猪'], ['鵝', '鹅'], ['鴿', '鸽'], ['鵪', '鹑'], ['鴕', '鸵'],
    ['蝦', '虾'], ['貝', '贝'], ['鮭', '鲑'], ['鯡', '鲱'], ['鱈', '鳕'], ['鯖', '鲭'], ['鰹', '鲣'], ['鯛', '鲷'],
    ['鯷', '鳀'], ['鰻', '鳗'], ['鱸', '鲈'], ['鮪', '鲔'], ['鮑', '鲍'], ['鯧', '鲳'], ['鰈', '鲽'], ['鱒', '鳟'],
    ['鯔', '鲻'], ['鱔', '鳝'],
    // 加工/状态
    ['鮮', '鲜'], ['凍', '冻'], ['乾', '干'], ['脫', '脱'], ['濕', '湿'], ['製', '制'], ['釀', '酿'], ['發', '发'],
    ['濃', '浓'], ['縮', '缩'], ['調', '调'], ['穩', '稳'], ['噴', '喷'], ['霧', '雾'], ['餵', '喂'], ['飼', '饲'],
    ['純', '纯'], ['淨', '净'], ['簡', '简'], ['單', '单'], ['雜', '杂'], ['齊', '齐'], ['統', '统'], ['構', '构'],
    ['機', '机'], ['樣', '样'], ['據', '据'], ['氣', '气'], ['區', '区'], ['園', '园'], ['廠', '厂'], ['號', '号'],
    ['場', '场'], ['點', '点'], ['儲', '储'], ['沖', '冲'], ['溫', '温'], ['療', '疗'], ['屬', '属'], ['勝', '胜'],
    // 营养/矿物
    ['營', '营'], ['養', '养'], ['纖', '纤'], ['維', '维'], ['礦', '矿'], ['鹽', '盐'], ['鹼', '碱'], ['膽', '胆'],
    ['鈣', '钙'], ['鎂', '镁'], ['鋅', '锌'], ['鐵', '铁'], ['銅', '铜'], ['錳', '锰'], ['鉀', '钾'], ['鈉', '钠'],
    ['鈷', '钴'], ['鉻', '铬'], ['質', '质'], ['劑', '剂'],
    // 谷物/植物/果蔬
    ['麥', '麦'], ['穀', '谷'], ['麵', '面'], ['葉', '叶'], ['蘿', '萝'], ['蔔', '卜'], ['蘆', '芦'], ['薈', '荟'],
    ['薑', '姜'], ['絲', '丝'], ['蘭', '兰'], ['車', '车'], ['馬', '马'], ['鈴', '铃'], ['蕎', '荞'], ['亞', '亚'],
    ['蘋', '苹'], ['櫻', '樱'], ['檸', '柠'], ['檬', '檬'], ['龍', '龙'], ['棗', '枣'],
    ['紅', '红'], ['綠', '绿'], ['黃', '黄'], ['藍', '蓝'],
    // 内脏/其他
    ['腸', '肠'], ['腎', '肾'], ['腦', '脑'], ['軟', '软'], ['風', '风'], ['級', '级'],
    // 页面常见（便于采集侧清洗）
    ['貓', '猫'], ['愛', '爱'], ['譜', '谱'], ['讓', '让'], ['寶', '宝'], ['賀', '贺'], ['願', '愿'], ['僅', '仅'],
    ['達', '达'], ['開', '开'], ['關', '关'], ['過', '过'], ['線', '线'], ['設', '设'], ['備', '备'], ['產', '产'],
    ['書', '书'], ['證', '证'], ['擇', '择'], ['選', '选'], ['嚴', '严'], ['優', '优'], ['價', '价'], ['數', '数'],
    ['總', '总'], ['類', '类'], ['註', '注'], ['釋', '释'], ['檢', '检'], ['驗', '验'], ['測', '测'], ['標', '标'],
    ['準', '准'], ['綜', '综'], ['複', '复'], ['費', '费'], ['運', '运'], ['貨', '货'], ['訂', '订'], ['滿', '满'],
    ['島', '岛'], ['碼', '码'], ['頭', '头'], ['鐘', '钟'], ['灣', '湾'], ['藥', '药'], ['處', '处'], ['適', '适'],
    ['體', '体'], ['膚', '肤'],
    // 补充：实际采集暴露的漏字
    ['鷹', '鹰'], ['帶', '带'], ['飛', '飞'], ['薊', '蓟'], ['塊', '块'], ['顆', '颗'], ['藷', '薯'], ['見', '见'],
    ['糞', '粪'], ['變', '变'], ['銷', '销'], ['賣', '卖'], ['買', '买'], ['賞', '赏'], ['禮', '礼'], ['贈', '赠'],
    ['專', '专'], ['業', '业'], ['輸', '输'], ['額', '额'], ['編', '编'], ['詳', '详'], ['細', '细'], ['說', '说'],
    ['閱', '阅'], ['讀', '读'], ['資', '资'], ['訊', '讯'], ['話', '话'], ['聯', '联'], ['絡', '络'], ['們', '们'],
    ['個', '个'], ['會', '会'], ['員', '员'], ['團', '团'], ['隊', '队'], ['歡', '欢'], ['樂', '乐'], ['興', '兴'],
    ['庫', '库'], ['辦', '办'], ['務', '务'], ['請', '请'], ['參', '参'], ['與', '与'], ['給', '给'], ['對', '对'],
    ['於', '于'], ['從', '从'], ['來', '来'], ['這', '这'], ['為', '为'], ['係', '系'], ['獎', '奖'], ['實', '实'],
    ['際', '际'], ['隨', '随'], ['轉', '转'], ['換', '换'], ['進', '进'], ['階', '阶'], ['購', '购'], ['鮮', '鲜'],
    // 第二批（进口配料实测漏字：動物脂肪、麩質、菊苣漿、洋車前子殼）
    ['動', '动'], ['漿', '浆'], ['麩', '麸'], ['殼', '壳'], ['離', '离'], ['國', '国'], ['寵', '宠'], ['醫', '医'],
    ['護', '护'], ['經', '经'], ['報', '报'], ['週', '周'], ['須', '须'], ['續', '续'], ['織', '织'], ['絨', '绒'],
    ['烏', '乌'], ['龜', '龟'], ['堅', '坚'], ['鹹', '咸'], ['癒', '愈'], ['臟', '脏'], ['鬚', '须'], ['髮', '发'],
    ['鎮', '镇'], ['億', '亿'], ['潤', '润'], ['澤', '泽'], ['豐', '丰'], ['縣', '县'], ['鄉', '乡'], ['顯', '显'],
    ['觀', '观'], ['覺', '觉'], ['視', '视'], ['嚐', '尝'], ['緞', '缎'], ['賤', '贱'], ['賺', '赚'], ['爾', '尔'],
    ['驚', '惊'], ['鬆', '松'], ['鮮', '鲜'], ['麗', '丽'], ['積', '积'], ['極', '极'], ['樓', '楼'], ['樣', '样'],
    ['煉', '炼'], ['盞', '盏'], ['飾', '饰'], ['澱', '淀'], ['膠', '胶'], ['銨', '铵'], ['補', '补'], ['術', '术'],
    ['醬', '酱'], ['鋪', '铺'], ['鬱', '郁'], ['桿', '杆'], ['稈', '秆'], ['綜', '综'], ['營', '营'], ['養', '养'], ['賴', '赖'], ['菸', '烟'], ['雞', '鸡'], ['鴨', '鸭'],
    ['紐', '纽'], ['壺', '壶'], ['鮭', '鲑'], ['鯡', '鲱'], ['鯛', '鲷'], ['鰹', '鲣'], ['鱒', '鳟'], ['鯖', '鲭'], ['鰈', '鲽']
  ];
  // 港台术语 → 大陆术语（必须长词在前，避免被短词先替换）
  var T2S_TERMS = [
    ['纽西兰', '新西兰'], ['紐西蘭', '新西兰'], ['著色剂', '着色剂'],
    ['火雞肉茸', '火鸡肉粉'], ['雞肉茸', '鸡肉粉'], ['魚肉茸', '鱼粉'], ['羊肉茸', '羊肉粉'],
    ['牛肉茸', '牛肉粉'], ['鴨肉茸', '鸭肉粉'], ['豬肉茸', '猪肉粉'], ['肉茸', '肉粉'],
    ['胺基酸', '氨基酸'],
    ['維他命', '维生素'],
    ['玉米筋質粉', '玉米蛋白粉'],
    ['家禽副產品粉', '家禽副产品粉'], ['副產品', '副产品'],
    ['鮭魚', '三文鱼'], ['鮪魚', '金枪鱼'], ['青花菜', '西兰花'], ['高麗菜', '卷心菜'],
    ['馬鈴薯', '马铃薯'], ['番薯', '甘薯'], ['洋芋', '马铃薯'], ['豆渣', '豆粕'],
    ['成份', '成分'], ['添加物', '添加剂'], ['營養分析', '营养成分分析'],
    ['口感增強香料', '口感增强香料'],
    ['雞蛋粉', '鸡蛋粉'], ['雞蛋', '鸡蛋'],
    ['紅兵豆', '红扁豆'], ['綠兵豆', '绿扁豆'], ['黃豌豆', '黄豌豆'],
    ['去殼燕麥', '去壳燕麦'], ['完整燕麥', '完整燕麦'], ['燕麥碎粒', '燕麦碎粒'], ['燕麥片', '燕麦片'],
    ['冷凍乾燥', '冷冻干燥'], ['凍乾', '冻干'], ['風乾', '风干'],
    ['硫酸軟骨素', '硫酸软骨素'], ['軟骨素', '软骨素'],
    ['天然抗氧化劑', '天然抗氧化剂'],
    ['迷迭香萃取物', '迷迭香提取物'], ['迷迭香萃取', '迷迭香提取物'],
    ['絲蘭萃取物', '丝兰提取物'], ['絲蘭', '丝兰'],
    ['亞麻子', '亚麻籽'], ['亞麻籽', '亚麻籽'],
    ['卵磷脂', '卵磷脂'], ['牛磺酸', '牛磺酸'],
    ['新鮮', '新鲜'], ['脫水', '脱水'], ['完整', '完整'],
    ['水解酵母', '酵母水解物'], ['酵母萃取物', '酵母提取物'], ['鲔鱼萃取物', '金枪鱼提取物'], ['鱼萃取物', '鱼提取物'],
    ['萃取物', '提取物'], ['甲硫胺酸', '蛋氨酸'], ['调味剂', '添加剂'], ['增味剂', '添加剂'], ['補充剂', '添加剂'], ['補充劑', '添加剂'],
    ['肉類', '肉类'], ['穀物', '谷物'], ['牛奶衍生物', '乳衍生物'], ['修飾澱粉', '变性淀粉'], ['精煉葵花籽油', '精炼葵花籽油'],
    ['精氨酸', '精氨酸'], ['牛磺酸', '牛磺酸']
  ];
  var T2S_MAP = (function () {
    var m = {};
    for (var i = 0; i < T2S_PAIRS.length; i++) m[T2S_PAIRS[i][0]] = T2S_PAIRS[i][1];
    return m;
  })();
  var T2S_RE = (function () {
    var chars = Object.keys(T2S_MAP).join('');
    return chars ? new RegExp('[' + chars + ']', 'g') : null;
  })();
  // CJK 部首补充区（U+2E80–U+2EFF）的 NFKC 盲区兜底：NFKC 对这批部首不生效，
  // 而港台/东南亚页面混用它们（如「鸡⻣」的 ⻣ U+2EE3 不是「骨」），不转就永远匹配不上
  var CJK_RADICAL_MAP = {
    '\u2E81': '厂', '\u2E85': '人', '\u2E88': '刀', '\u2E8A': '卜', '\u2E8B': '卩', '\u2E8C': '小',
    '\u2E8E': '尢', '\u2E93': '巛', '\u2E94': '工', '\u2E95': '己', '\u2E96': '巾', '\u2E97': '心',
    '\u2E98': '手', '\u2E99': '攴', '\u2E9C': '日', '\u2E9D': '月', '\u2E9E': '歹', '\u2EA0': '氏',
    '\u2EA2': '水', '\u2EA3': '火', '\u2EA4': '爪', '\u2EA5': '父', '\u2EA6': '爻', '\u2EA7': '牛',
    '\u2EA8': '犬', '\u2EA9': '玉', '\u2EAE': '竹', '\u2EBC': '肉', '\u2EC1': '虎', '\u2EC4': '西',
    '\u2EC5': '见', '\u2EC9': '贝', '\u2ECB': '车', '\u2ED4': '门', '\u2ED8': '青', '\u2EDA': '页',
    '\u2EDB': '风', '\u2EDC': '飞', '\u2EDD': '食', '\u2EE2': '马', '\u2EE3': '骨', '\u2EE4': '鬼',
    '\u2EE5': '鱼', '\u2EE6': '鸟', '\u2EE8': '麦', '\u2EE9': '黄', '\u2EEC': '齐', '\u2EEE': '齿',
    '\u2EF0': '龙', '\u2EF2': '龟'
  };
  function toSimplified(s) {
    if (!s) return s;
    var t = String(s);
    // 康熙部首/兼容汉字归一（⾁ U+2F81 → 肉、⽜ U+2F5C → 牛）；只对这两个区段做 NFKC，避免全角符号被改
    if (t.normalize) t = t.replace(/[\u2E80-\u2FDF\uF900-\uFAFF]/g, function (c) {
      var n = c.normalize('NFKC');
      return n !== c ? n : (CJK_RADICAL_MAP[c] || c);
    });
    if (T2S_RE) t = t.replace(T2S_RE, function (c) { return T2S_MAP[c] || c; });
    for (var i = 0; i < T2S_TERMS.length; i++) {
      if (t.indexOf(T2S_TERMS[i][0]) >= 0) t = t.split(T2S_TERMS[i][0]).join(T2S_TERMS[i][1]);
    }
    return t;
  }

  function match(ingredientText) {
    // 0. 繁体归一：港澳台/进口产品配料表常为繁体（「脫水雞肉」「鮭魚」「胺基酸」）→ 转简体后匹配
    let text = toSimplified(String(ingredientText));
    // 多轮合并（处理「鲜 笛 肉 40.9%」→ 「鲜笛肉40.9%」需要把 4 段中文字合一段）
    for (let i = 0; i < 4; i++) {
      text = text.replace(/([\u4e00-\u9fff])[ \t]+([\u4e00-\u9fff])/g, '$1$2');
    }
    // 1. 括号明细提取（原地展开，保持顺序）：「肉类及其制品65%（鲜鸡肉35%、鸭肉粉21%、鸭油9%）」
    //    → 肉类及其制品65%、鲜鸡肉35%、鸭肉粉21%、鸭油9%；绝不能再把括号内容统一追加到末尾（会打乱第一成分）
    text = text.replace(/[（(]([^）)]*)[）)]/g, (m, inner) => {
      // 括号内若为注释性文字（保存X/含X/首位/源自X/重量等）整体丢弃，不作为成分
      if (/^(保存|含|首位|源自|重量|每|以|等|含量|源于)/.test(inner.trim())) return ',';
      const parts = [];
      inner.split(/[,，、;；]/).forEach(part => {
        part = part.replace(DOSE_TAIL_RE, '').trim();
        part = part.replace(/[（()）]/g, '').trim(); // 嵌套/未闭合括号残留（「复合益生菌(0.01%（枯草芽孢杆菌」）
        // 过滤注释碎片（首位/含X/保存X/源自X）与过短残留
        if (!part || part.length < 2) return;
        if (/^(保存|含|首位|源自|源于|重量|含量|等)/.test(part)) return;
        // 剥离片段开头的百分比残留（"01%枯草芽孢杆菌" → "枯草芽孢杆菌"）
        part = part.replace(/^\d+(?:\.\d+)?\s*%\s*/, '').trim();
        if (!part || part.length < 2) return;
        // 解释性文字（"…经复合乳酸菌纯种发酵制得""提供2%肌腱"）视为注释，非成分
        if (/(制得|发酵制得|提供|经[^，、]{0,10}发酵)/.test(part)) return;
        if (DOSE_RE.test(part) || UNIT_RE.test(part) || IGNORE_RE.test(part)) return;
        parts.push(part);
      });
      return parts.length ? ',' + parts.join(',') + ',' : ',';
    });
    // 3. 添加剂剂量剥离（非成分，但须保留成分名）：「维生素D3≥2000IU」→「维生素D3」；
    //    「和110亿CFU/kg枯草芽孢杆菌益生菌」→ 数字单位段被后续 DOSE_RE 过滤，成分主体保留
    text = text.replace(/(?:每千克|每公斤|每袋|每包含?|每\s*kg)\s*含?[:：][^，,、\n。]{0,80}/g, ',');
    text = text.replace(/([\u4e00-\u9fffA-Za-z])(\d+(?:\.\d+)?\s*(?:亿|万)?\s*(?:IU|CFU|cfu|mg|g|kg|μg|亿cfu))(?=[\s，,、;；。！？!?：:|\/／（(]|$)/gi, '$1 $2');
    text = text.replace(/[≥>≧≤<≦]\s*\d+(?:\.\d+)?\s*(?:万|亿)?\s*(?:IU|CFU|cfu|mg|g|kg|μg|亿cfu)/gi, ',');
    // 2. 标签栏目前缀 + 连接词（和/以及/等）+ 中文编号统一转分隔符
    const cleaned = text
      .replace(/(原料组成|配料表|添加剂组成|成分分析保证值|保证成分分析|成分分析|营养分析|保证值|另含|另添加)\s*[:：、]?/g, ',')
      .replace(/(配料|添加剂|原料|成分)\s*[:：]/g, ',')
      .replace(/(以及|和|等)\s*/g, ',')
      .replace(/[一二三四五六七八九十]+、/g, ',')
      // OCR 清理阶段会吃掉「%」后空格导致「6%BARF生骨肉冻干」粘连，此处补回分隔
      .replace(/(\d+(?:\.\d+)?%)(?=[A-Za-z\u4e00-\u9fff])/g, '$1 ');
    const raw = cleaned.split(/[,，、;；。！？!?：:|\/／\s　]+/).map(s => s.trim()).filter(Boolean);
    const lines = [];
    for (let s of raw) {
      s = s.replace(/^\d+[.、)）]\s*/, ''); // 去掉开头编号 1. 2、 3)
      if (!s) continue;
      // 剂量/单位噪声过滤（含科学计数法 8×10¹⁰CFU、千分号 0.1‰、欧盟编号 E1-E8）
      if (DOSE_RE.test(s) || UNIT_RE.test(s)) continue;
      if (new RegExp('^' + SCI_CFU, 'i').test(s)) continue; // 8×10¹⁰CFU / 1×1010CFU 纯剂量段
      if (/^\d+(?:\.\d+)?\s*‰$/.test(s)) continue; // 0.1‰ 纯千分号段
      if (/^[Ee]\d{1,2}$/.test(s)) continue; // 欧盟添加剂编号 E1-E8
      s = s.replace(/^(kg|mg|g|cfu|iu)\s*/, ''); // 剥离粘连在词头的剂量残留（kg枯草芽孢杆菌…）
      // 剥离粘连在词尾的科学计数法剂量/千分号（酿酒酵母0.8×10¹⁰CFU、卵磷脂0.1‰）
      s = s.replace(new RegExp(SCI_CFU, 'gi'), '');
      s = s.replace(/\d+(?:\.\d+)?\s*‰/g, '');
      s = s.replace(/[（()）]/g, '').trim(); // 剥离残留括号（OCR/嵌套括号产生「（枯草芽孢杆菌」）
      if (!s) continue;
      if (!/[\u4e00-\u9fffA-Za-z]/.test(s)) continue; // 纯数字/标点残留（%、16、–、"）
      // 处理「成分名+剂量」粘连（如「乳钙100mg」→「乳钙」+「100mg」，剂量随后被过滤）：
      // 若替换后含逗号，说明拆出了剂量段，需按逗号切分各自走后续过滤，避免「乳钙, 100mg」整串查不到字典
      const doseSplit = s.replace(/([\u4e00-\u9fffA-Za-z]+?)(\d+(?:\.\d+)?(?:mg|g|kg|μg|iu|cfu|亿cfu))$/i, '$1,$2');
      if (doseSplit !== s && doseSplit.indexOf(',') >= 0) {
        for (const seg of doseSplit.split(',')) {
          const t = seg.trim();
          if (!t || DOSE_RE.test(t) || UNIT_RE.test(t)) continue; // 剂量/单位段直接丢弃
          if (/^\d+[.]?\d*%$/.test(t) && /\d+[.]?\d*%/.test(lines[lines.length - 1])) continue;
          if (/^\d+[.]?\d*%$/.test(t) && lines.length > 0 && !/\d+[.]?\d*%/.test(lines[lines.length - 1])) lines[lines.length - 1] += t;
          else lines.push(t);
        }
        continue;
      }
      s = doseSplit;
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
    // OCR 容错：去空格版本（消除「鲜 笛 肉」字间空格），仅用于匹配，不修改 name 显示
    function deOCR(s) { return String(s).replace(/\s+/g, ''); }
    function lookup(name) {
      // 精确：原名 + 去空格版
      for (const e of dict.ingredients) {
        if (e.name === name || e.name_en.toLowerCase() === name.toLowerCase()) return e;
        if (e.aliases && e.aliases.some(a => a.toLowerCase() === name.toLowerCase())) return e;
      }
      const compact = deOCR(name);
      if (compact !== name) {
        for (const e of dict.ingredients) {
          if (e.name === compact || e.name_en.toLowerCase() === compact.toLowerCase()) return e;
          if (e.aliases && e.aliases.some(a => a.toLowerCase() === compact.toLowerCase())) return e;
        }
      }
      return null;
    }
    // 宽松匹配：先精确（名称/英文名/别名），再「候选名称以核心开头」的模糊匹配
    // 修复：「沙丁鱼」曾被「沙丁鱼油（鱼油别名）」抢先匹配成鱼油；「鲱鱼」被「鲱鱼油（三文鱼油别名）」吃掉
    function lookupLoose(core) {
      if (!core) return null;
      for (const e of dict.ingredients) {
        if (e.name === core || e.name_en.toLowerCase() === core.toLowerCase()) return e;
        if (e.aliases && e.aliases.some(a => String(a).toLowerCase() === core.toLowerCase())) return e;
      }
      if (core.length >= 2) {
        for (const e of dict.ingredients) {
          const names = [e.name, e.name_en, ...(e.aliases || [])].filter(Boolean);
          if (names.some(n => String(n).length > core.length && String(n).startsWith(core))) return e;
        }
      }
      return null;
    }
    for (const ing of parsed) {
      // 精确匹配（带 OCR 去空格容错）
      ing.entry = lookup(ing.name);
      // 模糊匹配：字典条目名以输入名开头（防子串误判：鸭肉粉 ≠ 鸭肉；输入长度 ≥3 防止单字「盐/糖/粉」误中长成分）
      if (!ing.entry && ing.name.length >= 3) {
        const compact = deOCR(ing.name);
        ing.entry = lookupLoose(compact);
      }
      // 已知后缀剥离后重试：「枯草芽孢杆菌益生菌」→ 剥「益生菌」→「枯草芽孢杆菌」
      if (!ing.entry) {
        for (const suf of SUFFIXES) {
          if (ing.name.length > suf.length + 1 && ing.name.endsWith(suf)) {
            const core = ing.name.slice(0, -suf.length).trim();
            if (!core) continue;
            ing.entry = lookupLoose(core);
            if (ing.entry) break;
          }
        }
      }
      // 前缀剥离后重试：「新鲜鸡肉」→ 剥「新鲜」→「鸡肉」；「脱水鸡肉」→「鸡肉」；「完整红扁豆」→「红扁豆」
      // 进口粮/高端粮常见「新鲜/脱水/完整/整颗」修饰前缀，且可连续堆叠（渴望「新鲜完整沙丁鱼」= 新鲜+完整+沙丁鱼）
      if (!ing.entry) {
        const PREFIXES = ['有机', '新鲜', '脱水', '冷冻', '完整', '整颗', '整粒', '干燥', '冰鲜', '去骨', '冻干', '精选', '冻', '烟熏'];
        const tryCore = lookupLoose;
        let core = ing.name;
        for (let depth = 0; depth < 4; depth++) {
          const hit = tryCore(core);
          if (hit) { ing.entry = hit; break; }
          // 剥掉一个前缀后继续（支持「新鲜完整沙丁鱼」→ 剥「新鲜」→「完整沙丁鱼」→ 剥「完整」→「沙丁鱼」）
          const pre = PREFIXES.find(p => core.length > p.length + 1 && core.startsWith(p));
          if (!pre) break;
          core = core.slice(pre.length).trim();
          if (core.length < 2) break;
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
    const rawText = String(ingredientText);
    // ── 适用范围拦截（规则书 §1：仅犬猫主粮可评分，2026-11-15 P0 修复）──
    // 零食/处方粮/保健品/咬胶等不适用五维评分，直接返回不适用结构，前端据 error/reliability 不渲染分数
    // 检测范围 = 配料文本 + 产品名（「比瑞吉全价犬处方粮」的「处方」只在产品名里，只测配料会漏）
    // 先做繁简归一（「處方/罐頭/濕糧」等繁体写法），否则进口粮繁体标签漏检
    // ⚠️ 豁免「主食罐头/主食冻干」：规则书 §1 明确其属主粮形态；实测库内 4 款主食罐（宠创×2、Signature 7、
    //    Schesir）会被裸正则误拦，故带「主食罐/主食冻干」字样时不拦截
    const guardText = toSimplified(rawText) + ' ' + toSimplified(String(name || ''));
    const isStapleForm = /主食罐|主食冻干/.test(guardText);
    if (!isStapleForm && /(零食|处方|营养膏|保健品|咬胶|肉干|肉条|洁齿骨|罐头|湿粮)/.test(guardText)) {
      return {
        error: '不适用',
        rel: 'unusable',
        reliability: 'unusable',
        notIngredients: true,
        score: null,
        report: '本工具目前仅支持犬猫主粮分析。零食、处方粮、保健品等不符合五维评分体系的适用范围。',
        reliabilityNote: '本工具目前仅支持犬猫主粮分析。零食、处方粮、保健品等不符合五维评分体系的适用范围。',
        disclaimer: DISCLAIMER,
        meta: { species: species, coverage: 0, engineVersion: '2.4', dictVersion: (dict.meta && dict.meta.version) || 'unknown' }
      };
    }
    // 从原始文本提取价格（预处理前，价格信息常混在「常卖价/约X元/斤」等文案里）
    const detectedPrice = price != null ? null : extractPrice(rawText);
    // 从原始文本提取产品名（预处理前，因为标题/品牌行会被 extractIngredientLines 过滤掉）
    const detectedName = name != null ? null : extractProductName(rawText);
    // 判断原始文本是否含「添加剂」段——猫粮牛磺酸缺失红线仅在完整配料表（含添加剂段）时才触发
    const hasAdditiveSection = /添加剂\s*(?:组成|表)[\s\S]{0,300}?(?:维生素|矿物质|牛磺酸|氯化胆碱|DL-蛋氨酸)/i.test(rawText);
    // 预处理：从 OCR/截图混杂内容中提取配料表行（公告/产品图/包装信息等无关内容自动剔除）
    ingredientText = extractIngredientLines(ingredientText);
    // 品牌/产品名自动识别与剥离（不参与成分解析；配料行内残留品牌前缀时二次剥离）
    const ext = extractBrand(ingredientText, name);
    // 成分分析保证值先剥离（避免「粗蛋白≥32%」污染成分匹配），随后参与达标评分
    // 保证值优先从「原始文本」提取：extractIngredientLines 会在「成分分析保证值」标签处截断配料行，
    // 多行输入时该段已从 ext.text 中丢失 —— 曾导致保证值永远为空、国标达标判定静默失效（2026-10-11 修）
    const gresRaw = extractGuarantees(rawText, species);
    // 再从配料文本剥离一次，避免「标签+内容同行」写法残留污染成分匹配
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
    // 猫为严格肉食动物，谷物容忍度更低（扣分加重）——权重读 meta.speciesScoring
    const speciesScore = (dict.meta && dict.meta.speciesScoring) || {};
    const grainTopPenalty = (speciesScore.grainTopPenalty && speciesScore.grainTopPenalty[species]) || (isCat ? 8 : 5);
    const grainMultiPenalty = (speciesScore.grainMultiPenalty && speciesScore.grainMultiPenalty[species]) || (isCat ? 5 : 3);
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
    if (gTop5.length >= 2) d.sub('carb', grainMultiPenalty, `前5位含${gTop5.length}种谷物`);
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
    const hasNaturalFlavor = has('ING462'); // 天然香料：不扣分也不加分（不再误判为宠物口味增强剂）
    if (!hasHydrolysate && !hasFlavor && !hasCaramelColor && !any(RG.vagueFlavor) && !hasNaturalFlavor) {
      d.add('additive', 3, '无模糊诱食剂/焦糖色素');
    } else {
      if (hasHydrolysate) {
        // 动物水解物本质是风味/诱食成分，标签违规已在 compliance 与透明度里体现，
        // 添加剂维度按「复合调味料」同级扣 4 分，避免同一问题被重复重罚（2026-10-18 校准）
        d.sub('additive', 4, '含动物水解物（风味/诱食成分）');
        compliance.push({ rule: '诱食剂标注', status: 'issue', detail: '配料表直接标注「动物水解物」，按《宠物饲料标签规定》应标为「复合调味料」，属标签违规' });
      }
      if (hasFlavor) d.sub('additive', 10, '含复合调味料/口味增强剂（适口性靠添加剂而非食材）');
      if (hasCaramelColor) d.sub('additive', 5, '含人工色素/焦糖色素（无营养必要）');
      if (!hasHydrolysate && !hasFlavor && !hasCaramelColor && any(RG.vagueFlavor)) d.sub('additive', 4, '含诱食剂/焦糖色素');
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
    // 丙二醇：猫粮 banned（FDA 红线 critical）；犬粮 warning（-10）——读字典 species_rule 字段
    if (any(RG.propyleneGlycol)) {
      const pgRisk = speciesRisk('ING084', species);
      if (pgRisk === 'banned') {
        d.sub('additive', 25, '丙二醇对猫有溶血毒性，FDA禁止用于猫粮');
        redLines.push({ rule: '猫粮含丙二醇', severity: 'critical', detail: '丙二醇可致猫溶血性贫血，FDA 禁止用于猫粮' });
      } else {
        d.sub('additive', 10, '含丙二醇（犬粮可用但长期安全性存在争议）');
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
    // 配料文本里没剥到就用原始文本的结果（多行输入时保证值只存在于 rawText）
    const guar = (gres.guarantees && gres.guarantees.items && gres.guarantees.items.length)
      ? gres.guarantees : gresRaw.guarantees;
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
    // 牛磺酸可能在配料段（国产粮「添加剂组成」），也可能在保证值段（进口粮「成分分析：牛磺酸0.2%」）
    // 2026-11-15 P0 修复：否定式写法拦截——「添加剂组成：无牛磺酸」曾被 /牛磺酸/ 正则误判为「有」，
    // 导致猫粮缺牛磺酸 critical 红线不触发（假阴性，外部体检发现）
    const hasNegativeTaurine = /(无|不含|未添加|零添加|没有)\s*牛磺酸/.test(rawText);
    const hasTaurine = any(RG.taurine) || (/牛磺酸/.test(rawText) && !hasNegativeTaurine);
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
    // 读字典 species_rule：猫 required（缺失红线）、犬 safe（不检查）；仅文本含添加剂段时才触发
    const tauRisk = speciesRisk('ING080', species);
    if (tauRisk === 'required' && !hasTaurine) {
      if (hasAdditiveSection) {
        // 真红线：只在 redLines 里显示（红线有专门的红色警告样式）
        redLines.push({ rule: '猫粮牛磺酸缺失', severity: 'critical', detail: '猫无法自体合成牛磺酸，长期缺乏可致扩张型心肌病与视网膜退化' });
      } else {
        // 信息不足：温和提示，让 speciesNotes 渲染为友好蓝绿色而非粉红警告
        speciesNotes.push('💡 牛磺酸是猫的必需营养素（无法自体合成），通常列在「添加剂组成」段。当前文本只列了原料核心成分、未见添加剂段——补全配料表能给您更准确的评估。');
      }
    }
    // 红线封顶：critical → 34（F 区间）；major → 49（D 区间）；多条取最严
    for (const rl of redLines) total = Math.min(total, rl.severity === 'critical' ? 34 : 49);

    // 等级
    let grade, gradeLabel;
    if (total >= 80) { grade = 'A'; gradeLabel = '优秀 — 配料表结构优秀，建议结合个体情况选择'; }
    else if (total >= 65) { grade = 'B'; gradeLabel = '良好 — 配方良好，少数成分可优化'; }
    else if (total >= 50) { grade = 'C'; gradeLabel = '一般 — 存在多个需注意的成分'; }
    else if (total >= 35) { grade = 'D'; gradeLabel = '较差 — 不推荐长期使用'; }
    else { grade = 'F'; gradeLabel = '不合格 — 含禁用或严重问题成分'; }
    // 红绿灯（知识库 §2：🟢≥80 推荐级 / 🟡60–79 合格存疑 / 🔴<60 谨慎级）
    let trafficLight = total >= 80 ? '🟢' : total >= 60 ? '🟡' : '🔴';
    let trafficLabel = total >= 80 ? '推荐级' : total >= 60 ? '合格/存疑级' : '谨慎级';

    // 警告 & 亮点
    // 警告/亮点去重：先按 name 去重（OCR 重复扫描同一行会出现 N 次同名），再按 reason/note 合并
    // 字典 disadvantage 含「【犬】...；【猫】...」分段的，按物种只取对应段
    const pickBySpecies = (text) => {
      if (!text) return '';
      const s = String(text);
      const tag = '【' + species + '】';
      const idx = s.indexOf(tag);
      if (idx < 0) return s; // 没有分段就保留原样
      const rest = s.slice(idx + tag.length);
      // 到下一个分段标记前为止
      const next = rest.search(/【犬】|【猫】/);
      return next < 0 ? rest : rest.slice(0, next).trim();
    };
    const groupBy = (arr, keyField) => {
      // 第一轮：同名成分只保留一次
      const byName = new Map();
      for (const item of arr) {
        const k = item.name;
        if (!byName.has(k)) byName.set(k, { ...item });
      }
      // 第二轮：相同 reason/note 的不同成分合并
      const seen = new Map();
      for (const item of byName.values()) {
        const k = item[keyField];
        if (seen.has(k)) seen.get(k).name += '、' + item.name;
        else seen.set(k, { ...item });
      }
      return Array.from(seen.values());
    };
    const warnings = groupBy(parsed.filter(p => p.entry && p.entry.risk_level === 'warning')
      .map(p => ({ name: p.entry.name, reason: pickBySpecies(p.entry.disadvantage || '').substring(0, 120) })), 'reason');
    const highlights = groupBy(matched.filter(p => p.entry.score_impact >= 2)
      .map(p => ({ name: p.entry.name, note: String(p.entry.advantage || '').substring(0, 80) })), 'note');

    recordUnrecognized(unmatched.map(p => p.name), opts);
    // 覆盖率分母排除营销噪音（ignored），真实成分覆盖率才准确
    const effectiveTotal = parsed.length - ignored.length;
    const coverage = effectiveTotal > 0 ? matched.length / effectiveTotal : 0;
    // 无效输入识别：覆盖率为 0 且 token 不少 → 大概率不是配料表
    const notIngredients = parsed.length >= 3 && matched.length === 0;
    // ── 可靠性分级（2026-10-11 新增）──
    // 依据：正常配料文本的覆盖率中位数 100%、5% 分位 87%（产品库 331 款实测）。
    // 覆盖率过低 = 一半以上成分没识别出来（拍照错字/复制残缺），此时算出的分数必然失真，
    // 必须拒绝出分 —— 宁可不出结论，也不能给一个错的结论。
    // 低覆盖 + 大量未知词（通常是照片认错字、双栏串行）→ 直接拒绝出分：
    // 实测案例：照片把「木薯淀粉」认成「木昔淀粉」，覆盖率 60%、23 个未知词，却仍打出 92A「放心推荐」
    const unknownCount = unmatched.length;
    let reliability = 'ok';
    if (effectiveTotal >= 5 && (coverage < 0.6 || (coverage < 0.75 && unknownCount >= 8))) reliability = 'unusable';
    else if (effectiveTotal >= 5 && coverage < 0.75) reliability = 'low';
    // 低置信度降级：一律不给「放心推荐」这类确定性结论
    if (reliability === 'unusable') {
      gradeLabel = '无法评级 — 识别质量过低，未生成评分';
      trafficLight = '⚪';
      trafficLabel = '不可评级';
    } else if (reliability === 'low') {
      gradeLabel = '参考评级 — 识别不完整，不足以支撑推荐结论';
      trafficLight = '🟡';
      trafficLabel = '参考级';
    }
    const reliabilityNote = reliability === 'unusable'
      ? `识别质量过低：共 ${effectiveTotal} 项成分，仅识别出 ${matched.length} 项（覆盖率 ${Math.round(coverage * 100)}%）。评分会因缺失成分而失真，因此本工具不出分。`
      : (reliability === 'low'
        ? `覆盖率 ${Math.round(coverage * 100)}%（偏低），评分基于已识别成分，结论仅供参考。`
        : null);

    // 产品库溯源：产品名命中库条目时，带出价格来源标注与配料表来源（采集链接）
    // 场景：前端「搜产品」点选后回填 name+price 再调 analyze —— 价格实为库价而非用户输入，
    //       此处按「name 精确命中 + price 与库价一致」纠正 priceSource，避免误标为 user
    var libHit = null;
    var productName = name || detectedName || ext.detected || null;
    if (productName) {
      var pkey = String(productName).replace(/[\s　]+/g, '').toLowerCase();
      for (var li = 0; li < PRODUCT_LIB.length; li++) {
        var lp = PRODUCT_LIB[li];
        if (String(lp.name).replace(/[\s　]+/g, '').toLowerCase() === pkey) { libHit = lp; break; }
      }
    }
    var priceFromLib = !!(libHit && price != null && libHit.price != null && Math.abs(price - libHit.price) < 0.01);
    return {
      meta: {
        product: productName,
        detectedName: detectedName || ext.detected || null,
        priceHint: price != null ? price : detectedPrice,
        detectedPrice: detectedPrice,
        priceSource: price != null ? (priceFromLib ? 'library' : 'user') : (detectedPrice != null ? 'text' : null),
        priceSourceDetail: priceFromLib ? (libHit.priceSource || null) : null,
        ingredientSource: libHit
          ? { type: 'library', url: libHit.url || null }
          : { type: 'user', url: null },
        species: species,
        coverage: Math.round(coverage * 100),
        engineVersion: '2.4',
        dictVersion: (dict.meta && dict.meta.version) || 'unknown'
      },
      score: { total, grade, gradeLabel, trafficLight, trafficLabel, dims },
      speciesNotes,
      redLines,
      compliance,
      guarantees: guar,
      disclaimer: DISCLAIMER,
      alternatives: findAlternatives(total, price != null ? price : detectedPrice, species),
      notIngredients,
      reliability: reliability,
      reliabilityNote: reliabilityNote,
      coverageNote: notIngredients
        ? '这段文字看起来不是配料表（识别率过低），请粘贴包装背面的配料表'
        : (reliability === 'unusable'
          ? reliabilityNote
          : (coverage < 0.75 && effectiveTotal > 0
            ? `配料表覆盖率仅 ${Math.round(coverage * 100)}%，本次评分基于已识别成分，置信度较低，结论仅供参考`
            : null)),
      ingredients: {
        total: active.length,
        matched: matched.length,
        // 前 5 位去重：OCR 重复扫描同一行会出现「鲜鸡肉」×3，展示层只保留每款成分一次
        top5: (function () {
          var seen = {}, out = [];
          for (var ti = 0; ti < matched.length && out.length < 5; ti++) {
            var tp = matched[ti], tid = tp.entry.id;
            if (seen[tid]) continue;
            seen[tid] = 1;
            out.push({ name: tp.entry.name, pct: tp.pct, risk: tp.entry.risk_level, category: tp.entry.category });
          }
          return out;
        })(),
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
    // error 结果（零食/处方粮等不适用款）不参与排序，避免 r.score 为 null 时崩溃（2026-11-15 P0）
    const results = cases.map(c => analyze(c.text, { name: c.name, price: c.price, species: c.species })).filter(r => !r.error);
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

  // ── 产品库检索（让用户不粘配料表也能查：搜品牌/产品名/系列）2026-10-04 ──
  // 归一化：小写 + 去空格与常见分隔符，兼容「皇家I27」↔「皇家 室内成猫 I27」
  function normKey(s) {
    return String(s == null ? '' : s).toLowerCase()
      .replace(/[\s\u3000\-_·・、，,。.（）()【】\[\]\/]/g, '');
  }
  /**
   * 检索产品库
   * @param {string} query 关键词（空格分隔为多个条件，需全部命中）
   * @param {object} [opts] { species, grade, scoreMin, priceMin, priceMax, sort:'score'|'price'|'priceDesc', limit }
   */
  function searchProducts(query, opts) {
    opts = opts || {};
    var raw = String(query == null ? '' : query).trim();
    // 中英文/数字边界自动拆分：「皇家I27」→「皇家 I27」，避免中文无空格导致整串匹配不上
    raw = raw.replace(/([\u4e00-\u9fff])([a-zA-Z0-9])/g, '$1 $2')
      .replace(/([a-zA-Z0-9])([\u4e00-\u9fff])/g, '$1 $2');
    var terms = raw ? raw.split(/[\s\u3000]+/).map(normKey).filter(Boolean) : [];
    var loose = false;
    var pool = PRODUCT_LIB.filter(function (p) {
      if (p.reliability === 'unusable') return false; // 配料识别不足的款不展示分数
      if (opts.species && p.species !== opts.species) return false;
      if (opts.grade && p.grade !== opts.grade) return false;
      if (opts.scoreMin != null && p.score < opts.scoreMin) return false;
      if (opts.priceMin != null && (p.price == null || p.price < opts.priceMin)) return false;
      if (opts.priceMax != null && (p.price == null || p.price > opts.priceMax)) return false;
      return true;
    });
    if (terms.length) {
      var strict = pool.filter(function (p) {
        var n = normKey(p.name);
        return terms.every(function (t) { return n.indexOf(t) >= 0; });
      });
      if (strict.length === 0) {
        // 严格匹配无结果 → 宽松降级（任一关键词命中）
        strict = pool.filter(function (p) {
          var n = normKey(p.name);
          return terms.some(function (t) { return n.indexOf(t) >= 0; });
        });
        if (strict.length) loose = true;
      }
      if (strict.length === 0) {
        // 中文无空格无法分词的兜底：按 2-gram 覆盖率匹配（「麦富迪鸡肉」↔「麦富迪barf鲜鸡肉」）
        var q = normKey(raw);
        var grams = [];
        for (var gi = 0; gi + 1 < q.length; gi++) grams.push(q.slice(gi, gi + 2));
        if (grams.length >= 2) {
          strict = pool.map(function (p) {
            var n = normKey(p.name), hit = 0;
            for (var k = 0; k < grams.length; k++) if (n.indexOf(grams[k]) >= 0) hit++;
            return { p: p, ratio: hit / grams.length };
          }).filter(function (x) { return x.ratio >= 0.6; })
            .sort(function (a, b) { return b.ratio - a.ratio; })
            .map(function (x) { return x.p; });
          if (strict.length) loose = true;
        }
      }
      pool = strict;
    }
    var sort = opts.sort || 'score';
    // 物种放宽：指定物种下匹配太少时，在**后面**补充另一物种
    // ⚠️ 同物种结果永远排前面，另一物种只做补充展示（否则猫粮 70B 会把狗粮全挤下去）
    // ⚠️ 有筛选条件（等级/价位）时**不放宽**：用户已经主动缩小范围，再混入另一物种只会让人困惑
    //    （用户实测：选「犬粮 + D级」却出现离乳猫、缅因猫，误以为筛选失效）
    var hasFilter = (opts.grade && opts.grade !== '') || opts.priceMin != null || opts.priceMax != null
    var speciesNote = null;
    var altPool = [];
    if (opts.species && pool.length < 5 && pool.length > 0 && !hasFilter) {
      altPool = PRODUCT_LIB.filter(function (p) {
        if (p.species === opts.species) return false;
        if (opts.grade && p.grade !== opts.grade) return false;
        if (opts.scoreMin != null && p.score < opts.scoreMin) return false;
        if (opts.priceMin != null && (p.price == null || p.price < opts.priceMin)) return false;
        if (opts.priceMax != null && (p.price == null || p.price > opts.priceMax)) return false;
        var n = normKey(p.name);
        return terms.length ? terms.every(function (t) { return n.indexOf(t) >= 0; }) : true;
      });
      if (altPool.length) {
        var curSp = opts.species === '犬' ? '犬' : '猫';
        var othSp = curSp === '犬' ? '猫' : '犬';
        speciesNote = curSp + '粮只找到 ' + pool.length + ' 款，后面附带 ' + Math.min(altPool.length, 5) + ' 款' + othSp + '粮（标注「' + othSp + '」）';
      }
    }
    var cmp = function (a, b) {
      if (sort === 'price') return (a.price == null ? 1e9 : a.price) - (b.price == null ? 1e9 : b.price);
      if (sort === 'priceDesc') return (b.price == null ? -1 : b.price) - (a.price == null ? -1 : a.price);
      return b.score - a.score;
    };
    pool = pool.slice().sort(cmp);
    if (altPool.length) pool = pool.concat(altPool.slice().sort(cmp).slice(0, 5));
    // 默认浏览（无搜索词 + 按评分排序）：同品牌最多 1 款，避免首页被单一品牌包场
    // （用户实测：点「搜产品」直接列出 3 款科盛；输入具体品牌名搜索时不受影响）
    if (!terms.length && sort === 'score') {
      var seenB = {}, diverse = [];
      for (var di = 0; di < pool.length; di++) {
        var dbk = pool[di].brand || String(pool[di].name).split(/[\s\u3000]+/)[0];
        if (seenB[dbk]) continue;
        seenB[dbk] = 1;
        diverse.push(pool[di]);
      }
      pool = diverse;
    }

    var limit = opts.limit || 30;
    return {
      total: pool.length,
      loose: loose,
      speciesNote: speciesNote,
      items: pool.slice(0, limit).map(function (p) {
        return { name: p.name, species: p.species, price: p.price, priceSource: p.priceSource || null, url: p.url || null, score: p.score, grade: p.grade };
      })
    };
  }
  // 品牌清单（前端快捷筛选用）
  function listBrands(species) {
    var map = {};
    for (var i = 0; i < PRODUCT_LIB.length; i++) {
      var p = PRODUCT_LIB[i];
      if (species && p.species !== species) continue;
      var b = String(p.name).split(/[\s\u3000]/)[0] || '其他';
      if (!b) continue;
      if (!map[b]) map[b] = { brand: b, count: 0, maxScore: 0 };
      map[b].count++;
      if (p.score > map[b].maxScore) map[b].maxScore = p.score;
    }
    return Object.keys(map).map(function (k) { return map[k]; })
      .sort(function (a, b) { return b.count - a.count || b.maxScore - a.maxScore; });
  }

  // ── 生成「可复制报告」纯文本（微信/私信交付用）──
  //    原则：合规（只写「值得留意」，不写「有毒/垃圾/别买」）、可读、30 秒内可交付
  //    用途：14 天验证清单的交付资产 —— 把「屏幕上的分数」变成「能发给狗主的报告」
  function buildReportText(r, opts) {
    opts = opts || {};
    if (!r || !r.score) return '';
    var sc = r.score, ing = r.ingredients || {};
    var sp = (r.meta && r.meta.species) || opts.species || '犬';
    var name = (r.meta && (r.meta.product || r.meta.detectedName)) || opts.name || '未命名产品';
    var price = (r.meta && r.meta.priceHint != null) ? r.meta.priceHint : (opts.price != null ? opts.price : null);
    var L = [], n = 0;
    var w = function (s) { L.push(s == null ? '' : s); };
    var sec = function (t) { n++; w('━━ ' + n + '、' + t + ' ━━'); };
    var DIMS = ['protein', 'carb', 'additive', 'transparency', 'functional'];

    w('🐾 宠物粮成分分析报告');
    w('产品：' + name);
    w('适用：' + (sp === '猫' ? '猫' : '犬') + (price != null ? '　｜　价格：¥' + price : ''));
    if (r.reliability === 'unusable') {
      w('总分：—　评级：—（识别质量过低，未生成评分）');
    } else {
      w('总分：' + sc.total + ' / 110　评级：' + sc.total + sc.grade + '　' + (sc.trafficLight || '') + (sc.gradeLabel ? '（' + sc.gradeLabel + '）' : ''));
    }
    w('');

    if (r.notIngredients) {
      w('⚠️ 这段文字看起来不是配料表，未能完成分析。请粘贴「原料组成/配料表」那一段。');
      w('');
    }
    if (r.reliability === 'low' && r.reliabilityNote) {
      w('⚠️ ' + r.reliabilityNote);
      w('');
    }
    if (r.reliability === 'unusable') {
      w('🚫 识别质量过低，本次未生成评分 —— 请先修正配料表文字（建议用微信「长按图片→提取文字」）后重新分析。');
      w('');
    }

    // 一、配料结构
    var top5 = (ing.top5 || []).map(function (x) { return x.name + (x.pct != null ? x.pct + '%' : ''); });
    if (top5.length) {
      sec('配料结构');
      w('前 ' + top5.length + ' 位：' + top5.join(' → '));
      var cA = 0, cF = 0, cP = 0, cO = 0;
      (ing.top5 || []).forEach(function (x) {
        if (x.category === 'protein_animal') cA++;
        else if (x.category === 'fat_oil') cF++;
        else if (x.category === 'carbohydrate' || x.category === 'protein_plant') cP++;
        else cO++;
      });
      w('构成：动物蛋白 ' + cA + ' 项｜油脂 ' + cF + ' 项｜谷物/植物 ' + cP + ' 项' + (cO ? '｜其他 ' + cO + ' 项' : ''));
      w('');
    }

    // 二、值得留意（红线优先；只描述，不下绝对结论）
    var minus = [];
    DIMS.forEach(function (k) {
      var d = (sc.dims || {})[k];
      if (d && d.minus) d.minus.forEach(function (m) { minus.push(m); });
    });
    (r.redLines || []).forEach(function (rl) { minus.unshift('【重点】' + rl.rule + '：' + rl.detail); });
    (r.compliance || []).forEach(function (c) {
      if (c.status === 'issue') minus.push('标签问题：' + c.rule + ' — ' + c.detail);
    });
    if (minus.length) {
      sec('值得留意（需结合剂量与个体情况看）');
      minus.slice(0, 8).forEach(function (m) {
        w('▸ ' + m);
        if (m.indexOf('标签问题：') === 0 || m.indexOf('【重点】') === 0) return; // 这两类本身已说明清楚
        var hint = null;
        for (var mi = 0; mi < MINUS_HINTS.length; mi++) {
          if (MINUS_HINTS[mi][0].test(m)) { hint = MINUS_HINTS[mi][1]; break; }
        }
        if (hint) w('　（说明：' + hint + '）');
      });
      w('以上扣分反映「配料表标注与配方结构」，不代表原料有害或品牌品质差。');
      w('');
    }

    // 三、优点
    var plus = [];
    DIMS.forEach(function (k) {
      var d = (sc.dims || {})[k];
      if (d && d.plus) d.plus.forEach(function (m) { plus.push(m); });
    });
    (r.highlights || []).slice(0, 3).forEach(function (h) { plus.push(h.name + '：' + h.note); });
    if (plus.length) {
      sec('优点');
      plus.slice(0, 6).forEach(function (m) { w('✓ ' + m); });
      w('');
    }

    // 四、营养成分保证值（有才写）
    if (r.guarantees && r.guarantees.items && r.guarantees.items.length) {
      sec('营养成分保证值');
      r.guarantees.items.forEach(function (g) {
        w('· ' + g.name + ' ' + (g.op || '≥') + g.value + '%' + (g.standard ? '（国标参考 ' + g.standard + '）' : ''));
      });
      if (r.guarantees.stageNote) w('· 适用阶段：' + r.guarantees.stageNote + (r.guarantees.stageAssumed ? '（按标签推测）' : ''));
      w('');
    }

    // 五、整体评价（识别不完整时不给确定性结论）
    var evals = [];
    if (r.reliability === 'unusable') {
      evals = [];
    } else if (r.reliability === 'low') {
      evals = [
        '识别不完整（覆盖率 ' + (r.meta && r.meta.coverage != null ? r.meta.coverage + '%' : '偏低') + '），本次评级仅作参考，不作为选粮依据。',
        '建议用文字版配料表重新分析后再判断。'
      ];
    } else {
      evals = (r.speciesNotes || []).slice();
      if (!evals.length) {
        if (sc.gradeLabel) evals.push(sc.gradeLabel);
        if (sc.total >= 85) evals.push('动物蛋白来源与添加剂体系都比较干净，属于同价位里比较省心的选择。');
        else if (sc.total >= 70) evals.push('主体配方没问题，扣分主要来自上面「值得留意」里的少数几项。');
        else if (sc.total >= 60) evals.push('可以作为日常主粮，但同价位里有更干净的配方，建议对比后再定。');
        else if (sc.total >= 50) evals.push('原料结构偏弱（谷物/填充物占比偏高），建议多对比几款再决定。');
        else evals.push('原料结构存在明确短板，长期作为主食不太推荐。');
      }
    }
    if (evals.length) {
      sec('整体评价');
      evals.forEach(function (x) { w('· ' + x); });
      w('');
    }

    // 六、同价位参考（引擎自带替代推荐）
    var alts = (r.alternatives || []).slice(0, 3);
    if (alts.length) {
      sec('同价位参考');
      alts.forEach(function (a) {
        w('· ' + a.name + '　' + a.score + a.grade + (a.price != null ? '　¥' + a.price : '') + (a.diff > 0 ? '（比本款高 ' + a.diff + ' 分）' : ''));
      });
      w('');
    }

    // 七、未识别成分（诚实披露，并说明不代表有害）
    if ((ing.unmatched || []).length) {
      sec('词库暂未收录（不代表有害）');
      w(ing.unmatched.slice(0, 15).join('、') + (ing.unmatched.length > 15 ? ' 等 ' + ing.unmatched.length + ' 项' : ''));
      w('说明：这些名词是分析词库尚未收录的写法，仅表示「未识别」，不等于有问题。');
      if ((r.reliability === 'low' || r.reliability === 'unusable') && (ing.unmatched || []).length >= 5) {
        w('提示：如果你是用照片识别的，这些多半是认错字（例如「木薯淀粉」被认成「木昔淀粉」），不代表粮里有奇怪原料。建议在微信里「长按图片 → 提取文字」后重新粘贴。');
      }
      w('');
    }

    // 八、一句话总结（识别不完整时不下结论）
    var summary;
    if (r.reliability === 'unusable') summary = '识别质量过低，本次不下结论；请用文字版配料表重新分析。';
    else if (r.reliability === 'low') summary = '识别不完整，暂不下结论；建议用文字版重测后再判断。';
    else summary = sc.total >= 85 ? '整体配料表结构优秀，建议结合个体情况选择。'
      : sc.total >= 70 ? '整体合格，有 1-2 处可优化，预算允许可以再挑挑。'
      : sc.total >= 60 ? '中规中矩，能喂，但有明显可改进的地方。'
      : sc.total >= 50 ? '配方偏弱，建议对比一下同价位的其他款。'
      : '配方存在明确问题（见上），不建议长期作为主食。';
    sec('一句话总结');
    w(summary);
    w('');

    // 数据来源标注（配料表来源 + 价格来源）
    sec('数据来源');
    var isrc = r.meta && r.meta.ingredientSource;
    w('配料表：' + (isrc && isrc.type === 'library' ? '品牌官网/官方资料采集' : '用户粘贴的文本') + '，请以包装实物为准');
    if (price != null) {
      var pd = (r.meta && r.meta.priceSource === 'library' && r.meta.priceSourceDetail)
        ? r.meta.priceSourceDetail
        : (r.meta && r.meta.priceSource === 'text' ? '从你粘贴的文本中识别' : (r.meta && r.meta.priceSource === 'user' ? '用户填写' : null));
      w(pd ? ('价格：' + pd) : '价格：来源待补');
    }
    w('');

    sec('免责声明');
    w(r.disclaimer || '本报告基于产品公开配料表与标签信息，仅供参考，不构成医疗或营养建议。宠物个体差异大，健康问题请咨询执业兽医。');
    return L.join('\n');
  }

  // 引擎初始化：用当前字典重算产品库分数（数据驱动，替代硬编码）
  //   ⚠️ 性能提示：339 款逐款 analyze 约 3.8s，小程序/低端设备冷启动不可接受。
  //   这类环境用 createEngine(dict, { skipRecalc: true }) 跳过，改由产品库里的预存
  //   score/grade/reliability 提供排序依据；用户实际查看某一款时仍会实时 analyze（准确）。
  if (!(options && options.skipRecalc)) recalcProductLib();

  return {
    analyze: analyze,
    analyzeBatch: analyzeBatch,
    findAlternatives: findAlternatives,
    // 产品库（重算后）：server 等消费方统一用 engine 实时重算的数据，避免两端硬编码漂移（2026-08-26）
    // reliability/coverage 必须导出：port-to-miniprogram 预计算依赖它标记不适用款（零食/处方粮 score=null），
    // 缺失会导致小程序搜索池不过滤这些款、null 分数参与排序产生 NaN（2026-11-15 P0 修复）
    productLib: PRODUCT_LIB.map(function (p) {
      return { id: p.id || null, name: p.name, species: p.species, price: p.price, priceSource: p.priceSource || null, score: p.score, grade: p.grade, reliability: p.reliability || null, coverage: p.coverage != null ? p.coverage : null, ingredients: p.ingredients || null, url: p.url || null };
    }),
    engineVersion: '2.4',
    dictVersion: (dict.meta && dict.meta.version) || 'unknown',
    ingredientCount: dict.ingredients.length,
    // 繁体归一工具（采集侧复用同一份映射，避免两处维护）
    toSimplified: toSimplified,
    // 产品库检索：搜品牌/产品名直接出分，无需粘贴配料表
    searchProducts: searchProducts,
    listBrands: listBrands,
    // 可复制报告（纯文本，微信/私信交付用）
    buildReportText: buildReportText
  };
});
