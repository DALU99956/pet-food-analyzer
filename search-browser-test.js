// 产品搜索功能 — 真实浏览器测试（需先启动 node server.js）
// 验证：搜索模式切换、关键词检索、筛选、点击结果直接出报告
const puppeteer = require('puppeteer-core');

const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
// 可选：node search-browser-test.js http://localhost:3000/mobile.html
const URL = process.argv[2] || 'http://localhost:3000/demo/';
const sleep = ms => new Promise(r => setTimeout(r, ms));

const CASES = [
  { q: '皇家', min: 5 },
  { q: '渴望', min: 1 },
  { q: '皇家I27', min: 1 },          // 中英边界拆分
  { q: '鲜朗', min: 1 },
  { q: '麦富迪鸡肉', min: 1 },        // 中文 2-gram 兜底
  { q: 'zzz不存在zzz', empty: true }
];

(async () => {
  const browser = await puppeteer.launch({
    executablePath: EDGE, headless: 'new', args: ['--no-sandbox', '--disable-gpu']
  });
  const page = await browser.newPage();
  await page.setViewport({ width: 420, height: 900 });
  const errs = [];
  page.on('pageerror', e => errs.push('PAGEERROR: ' + e.message));
  page.on('console', m => { if (m.type() === 'error') errs.push('CONSOLE: ' + m.text()); });

  await page.goto(URL, { waitUntil: 'networkidle2', timeout: 30000 });
  // 引擎要 fetch 字典 + 重算 333 款产品分数，需等待就绪（不要用固定延时）
  try {
    await page.waitForFunction('!!(window.PetFoodAnalyzer && window.PetFoodAnalyzer.searchProducts)', { timeout: 25000 });
  } catch (e) {
    const st = await page.evaluate(() => ({
      hasFactory: typeof window.PetFoodEngineFactory,
      hasAnalyzer: !!window.PetFoodAnalyzer,
      libLen: window.PetFoodAnalyzer ? (window.PetFoodAnalyzer.productLib || []).length : -1,
      keys: window.PetFoodAnalyzer ? Object.keys(window.PetFoodAnalyzer) : []
    }));
    console.log('❌ 引擎未就绪:', JSON.stringify(st));
    await browser.close();
    process.exit(1);
  }
  await sleep(300);

  const ready = await page.evaluate(() => !!(window.PetFoodAnalyzer && window.PetFoodAnalyzer.searchProducts));
  const libSize = await page.evaluate(() => (window.PetFoodAnalyzer && window.PetFoodAnalyzer.productLib || []).length);
  console.log('浏览器内搜索能力:', ready ? '✅' : '❌', '| 产品库:', libSize, '款');
  if (!ready) { console.log('❌ 引擎未暴露 searchProducts'); await browser.close(); process.exit(1); }

  let pass = 0, fail = 0;

  // 切换到搜索模式
  await page.click('#mt-search');
  await sleep(500);
  const modeOk = await page.evaluate(() => document.getElementById('search-panel').style.display !== 'none'
    && document.getElementById('paste-panel').style.display === 'none');
  modeOk ? pass++ : fail++;
  console.log((modeOk ? '✅' : '❌') + ' 模式切换（粘贴 ↔ 搜索）');

  for (const c of CASES) {
    await page.evaluate(() => { document.getElementById('search-input').value = ''; });
    await page.type('#search-input', c.q, { delay: 8 });
    await sleep(600);
    const r = await page.evaluate(() => ({
      count: document.querySelectorAll('#search-results .sr-item').length,
      hint: document.getElementById('search-hint').textContent,
      empty: !!document.querySelector('#search-results .sr-empty'),
      first: (document.querySelector('#search-results .sr-name') || {}).textContent || ''
    }));
    const ok = c.empty ? r.empty : (r.count >= c.min);
    ok ? pass++ : fail++;
    console.log((ok ? '✅' : '❌') + ` 搜「${c.q}」→ ${r.count} 条` + (r.first ? (' | 首条: ' + r.first.slice(0, 26)) : '') + (r.empty ? ' | 无结果提示' : ''));
  }

  // 筛选：猫粮 + A 级
  await page.evaluate(() => { document.getElementById('search-input').value = ''; });
  await page.select('#f-grade', 'A');
  await page.click('#sp-cat');
  await sleep(700);
  const f = await page.evaluate(() => {
    const subs = [...document.querySelectorAll('#search-results .sr-sub')].map(e => e.textContent);
    return { n: subs.length, allCat: subs.every(s => s.indexOf('猫') >= 0), hint: document.getElementById('search-hint').textContent };
  });
  const fOk = f.n > 0 && f.allCat;
  fOk ? pass++ : fail++;
  console.log((fOk ? '✅' : '❌') + ` 筛选（猫粮 + A 级）→ ${f.n} 条，全部为猫粮: ${f.allCat}`);

  // 点击结果 → 直接出报告
  await page.select('#f-grade', '');
  await page.evaluate(() => { document.getElementById('search-input').value = ''; });
  await page.type('#search-input', '皇家', { delay: 8 });
  await sleep(600);
  await page.click('#search-results .sr-item');
  await sleep(3000);
  const rep = await page.evaluate(() => {
    const res = document.getElementById('result');
    const badge = res.querySelector('.score-badge');
    const num = res.querySelector('.score-num');
    const alts = res.querySelectorAll('.dim-card');
    return {
      visible: res.style.display !== 'none',
      badge: badge ? badge.textContent.trim() : '',
      score: num ? num.textContent.trim() : '',
      dims: alts.length
    };
  });
  const rOk = rep.visible && rep.badge && rep.dims > 0;
  rOk ? pass++ : fail++;
  console.log((rOk ? '✅' : '❌') + ` 点击结果直接出报告 → ${rep.score} ${rep.badge}（${rep.dims} 个维度卡）`);

  if (errs.length) { console.log('页面错误:'); errs.slice(0, 4).forEach(e => console.log('   ' + e)); }
  console.log(`\n════ 搜索测试: ${pass} 通过 / ${fail} 失败 ════`);
  await browser.close();
  process.exit(fail > 0 ? 1 : 0);
})();
