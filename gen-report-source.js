// 生成内容图文用的干净报告源图：真跑 mobile.html，隐藏竞品替代/复制按钮/来源行
const puppeteer = require('puppeteer-core');
const path = require('path');
const fs = require('fs');
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const OUT = 'D:/workbyyd/宠物项目/.tmp-content-post/full-report.png';

// 与 capture-real-report.js 同一份真实配料表（鲜鸡肉80%那款，102A）
const TEXT = `原料组成：鲜鸡肉80%、鲜鸡肝6%、木薯淀粉、甘薯颗粒、灵芝粉2.3%、黄芪粉1.15%、人参粉1.01%、鱼油（三文鱼油）1%、啤酒酵母粉、奶酪粉0.5%、螺旋藻粉0.5%、蔓越莓粉0.4%、蜂花粉、党参粉0.12%、亚麻籽粉0.1%、茯苓粉0.1%、枸杞子粉0.8%、甘草粉0.05%、当归粉0.03%、薄荷粉0.01%。添加剂组成：果寡糖0.2%、甘露寡糖0.2%、天然类胡萝卜素、卵磷脂、牛磺酸、DL-蛋氨酸、维生素A乙酸酯、L-抗坏血酸、维生素D3、dl-α-生育酚乙酸酯、硝酸硫胺、核黄素、盐酸吡哆醇、氰钴胺、烟酸、叶酸、D-泛酸钙、D-生物素、氯化胆碱、氨基酸铁络合物、蛋氨酸铜络合物、氨基酸锌络合物、酵母硒、迷迭香提取物、酿酒酵母、枯草芽孢杆菌。产品成分分析保证值：粗蛋白质≥45%、粗脂肪≥18%、粗纤维≤9%、水分≤10%、粗灰分≤10%、钙≥1.0%、总磷≥0.8%、水溶性氯化物≥0.45%、牛磺酸≥0.2%`;

(async () => {
  const browser = await puppeteer.launch({
    executablePath: EDGE, headless: 'new',
    args: ['--no-sandbox', '--disable-gpu', '--allow-file-access-from-files']
  });
  const page = await browser.newPage();
  await page.setViewport({ width: 430, height: 900, deviceScaleFactor: 2 });
  const fileUrl = 'file:///' + path.resolve('D:/workbyyd/宠物项目/mobile.html').replace(/\\/g, '/');
  await page.goto(fileUrl, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('#ing', { timeout: 10000 });
  await page.evaluate((t) => {
    document.querySelector('#ing').value = t;
    document.querySelector('#ing').dispatchEvent(new Event('input', { bubbles: true }));
  }, TEXT);
  await page.evaluate(() => window.doAnalyze());
  await new Promise(r => setTimeout(r, 800));

  // 隐藏工具痕迹：竞品替代及之后所有卡片、复制报告按钮、配料表来源行
  const hidden = await page.evaluate(() => {
    const res = document.querySelector('#result');
    const cards = [...res.children];
    const idx = cards.findIndex(c => c.textContent.includes('同价位更优替代'));
    let cut = 0;
    if (idx > 0) { cards.slice(idx).forEach(c => c.style.display = 'none'); cut = cards.length - idx; }
    const hides = [];
    res.querySelectorAll('.report-bar').forEach(e => { e.style.display = 'none'; hides.push('report-bar'); });
    res.querySelectorAll('.source-line').forEach(e => { e.style.display = 'none'; hides.push('source-line'); });
    return { cut, hides, height: res.scrollHeight };
  });
  console.log('hidden', JSON.stringify(hidden));

  const el = await page.$('#result');
  fs.mkdirSync(path.dirname(OUT), { recursive: true });
  await el.screenshot({ path: OUT });
  const b = fs.readFileSync(OUT);
  console.log('saved', OUT, b.readUInt32BE(16) + 'x' + b.readUInt32BE(20));
  await browser.close();
})().catch(e => { console.error('ERR', e); process.exit(1); });
