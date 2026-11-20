// 为枯木逢春的两款粮各截真实报告图
const puppeteer = require('puppeteer-core');
const path = require('path');
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';

const CASES = [
  {
    key: 'cuicui',
    text: '原料组成：肉类及其制品（鲜鸭肉30%、带骨鲜鸭肉10%、冻鸡肝、鸡油、鲜鸡胸肉）、玉米、大米、甜菜粕、鱼油、鸡蛋（冻蛋黄）、胡萝卜粉、梨干、纤维素、西兰花粉、冬瓜粉、苹果干、丝兰粉。冻干鸡肉蛋黄酥（1%）：原料组成：鸡蛋（冻蛋黄）70%、鲜鸡胸肉26%、鸡油、纤维素。添加剂组成：枯草芽孢杆菌、地衣芽孢杆菌、L-赖氨酸、茶多酚、迷迭香提取物、维生素A乙酸酯、维生素D3、天然维生素E、dl-α-生育酚乙酸酯、维生素B1、维生素B2、维生素B6、维生素B12、D-生物素、烟酰胺、D-泛酸钙、叶酸、氯化胆碱、氨基酸铜络合物、氨基酸铁络合物、氨基酸锌络合物、氯化钠、碘酸钙、酵母硒、磷酸氢钙、轻质碳酸钙、柠檬酸钾、天然类胡萝卜素。产品成分分析保证值：粗蛋白质≥25%、粗脂肪≥10%、粗纤维≤5%、粗灰分≤10%、水分≤10%、钙≥1.0%、总磷≥0.8%、水溶性氯化物≥0.45%、赖氨酸≥1.0%'
  },
  {
    key: 'chunfu',
    text: '原料组成：冻鸡肉（酶解技术）36%、鸡肉粉13%、红薯颗粒、鸡油（鸡脂）9%、木薯淀粉、鸡蛋粉3.5%、鸡肝粉2.5%、亚麻籽、甜菜粕、胡萝卜粒、南瓜、山药、山楂、车前子、苹果粒、西蓝花粉、葡萄糖酸盐、盐。添加剂组成：甘露寡糖、氯化胆碱、果寡糖、氯化钠、维生素A乙酸酯、维生素D3、dl-α-生育酚乙酸酯、硝酸硫胺、核黄素、盐酸吡哆醇、氰钴胺、烟酸、D-泛酸钙、叶酸、D-生物素、氨基酸铜络合物、氨基酸锌络合物、氨基酸铁络合物、碳酸钙、DL-蛋氨酸、硫酸软骨素、天然类胡萝卜素、茶多酚、迷迭香提取物。产品成分分析保证值：粗蛋白质≥30%、粗脂肪≥12%、粗纤维≤5%、粗灰分≤9%、总磷≥0.8%、钙≥1.0%、水分≤10%、赖氨酸≥1.2%、水溶性氯化物≥0.45%'
  }
];

(async () => {
  const browser = await puppeteer.launch({
    executablePath: EDGE,
    headless: 'new',
    args: ['--no-sandbox', '--disable-gpu', '--allow-file-access-from-files']
  });
  const page = await browser.newPage();
  await page.setViewport({ width: 430, height: 900, deviceScaleFactor: 2 });
  const fileUrl = 'file:///' + path.resolve('D:/workbyyd/宠物项目/mobile.html').replace(/\\/g, '/');

  for (const c of CASES) {
    await page.goto(fileUrl, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('#ing', { timeout: 10000 });
    await page.evaluate((t) => {
      document.querySelector('#ing').value = t;
      document.querySelector('#ing').dispatchEvent(new Event('input', { bubbles: true }));
    }, c.text);
    await page.evaluate(() => window.doAnalyze());
    await new Promise(r => setTimeout(r, 700));
    const info = await page.evaluate(() => {
      const r = window.__lastResult || {};
      return { score: r.score && r.score.total, grade: r.score && r.score.grade, matched: r.ingredients && r.ingredients.matched, total: r.ingredients && r.ingredients.total };
    });
    // 聚焦版：隐藏「同价位更优替代」到最后
    await page.evaluate(() => {
      const res = document.querySelector('#result');
      const cards = [...res.children];
      const idx = cards.findIndex(cc => cc.textContent.includes('同价位更优替代'));
      if (idx > 0) cards.slice(idx).forEach(cc => cc.style.display = 'none');
    });
    const el = await page.$('#result');
    await el.screenshot({ path: `D:/workbyyd/宠物项目/real-report-${c.key}.png`, fullPage: false });
    console.log(c.key, JSON.stringify(info));
  }
  await browser.close();
  console.log('DONE');
})().catch(e => { console.error('ERR', e); process.exit(1); });
