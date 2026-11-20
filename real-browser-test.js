// 真实浏览器端到端测试 — 用系统 Edge 打开 demo 页面，模拟用户完整操作
// 用法: node real-browser-test.js  （需先启动 node server.js）
const puppeteer = require('puppeteer-core');

const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const URL = 'http://localhost:3000/demo';
const SHOT_DIR = __dirname + '/.browser-test';

const SCENARIOS = [
  { name: '空格分隔品牌', text: '麦富迪 鲜鸡肉62%, 鸡肉粉18%, 糙米15%', expectName: '麦富迪', expectFirst: '鲜鸡肉' },
  { name: '无品牌', text: '鲜鸡肉62%, 鸡肉粉18%, 糙米15%', expectName: '', expectFirst: '鲜鸡肉' },
  { name: '品牌：前缀', text: '品牌：皇家 小型成犬，玉米15%, 玉米蛋白粉12%, 小麦10%, 大米10%, 肉骨粉8%', expectName: '皇家 小型成犬', expectFirst: '玉米' },
  { name: '真实BARF配料表', text: '麦富迪 鲜带骨鸡腿肉、甘薯粉、紫薯块、烘干鸡肉、马铃薯粉、沙棘、蔓越莓、裂壶藻油（DHA的主要来源）、纤维素、白术、200mg、kg、山药、200mg、kg、黄芪、100mg、kg、茯苓、100mg、kg、马齿苋、100mg、kg、乌梅、100mg、kg、另含：、BARF生骨肉冻干（由鲜鸡肉、鲜带骨鸡腿肉、鲜鸡心等按70%肌肉+10%带骨肉+10%内脏+10%平衡营养素比例制成）、另添加：、110亿CFU、kg、活性益生菌（枯草芽孢杆菌）', expectName: '麦富迪', expectFirst: '鲜带骨鸡腿肉' },
  { name: '营销文案（应提示非配料表）', text: '麦富迪 霸弗丛林食谱天然犬粮 鸡肉配方 全价成犬粮（2.0升级款）这是麦富迪旗舰BARF霸弗系列中最畅销的款式，鸡肉配方，0谷物0麸质，精选原料', expectName: '麦富迪 霸弗丛林食谱天然犬粮 鸡肉配方', expectFirst: null, expectWarning: true },
  { name: '库内产品价格自动补全', text: '鲜朗 低温烘焙 鲜鸡肉62%, 鸡肉粉18%, 糙米15%', expectName: '鲜朗 低温烘焙', expectFirst: '鲜鸡肉', expectPrice: '33', skipPriceInput: true },
  { name: '标题+营销段+真实配料表混合', text: '麦富迪 霸弗丛林食谱天然犬粮 鸡肉配方 全价成犬粮（2.0升级款）\n\n这是麦富迪旗舰BARF霸弗系列中最畅销的款式，京东5万+评价、99%好评。\n\n原料组成：\n鲜鸡肉55%、鲜带骨鸡腿肉10%、鲜鸡肝5%、鲜鸡心5%、甘薯粉4%、紫薯块4%、烘干鸡肉、鸡油、南瓜1.5%、马铃薯粉1%、沙棘1%、蔓越莓1%、蓝莓0.8%、裂壶藻油0.5%、亚麻籽0.5%、纤维素0.3%，以及益肠草本组方（白术200mg/kg、山药200mg/kg、黄芪100mg/kg、茯苓100mg/kg、马齿苋100mg/kg、乌梅100mg/kg）。另含6% BARF生骨肉冻干和110亿CFU/kg枯草芽孢杆菌益生菌。', expectName: '麦富迪 霸弗丛林食谱天然犬粮 鸡肉配方 全价成犬粮（2.0升级款）', expectFirst: '鲜鸡肉', expectNoUnmatched: true }
];

const sleep = ms => new Promise(r => setTimeout(r, ms));

