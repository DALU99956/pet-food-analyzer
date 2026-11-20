// Day 3 代跑：在线上环境完整走一遍「搜产品 → 出分 → 复制报告」
// 用法: node day3-live-run.js [url]   （默认跑线上正式链接）
const puppeteer = require('puppeteer-core');
const fs = require('fs');
const path = require('path');

const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const URL = process.argv[2] || 'https://299cbcfc50d44d6084cf2f50b1278305.app.workbuddy.link/';
const OUT_MD = path.join(__dirname, 'Day3_5份成品报告.md');
const OUT_JSON = path.join(__dirname, '.tmp', 'day3-live.json');

const PICKS = [
  { term: '诚实一口', must: 'BN01',     species: '犬', label: '犬·高分样本' },
  { term: '疯狂小狗', must: '鸡肉燕麦', species: '犬', label: '犬·低分样本（Day 6 内容素材）' },
  { term: '网易严选', must: '冻干三拼', species: '犬', label: '犬·平价高分' },
  { term: '高爷家',   must: '烘焙猫粮', species: '猫', label: '猫·高分样本' },
  { term: '力狼',     must: '鸭肉鲜肉', species: '猫', label: '猫·中低分样本' },
];

const sleep = ms => new Promise(r => setTimeout(r, ms));

(async () => {
  if (!fs.existsSync(path.dirname(OUT_JSON))) fs.mkdirSync(path.dirname(OUT_JSON), { recursive: true });

  const browser = await puppeteer.launch({
    executablePath: EDGE,
    headless: 'new',
    args: ['--no-sandbox', '--disable-gpu', '--no-proxy-server']
  });
  const page = await browser.newPage();
  await page.setViewport({ width: 420, height: 900 });
  const errs = [];
  page.on('pageerror', e => errs.push('PAGEERROR: ' + e.message));

  console.log('打开线上页面:', URL);
  await page.goto(URL, { waitUntil: 'networkidle2', timeout: 60000 });

  // 等引擎 + 搜索能力就绪
  await page.waitForFunction(
    'window.PetFoodAnalyzer && typeof window.PetFoodAnalyzer.searchProducts === "function"',
    { timeout: 45000 }
  );
  const info = await page.evaluate(() => ({
    count: window.PetFoodAnalyzer.ingredientCount,
    dict: window.PetFoodAnalyzer.dictVersion,
    lib: (window.PetFoodAnalyzer.productLib || []).length
  }));
  console.log(`引擎就绪：字典 ${info.dict}（${info.count} 条）| 产品库 ${info.lib} 款`);

  const results = [];
  for (const p of PICKS) {
    const t0 = Date.now();
    const r = await page.evaluate((term, must, sp) => {
      try {
        setSpecies(sp);
        setMode('search');
        const inp = document.getElementById('search-input');
        inp.value = term;
        if (typeof doSearch !== 'function') return { ok: false, why: 'doSearch 不存在' };
        doSearch();
        const items = window.SEARCH_ITEMS || [];
        const idx = items.findIndex(it => (it.name || '').indexOf(must) >= 0);
        if (idx < 0) return { ok: false, why: '未找到目标产品', count: items.length, names: items.slice(0, 8).map(x => x.name) };
        pickProduct(idx);
        const res = window.__lastResult;
        if (!res) return { ok: false, why: 'pickProduct 后无结果' };
        return {
          ok: true,
          name: (res.meta && (res.meta.product || res.meta.detectedName)) || '',
          species: res.meta && res.meta.species,
          price: res.meta && res.meta.priceHint != null ? res.meta.priceHint : null,
          score: res.score && res.score.total,
          grade: res.score && res.score.grade,
          reliability: res.reliability || '',
          report: window.PetFoodAnalyzer.buildReportText(res)
        };
      } catch (e) { return { ok: false, why: '异常: ' + e.message }; }
    }, p.term, p.must, p.species);
    r.ms = Date.now() - t0;
    r.pick = p;
    results.push(r);
    console.log(r.ok
      ? `✅ ${p.term} → ${r.name} | ${r.score}${r.grade} | ${r.ms}ms | 报告 ${r.report.length} 字`
      : `❌ ${p.term} → ${r.why}`);
    await sleep(250);
  }

  fs.writeFileSync(OUT_JSON, JSON.stringify({ url: URL, at: new Date().toISOString(), results }, null, 2), 'utf8');

  // 生成成品报告 md
  const okList = results.filter(r => r.ok);
  const L = [];
  L.push('# Day 3 · 5 份成品报告（已由 AI 代跑完成）');
  L.push('');
  L.push('> 生成时间：' + new Date().toISOString().slice(0, 10) + '　|　跑通环境：**线上正式链接**（与发给群友的同一个）');
  L.push('> 用途：这 5 份是**练手成品 + 交付格式参照**，不需要发给任何人。');
  L.push('');
  L.push('## 先说结果');
  L.push('');
  L.push('- **' + okList.length + '/5 在线上环境跑通**（打开页面 → 搜产品 → 点结果 → 出分 → 复制报告全文）');
  if (okList.length) {
    L.push('- 每份从「点名产品」到「报告到手」平均 ' + Math.round(okList.reduce((a, b) => a + b.ms, 0) / okList.length) + ' ms——「算」这一环已经归零，你真正要花的只有审读 + 补收尾句');
  }
  L.push('');
  L.push('## 真实交付时你的分工（Day 4-5）');
  L.push('');
  L.push('1. 狗友把粮（名字/照片）发你 → **你转给我**');
  L.push('2. 我生成「完整报告 + 结合他家狗情况的收尾句」');
  L.push('3. 你审一遍 → 粘贴发送');
  L.push('');
  L.push('---');
  results.forEach((r, i) => {
    L.push('');
    if (!r.ok) { L.push('## #' + (i + 1) + ' ' + r.pick.term + ' ❌ 未跑通（' + r.why + '）'); return; }
    L.push('## #' + (i + 1) + ' ' + r.name + ' · ' + r.score + r.grade + '（' + r.species + '）');
    L.push('');
    L.push('搜索词 `' + r.pick.term + '`　|　' + r.pick.label + '　|　线上实测：**' + r.score + r.grade + '**' + (r.price != null ? '　|　¥' + r.price : ''));
    L.push('');
    L.push('```');
    L.push(String(r.report).trim());
    L.push('```');
  });
  L.push('');
  L.push('---');
  L.push('');
  L.push('> 这 5 款都来自产品库、不是狗友的粮，所以**不用发**。等 Day 4 联系上狗友，真实交付走上面「分工」流程，那 5 份才需要发出去。');
  fs.writeFileSync(OUT_MD, L.join('\n'), 'utf8');

  console.log('');
  console.log('已生成: Day3_5份成品报告.md');
  console.log('页面错误数:', errs.length, errs.slice(0, 3).join(' | '));
  await browser.close();
  process.exit(okList.length === 5 ? 0 : 1);
})().catch(e => { console.error('运行失败:', e.message); process.exit(2); });
