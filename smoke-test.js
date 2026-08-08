// 冒烟测试 — 验证引擎加载、核心评分逻辑、API 端点
// 用法:
//   node smoke-test.js          仅引擎测试
//   node smoke-test.js --api    引擎 + API 测试（需先启动 node server.js）
const { analyze, analyzeBatch } = require('./engine');

const cases = [
  {
    name: '示例·鲜朗低温烘焙',
    price: 33,
    text: '鲜鸡肉62%, 鲜鸭肉8%, 鲜鸡肝8%, 马铃薯全粉7%, 鸡油4%, 三文鱼油2%, 牛磺酸, 果寡糖',
    expectGrade: 'A'
  },
  {
    name: '皇家式配方（应低分）',
    price: 30,
    text: '玉米15%, 玉米蛋白粉12%, 小麦10%, 大米10%, 肉骨粉8%, 动物脂肪6%, 肉粉（来源未标明）5%, 蔗糖1%',
    expectGrade: null
  },
  {
    name: '高分配方',
    price: 30,
    text: '鲜鸡肉20%, 鸡肉粉18%, 鲜鸡肝5%, 糙米15%, 甘薯10%, 鸡油4%, 三文鱼油2%, 牛磺酸, 果寡糖',
    expectGrade: 'A'
  },
  {
    name: '冻干粮配方（新成分ING163应+15）',
    price: 55,
    text: '冻干生骨肉40%, 鲜鸡肉20%, 蛋黄粉5%, 木薯粉8%, 鱼油3%, 南瓜, 蓝莓, 牛磺酸, 嗜酸乳杆菌',
    expectGrade: 'A'
  },
  {
    name: '含禁用成分（应一票否决F）',
    price: 15,
    text: '玉米20%, 肉骨粉15%, 小麦10%, 动物脂肪5%, 丙二醇, 宠物口味增强剂',
    expectGrade: 'F'
  },
  {
    name: '猫粮无牛磺酸（一票否决F）',
    price: 40,
    species: '猫',
    text: '鲜鸡肉40%, 鸡肉粉20%, 马铃薯全粉10%, 鸡油8%, 鱼油2%, 果寡糖',
    expectGrade: 'F'
  },
  {
    name: '猫粮含牛磺酸（正常评分A）',
    price: 40,
    species: '猫',
    text: '鲜鸡肉40%, 鸡肉粉20%, 马铃薯全粉10%, 鸡油8%, 鱼油2%, 牛磺酸, 果寡糖',
    expectGrade: 'A'
  }
];

// ── v2.4 知识库融合用例 ──
const kbCases = [
  { name: '保证值达标加分（犬粗蛋白36%）', species: '犬',
    text: '鲜鸡肉55%, 鸡肉粉18%, 牛磺酸\n成分分析保证值：粗蛋白≥36%，粗脂肪≥15%，粗纤维≤5%，水分≤10%，粗灰分≤8%',
    check: r => r.guarantees && r.guarantees.protein.status === 'pass' && r.guarantees.items.length >= 5 },
  { name: '保证值低于国标红线（犬粗蛋白15%压D）', species: '犬',
    text: '鲜鸡肉55%, 鸡肉粉18%, 牛磺酸\n成分分析保证值：粗蛋白≥15%',
    check: r => r.score.total <= 49 && r.redLines.some(x => x.rule === '粗蛋白低于国标') },
  { name: '猫粮对照猫粮国标（GB/T 31217）', species: '猫',
    text: '鲜鸡肉40%, 鸡肉粉20%, 牛磺酸\n粗蛋白≥26%，粗脂肪≥9%',
    check: r => r.guarantees && r.guarantees.standardRef === 'GB/T 31217-2014' && r.guarantees.protein.status === 'pass' },
  { name: '犬粮丙二醇不触发红线（-10）', species: '犬',
    text: '鲜鸡肉55%, 鸡肉粉18%, 牛磺酸, 丙二醇',
    check: r => r.redLines.length === 0 && r.score.dims.additive.minus.some(m => m.includes('丙二醇')) },
  { name: '猫粮丙二醇红线（压34/F）', species: '猫',
    text: '鲜鸡肉40%, 鸡肉粉20%, 牛磺酸, 丙二醇',
    check: r => r.score.grade === 'F' && r.redLines.some(x => x.rule === '猫粮含丙二醇') },
  { name: '动物水解物合规违规', species: '犬',
    text: '鲜鸡肉55%, 鸡肉粉18%, 动物水解物, 牛磺酸',
    check: r => r.compliance.some(c => c.rule === '诱食剂标注' && c.status === 'issue') },
  { name: '裸肉名未标加工方式（仅标「牛肉」）', species: '犬',
    text: '牛肉, 鸡肉粉18%, 糙米15%, 牛磺酸',
    check: r => r.score.dims.transparency.minus.some(m => m.includes('未标加工方式')) },
  { name: '免责声明+红绿灯输出', species: '犬',
    text: '鲜鸡肉55%, 鸡肉粉18%, 牛磺酸',
    check: r => !!r.disclaimer && r.score.trafficLight === '🟢' }
];
for (const c of kbCases) {
  const r = analyze(c.text, { species: c.species });
  const ok = c.check(r);
  if (!ok) failed++;
  console.log(`${ok ? '✅' : '❌'} ${c.name}: ${r.score.total}分 [${r.score.grade}] ${r.score.trafficLight}`);
}

