// 用真实的 mobile.html 报告页面跑配料表并截真实报告图
const puppeteer = require('puppeteer-core');
const path = require('path');
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';

// 逐字识别后的真实配料表（用户发的那款鲜鸡肉粮）
const TEXT = `原料组成：鲜鸡肉80%、鲜鸡肝6%、木薯淀粉、甘薯颗粒、灵芝粉2.3%、黄芪粉1.15%、人参粉1.01%、鱼油（三文鱼油）1%、啤酒酵母粉、奶酪粉0.5%、螺旋藻粉0.5%、蔓越莓粉0.4%、蜂花粉、党参粉0.12%、亚麻籽粉0.1%、茯苓粉0.1%、枸杞子粉0.8%、甘草粉0.05%、当归粉0.03%、薄荷粉0.01%。添加剂组成：果寡糖0.2%、甘露寡糖0.2%、天然类胡萝卜素、卵磷脂、牛磺酸、DL-蛋氨酸、维生素A乙酸酯、L-抗坏血酸、维生素D3、dl-α-生育酚乙酸酯、硝酸硫胺、核黄素、盐酸吡哆醇、氰钴胺、烟酸、叶酸、D-泛酸钙、D-生物素、氯化胆碱、氨基酸铁络合物、蛋氨酸铜络合物、氨基酸锌络合物、酵母硒、迷迭香提取物、酿酒酵母、枯草芽孢杆菌。产品成分分析保证值：粗蛋白质≥45%、粗脂肪≥18%、粗纤维≤9%、水分≤10%、粗灰分≤10%、钙≥1.0%、总磷≥0.8%、水溶性氯化物≥0.45%、牛磺酸≥0.2%`;

(async () => {
  const browser = await puppeteer.launch({
    executablePath: EDGE,
    headless: 'new',
    args: ['--no-sandbox', '--disable-gpu', '--allow-file-access-from-files']
  });
  const page = await browser.newPage();
  // 手机宽度渲染，2x 保证清晰
  await page.setViewport({ width: 430, height: 900, deviceScaleFactor: 2 });
  const fileUrl = 'file:///' + path.resolve('D:/workbyyd/宠物项目/mobile.html').replace(/\\/g, '/');
  await page.goto(fileUrl, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('#ing', { timeout: 10000 });

  // 填配料表（物种用默认犬，不填品牌名避免虚构口径）
  await page.evaluate((t) => {
    document.querySelector('#ing').value = t;
    document.querySelector('#ing').dispatchEvent(new Event('input', { bubbles: true }));
  }, TEXT);
  // 真实调用页面的分析函数
  await page.evaluate(() => { window.doAnalyze(); });
  await new Promise(r => setTimeout(r, 800));

  // 读取渲染结果的元信息
  const info = await page.evaluate(() => {
    const res = document.querySelector('#result');
    const cards = [...res.querySelectorAll('.card')].map(c => (c.querySelector('.box-title')?.innerText || '').trim());
    const r = window.__lastResult || {};
    return {
      height: res.scrollHeight,
      score: r.score && r.score.total,
      grade: r.score && r.score.grade,
      cards: cards.filter(Boolean),
      hasAlternatives: !!r.alternatives && r.alternatives.length > 0,
      altNames: r.alternatives ? r.alternatives.map(a => a.name) : [],
      unmatched: r.ingredients && r.ingredients.unmatched,
      matched: r.ingredients && r.ingredients.matched,
      total: r.ingredients && r.ingredients.total
    };
  });
  console.log(JSON.stringify(info, null, 2));

  // 整张报告长图
  const el = await page.$('#result');
  await el.screenshot({ path: 'D:/workbyyd/宠物项目/real-report-full.png', fullPage: false });
  // 首屏（分数头 + 前几张卡）
  await page.screenshot({ path: 'D:/workbyyd/宠物项目/real-report-top.png', clip: { x: 0, y: 0, width: 430, height: 900 } });

  // 聚焦版：仍是真实页面渲染，只隐藏后面的竞品替代/未识别/明细/免责，保留到优质成分为止
  await page.evaluate(() => {
    const res = document.querySelector('#result');
    const cards = [...res.children];
    const idx = cards.findIndex(c => c.textContent.includes('同价位更优替代'));
    if (idx > 0) cards.slice(idx).forEach(c => c.style.display = 'none');
  });
  await el.screenshot({ path: 'D:/workbyyd/宠物项目/real-report-focus.png', fullPage: false });

  await browser.close();
  console.log('DONE');
})().catch(e => { console.error('ERR', e); process.exit(1); });