(async () => {
  const fs = require('fs');
  if (!fs.existsSync(SHOT_DIR)) fs.mkdirSync(SHOT_DIR, { recursive: true });

  const browser = await puppeteer.launch({
    executablePath: EDGE,
    headless: 'new',
    args: ['--no-sandbox', '--disable-gpu']
  });
  const page = await browser.newPage();
  await page.setViewport({ width: 420, height: 900 });

  // 监听页面 console / 未捕获异常
  const pageErrors = [];
  page.on('pageerror', e => pageErrors.push('PAGEERROR: ' + e.message));
  page.on('console', m => { if (m.type() === 'error') pageErrors.push('CONSOLE: ' + m.text()); });

  console.log('打开页面:', URL);
  await page.goto(URL, { waitUntil: 'networkidle2', timeout: 30000 });
  await sleep(800);

  // 确认引擎已就绪（注意：所有浏览器侧取值都必须在 page.evaluate 内完成，Node 侧没有 window）
  const eng = await page.evaluate(() => ({
    ready: !!window.PetFoodAnalyzer,
    count: window.PetFoodAnalyzer ? window.PetFoodAnalyzer.ingredientCount : '-',
    lib: window.PetFoodAnalyzer ? (window.PetFoodAnalyzer.productLib || []).length : 0,
    search: !!(window.PetFoodAnalyzer && window.PetFoodAnalyzer.searchProducts)
  }));
  console.log('浏览器内 PetFoodAnalyzer:', eng.ready, '| 字典条目:', eng.count, '| 产品库:', eng.lib, '款 | 搜索能力:', eng.search);

  let pass = 0, fail = 0;
  for (const [i, sc] of SCENARIOS.entries()) {
    pageErrors.length = 0;
    console.log(`\n── 场景${i + 1}: ${sc.name} ──`);
    await page.evaluate(() => { document.getElementById('ing').value = ''; document.getElementById('name').value = ''; document.getElementById('price').value = ''; });
    await page.type('#ing', sc.text, { delay: 5 });
    if (!sc.skipPriceInput) await page.type('#price', '35');
    await page.click('#analyze-btn');
    await sleep(2500);

    const state = await page.evaluate(() => {
      const nameEl = document.getElementById('name');
      const priceEl = document.getElementById('price');
      const res = document.getElementById('result');
      const toast = document.getElementById('toast');
      const firstChip = res.querySelector('.chip');
      const warnCard = !!(res.querySelector('div[style*="fff3e0"]')) || (res.textContent || '').indexOf('看起来不是配料表') >= 0;
      const hasUnmatched = (res.textContent || '').indexOf('未识别成分') >= 0;
      return {
        nameValue: nameEl.value,
        priceValue: priceEl.value,
        resultVisible: res.style.display !== 'none',
        firstChip: firstChip ? firstChip.textContent : null,
        hasRedToast: toast.style.display === 'block',
        toastText: toast.textContent,
        hasAdvice: !!res.querySelector('.advice-box'),
        hasAlt: !!res.querySelector('.alt-box'),
        hasRanking: !!res.querySelector('.rank-box'),
        warnCard,
        scoreBadge: (res.querySelector('.score-badge') || {}).textContent || null
      };
    });

    const nameOk = state.nameValue === sc.expectName;
    const firstOk = sc.expectFirst === null || (state.firstChip || '').indexOf(sc.expectFirst) === 0;
    const warnOk = sc.expectWarning === undefined || state.warnCard === sc.expectWarning;
    const priceOk = sc.expectPrice === undefined || state.priceValue === sc.expectPrice;
    const noUnmatchedOk = sc.expectNoUnmatched === undefined || !state.hasUnmatched;
    const errFree = state.hasRedToast === false && pageErrors.length === 0;
    const ok = nameOk && firstOk && warnOk && priceOk && noUnmatchedOk && errFree && state.resultVisible;
    if (ok) pass++; else fail++;
    console.log(`  → 场景判定: ${ok ? 'PASS' : 'FAIL'}（name=${nameOk} first=${firstOk} warn=${warnOk} price=${priceOk} err=${errFree} visible=${state.resultVisible} pageErrors=${pageErrors.length}）`);
    console.log(`  产品名: "${state.nameValue}" ${nameOk ? '✅' : '❌(期望 ' + sc.expectName + ')'}`);
    console.log(`  第一位成分: "${state.firstChip}" ${firstOk ? '✅' : '❌'}`);
    if (sc.expectWarning !== undefined) console.log(`  非配料表提示: ${state.warnCard ? '显示 ✅' : '未显示 ❌'}`);
    if (sc.expectPrice !== undefined) console.log(`  价格自动回填: "${state.priceValue}" ${priceOk ? '✅' : '❌(期望 ' + sc.expectPrice + ')'}`);
    console.log(`  红屏/报错: ${errFree ? '无 ✅' : '❌ ' + state.toastText + ' / ' + pageErrors.join('; ')}`);
    console.log(`  结果区: ${state.resultVisible ? '显示 ✅' : '未显示 ❌'} | 解读建议: ${state.hasAdvice ? '✅' : '—'} | 替代推荐: ${state.hasAlt ? '✅' : '—'} | 排名锚点: ${state.hasRanking ? '✅' : '—'}`);
    await page.screenshot({ path: SHOT_DIR + `/场景${i + 1}.png`, fullPage: false });
  }

  await browser.close();
  console.log(`\n════════ 结果: ${pass} 通过 / ${fail} 失败 ════════`);
  process.exit(fail > 0 ? 1 : 0);
})().catch(e => { console.error('❌ 测试执行失败:', e.message); process.exit(1); });