let failed = 0;
for (const c of cases) {
  const r = analyze(c.text, { name: c.name, price: c.price, species: c.species });
  const matched = `${r.ingredients.matched}/${r.ingredients.total}`;
  const ok = !c.expectGrade || r.score.grade === c.expectGrade;
  if (!ok) failed++;
  console.log(`${ok ? '✅' : '❌'} ${c.name}: ${r.score.total}分 [${r.score.grade}] 匹配${matched}`);
}

// 品牌自动识别：首段为品牌时剥离并填入产品名，不参与成分解析
const brandTest = analyze('麦富迪 BARF冻干粮，鲜鸡肉62%, 鸡肉粉18%, 糙米15%', {});
const brandOk = brandTest.meta.product === '麦富迪 BARF冻干粮' && brandTest.ingredients.all[0].name === '鲜鸡肉';
if (!brandOk) failed++;
console.log(`${brandOk ? '✅' : '❌'} 品牌自动识别: 产品名「${brandTest.meta.product}」第一位「${brandTest.ingredients.all[0].name}」`);

// 无效输入识别：营销文案应触发 notIngredients
const junkTest = analyze('这是麦富迪旗舰BARF霸弗系列中最畅销的款式，鸡肉配方，全价成犬粮，0谷物0麸质，精选原料', {});
const junkOk = junkTest.notIngredients === true;
if (!junkOk) failed++;
console.log(`${junkOk ? '✅' : '❌'} 无效输入识别: notIngredients=${junkTest.notIngredients}（匹配 ${junkTest.ingredients.matched}/${junkTest.ingredients.total}）`);

const batch = analyzeBatch(cases.map(c => ({ name: c.name, price: c.price, text: c.text })));
console.log(`\n批量推荐数: ${batch.recommendations.length}`);
for (const rec of batch.recommendations) {
  console.log(`  推荐: ${rec.from.product}(${rec.from.score}) → ${rec.to.product}(${rec.to.score}) +${rec.diff}分`);
}

