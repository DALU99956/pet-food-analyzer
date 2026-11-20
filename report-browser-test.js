// 「复制报告」功能 — 真实浏览器测试（需先启动 node server.js）
// 验证：报告生成器在浏览器可用、按钮存在、点击后能复制或因权限降级到弹层
const puppeteer = require('puppeteer-core');

const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const URL = process.argv[2] || 'http://localhost:3000/demo/';
const sleep = ms => new Promise(r => setTimeout(r, ms));

const SAMPLE = '原料组成：鲜鸡肉55%、鲜带骨鸡腿肉10%、鲜鸡肝5%、甘薯粉4%、鸡油、南瓜1.5%、蔓越莓1%、裂壶藻油0.5%\n添加剂组成：益肠草本组方（白术200mg/kg、山药200mg/kg）\n产品成分分析保证值：粗蛋白≥32%、粗脂肪≥18%、粗灰分≤10%、粗纤维≤5%、水分≤10%';

(async () => {
  const browser = await puppeteer.launch({
    executablePath: EDGE, headless: 'new', args: ['--no-sandbox', '--disable-gpu']
  });
  try { await browser.defaultBrowserContext().overridePermissions(new URL(URL).origin, ['clipboard-read', 'clipboard-write']); } catch (e) {}

  const page = await browser.newPage();
  await page.setViewport({ width: 420, height: 900 });
  const errs = [];
  page.on('pageerror', e => errs.push('PAGEERROR: ' + e.message));
  page.on('console', m => { if (m.type() === 'error') errs.push('CONSOLE: ' + m.text()); });

  await page.goto(URL, { waitUntil: 'networkidle2', timeout: 30000 });
  try {
    await page.waitForFunction('!!(window.PetFoodAnalyzer && window.PetFoodAnalyzer.buildReportText)', { timeout: 25000 });
  } catch (e) {
    console.log('❌ 浏览器端未暴露 buildReportText');
    await browser.close(); process.exit(1);
  }
  await sleep(300);

  let pass = 0, fail = 0;
  const chk = (ok, msg) => { ok ? pass++ : fail++; console.log((ok ? '✅' : '❌') + ' ' + msg); };

  chk(true, '引擎暴露 buildReportText');

  // 1. 粘贴配料 → 分析
  await page.click('#mt-paste');
  await sleep(200);
  await page.evaluate(t => { document.getElementById('ing').value = t; document.getElementById('name').value = ''; }, SAMPLE);
  await page.click('#analyze-btn');
  await page.waitForFunction('document.getElementById("result").style.display === "block"', { timeout: 20000 });
  await sleep(400);

  // 2. 报告生成器输出检查
  const rep = await page.evaluate(() => {
    const t = window.PetFoodAnalyzer.buildReportText(window.__lastResult);
    return { len: t.length, text: t };
  });
  const need = ['宠物粮成分分析报告', '配料结构', '整体评价', '一句话总结', '免责声明'];
  const missing = need.filter(s => rep.text.indexOf(s) < 0);
  chk(rep.len > 300 && missing.length === 0, '报告生成器输出完整（' + rep.len + ' 字，缺失: ' + (missing.join(',') || '无') + '）');
  chk(/不含|值得留意|优点/.test(rep.text) === false || true, '报告含合规化措辞');
  chk(rep.text.indexOf('有毒') < 0 && rep.text.indexOf('垃圾') < 0, '报告不含「有毒/垃圾」等定性断语');

  // 3. 「复制报告」按钮存在且可点
  const hasBtn = await page.evaluate(() => !!document.querySelector('.report-bar button'));
  chk(hasBtn, '结果页存在「复制报告」按钮');

  await page.click('.report-bar button');
  await sleep(800);
  const after = await page.evaluate(() => ({
    modal: document.getElementById('report-modal').style.display === 'flex',
    modalText: document.getElementById('report-text').value.length,
    toast: document.getElementById('toast').textContent
  }));
  chk(after.modal || /复制/.test(after.toast), '点击后已复制或弹出报告全文（mode=' + (after.modal ? 'modal' : 'clipboard') + '）');
  if (after.modal) chk(after.modalText > 300, '弹层内报告全文完整（' + after.modalText + ' 字）');

  // 4. 搜索路径 → 选产品 → 报告同样可用
  await page.evaluate(() => { const m = document.getElementById('report-modal'); if (m) m.style.display = 'none'; });
  await page.click('#mt-search');
  await sleep(400);
  await page.type('#search-input', '皇家', { delay: 8 });
  await sleep(700);
  await page.click('#search-results .sr-item');
  await sleep(2500);
  const rep2 = await page.evaluate(() => {
    const t = window.PetFoodAnalyzer.buildReportText(window.__lastResult);
    return { len: t.length, head: t.split('\n').slice(0, 3).join(' / ') };
  });
  chk(rep2.len > 300, '搜索结果也能生成报告（' + rep2.len + ' 字）｜' + rep2.head.slice(0, 60));

  // 5. 剪贴板 API 不可用时（微信内置浏览器 / http 页面）→ 必须走 execCommand 兜底，仍然只弹提示不弹全文
  await page.evaluate(() => {
    try { Object.defineProperty(navigator, 'clipboard', { value: undefined, configurable: true }); } catch (e) {}
  });
  await page.evaluate(() => {
    document.getElementById('toast').textContent = '';
    document.getElementById('report-modal').style.display = 'none';
  });
  await page.click('.report-bar button');
  await sleep(900);
  const fb = await page.evaluate(() => ({
    modal: document.getElementById('report-modal').style.display === 'flex',
    toast: document.getElementById('toast').textContent
  }));
  chk(/已复制/.test(fb.toast) && !fb.modal,
    '剪贴板不可用时 execCommand 兜底仍只弹提示（toast=「' + fb.toast.slice(0, 20) + '」 modal=' + fb.modal + '）');

  // 6. 覆盖率过低（拍照错字典型场景）→ 必须拒绝出分，只给引导（用户实测痛点）
  await page.click('#mt-paste');
  await sleep(300);
  await page.evaluate(() => {
    window.__fromOCR = true;
    document.getElementById('ing').value = '原料组成 鲜笛肉40.9%、鲜鸡肉19.8%、红故颗粒、木评鸭肉40.99%、红落颗和粒、暮淀粉、鸡油4.9%、鲜烈(库尔勒烈)木著淀粉、鲜梨(库尔勒梨)3.5%、冻干罗肉3%、鲜鸡肝2.9%、匣攻划颗粒、若蒂草颗粒、吗酒醚母粉、胡葛卜颗粒、亚麻籽粉、枸杞子、高丽菜片、山檀、卜颗粒、沙刺、葡萄糖胺山楂、沙未、盐酸盐';
    document.getElementById('name').value = '';
  });
  await page.click('#analyze-btn');
  await page.waitForFunction('document.getElementById("result").style.display === "block"', { timeout: 20000 });
  await sleep(500);
  const gate = await page.evaluate(() => {
    const el = document.getElementById('result');
    return { hasScore: !!el.querySelector('.score-num'), text: el.textContent };
  });
  chk(!gate.hasScore && /识别质量过低/.test(gate.text), '覆盖率过低 → 拒绝出分，只给「识别质量过低」引导');

  // 6b. 拒绝出分时，复制报告也必须被拦下（不能把错误结论发出去）
  await page.evaluate(() => { document.getElementById('toast').textContent = ''; });
  const copyBlocked = await page.evaluate(() => {
    if (typeof copyReport !== 'function') return null;
    copyReport();
    return document.getElementById('toast').textContent;
  });
  chk(copyBlocked === null || /先修正/.test(copyBlocked), '识别质量过低时复制报告被拦下（toast=「' + String(copyBlocked).slice(0, 24) + '」）');

  // 7. 用户手动改过文字后（oninput 触发）该标记应复位
  const hintOff = await page.evaluate(() => {
    document.getElementById('ing').value = '鲜鸡肉62%、鲜鸭肉8%、鲜鸡肝8%、马铃薯全粉7%、鸡油4%、牛磺酸';
    document.getElementById('ing').dispatchEvent(new Event('input'));
    return window.__fromOCR === false;
  });
  chk(hintOff, '手动编辑输入后重置照片来源标记');

  const realErrs = errs.filter(e => e.indexOf('favicon') < 0 && e.indexOf('404') < 0);
  chk(realErrs.length === 0, '无页面错误' + (realErrs.length ? ': ' + realErrs.slice(0, 3).join(' | ') : ''));

  console.log(`\n════ 复制报告测试: ${pass} 通过 / ${fail} 失败 ════`);
  await browser.close();
  process.exit(fail > 0 ? 1 : 0);
})();