// ── API 测试（--api 且服务器已启动时执行）──
async function testApi() {
  const BASE = 'http://localhost:3000';
  const check = async (label, fn) => {
    try {
      const ok = await fn();
      console.log(`${ok ? '✅' : '❌'} API ${label}`);
      if (!ok) failed++;
    } catch (e) {
      console.log(`❌ API ${label}: ${e.message}`);
      failed++;
    }
  };

  console.log('\n── API 测试 ──');

  await check('GET /health', async () => {
    const r = await (await fetch(BASE + '/health')).json();
    return r.status === 'ok' && r.ingredients >= 80;
  });

  await check('POST /analyze 与本地引擎结果一致', async () => {
    const text = cases[0].text;
    const local = analyze(text, { name: cases[0].name, price: cases[0].price });
    const res = await fetch(BASE + '/analyze', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text, name: cases[0].name, price: cases[0].price })
    });
    const remote = await res.json();
    return res.ok && remote.score.total === local.score.total && remote.score.grade === local.score.grade;
  });

  await check('POST /analyze 缺少 text 返回 400', async () => {
    const res = await fetch(BASE + '/analyze', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({})
    });
    return res.status === 400;
  });

  await check('POST /analyze/batch', async () => {
    const res = await fetch(BASE + '/analyze/batch', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ cases: cases.map(c => ({ text: c.text, name: c.name, price: c.price })) })
    });
    const r = await res.json();
    return res.ok && Array.isArray(r.results) && r.results.length === cases.length;
  });

  await check('GET /ingredient/ING163（冻干生骨肉）', async () => {
    const res = await fetch(BASE + '/ingredient/ING163');
    const r = await res.json();
    return res.ok && r.name === '冻干生骨肉';
  });

  await check('GET /ingredient/不存在 返回 404', async () => {
    const res = await fetch(BASE + '/ingredient/ING999');
    return res.status === 404;
  });

  await check('路径穿越被拒绝', async () => {
    const res = await fetch(BASE + '/%2e%2e%2f%2e%2e%2fetc%2fpasswd');
    return res.status === 403 || res.status === 404;
  });

  await check('GET /dict/stats', async () => {
    const r = await (await fetch(BASE + '/dict/stats')).json();
    return r.total >= 80 && r.byCategory && r.byRiskLevel;
  });

  await check('GET /products 产品库', async () => {
    const res = await fetch(BASE + '/products');
    const r = await res.json();
    return res.ok && r.total >= 9 && Array.isArray(r.products);
  });

  await check('POST /analyze 返回排名锚点', async () => {
    const res = await fetch(BASE + '/analyze', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: cases[0].text, price: 33, species: '犬' })
    });
    const r = await res.json();
    return res.ok && r.ranking && r.ranking.rank >= 1 && r.ranking.priceBand && r.ranking.recommendation == null;
  });

  await check('POST /analyze 低分粮返回同价位推荐', async () => {
    const res = await fetch(BASE + '/analyze', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: cases[1].text, price: 30 })
    });
    const r = await res.json();
    return res.ok && r.ranking && r.ranking.recommendation && r.ranking.recommendation.score > r.score.total;
  });

  await check('POST /analyze 返回替代推荐清单（alternatives）', async () => {
    const res = await fetch(BASE + '/analyze', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: cases[1].text, price: 30 })
    });
    const r = await res.json();
    return res.ok && r.ranking && Array.isArray(r.ranking.alternatives) && r.ranking.alternatives.length > 0 && r.ranking.alternatives.length <= 3;
  });

  await check('POST /analyze 产品库价格自动补全', async () => {
    const res = await fetch(BASE + '/analyze', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: '鲜朗 低温烘焙 鲜鸡肉62%, 鸡肉粉18%, 糙米15%' })  // 不传价格
    });
    const r = await res.json();
    return res.ok && r.meta.priceSource === 'library' && r.meta.priceHint === 33 && r.ranking && r.ranking.priceBand;
  });

  await check('POST /analyze 猫粮无牛磺酸一票否决', async () => {
    const res = await fetch(BASE + '/analyze', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: cases[5].text, species: '猫' })
    });
    const r = await res.json();
    return res.ok && r.score.grade === 'F' && r.meta.species === '猫' && r.speciesNotes.length > 0;
  });

  await check('POST /ocr 缺少 image 返回 400', async () => {
    const res = await fetch(BASE + '/ocr', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({})
    });
    return res.status === 400;
  });

  await check('POST /ocr 识别管线（1x1 PNG 往返）', async () => {
    const res = await fetch(BASE + '/ocr', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ image: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==' })
    });
    const r = await res.json();
    return res.ok && typeof r.text === 'string' && typeof r.confidence === 'number';
  });
}

(async () => {
  if (process.argv.includes('--api')) await testApi();
  if (failed > 0) {
    console.error(`\n❌ ${failed} 个用例未达预期`);
    process.exit(1);
  }
  console.log('\n✅ 冒烟测试通过');
})();
