// 京东真实在售价抓取：登录 → 先试抓 3 款校准 → 成功则跑完全部
const puppeteer = require('puppeteer-core');
const fs = require('fs');
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const PROFILE = 'D:/workbyyd/宠物项目/.jd-profile';
const LOG = 'D:/workbyyd/宠物项目/jd-scrape.log';
const OUT = 'D:/workbyyd/宠物项目/jd-prices.json';
const sleep = ms => new Promise(r => setTimeout(r, ms));
const log = m => { const s = `[${new Date().toLocaleTimeString('zh-CN')}] ${m}`; fs.appendFileSync(LOG, s + '\n', 'utf8'); };

// 搜索关键词：产品名去掉括号内容、去掉"全价/专用"等泛词，保留品牌+型号
function makeQuery(name) {
  let q = name.replace(/[（(][^）)]*[）)]/g, ' ').replace(/全价|专用|配方|系列/g, ' ').replace(/\s+/g, ' ').trim();
  return q.slice(0, 30);
}

(async () => {
  fs.writeFileSync(LOG, '', 'utf8');
  const todo = JSON.parse(fs.readFileSync('D:/workbyyd/宠物项目/data/ec-todo.json', 'utf8'));
  log('待抓 ' + todo.length + ' 款，启动浏览器…');

  const browser = await puppeteer.launch({
    executablePath: EDGE, headless: false, userDataDir: PROFILE, defaultViewport: null,
    args: ['--no-sandbox', '--disable-gpu', '--no-proxy-server', '--disable-blink-features=AutomationControlled', '--window-size=1400,1000']
  });
  const page = (await browser.pages())[0] || await browser.newPage();

  await page.goto('https://passport.jd.com/new/login.aspx', { waitUntil: 'domcontentloaded', timeout: 60000 });
  await sleep(2500);
  // 切到扫码登录
  await page.evaluate(() => {
    const tabs = Array.from(document.querySelectorAll('a,div,span'));
    const t = tabs.find(e => /扫码登录/.test(e.innerText || '') && (e.innerText || '').length < 12);
    if (t) t.click();
  });
  log('已打开京东登录页，请用京东 APP 扫码（等待最多 6 分钟）');

  let logged = false;
  for (let i = 0; i < 120; i++) {
    await sleep(3000);
    try {
      const cookies = await page.cookies('https://www.jd.com', 'https://search.jd.com');
      if (cookies.some(c => c.name === 'pt_key' && c.value)) { logged = true; break; }
    } catch (e) {}
    if (i % 10 === 9) log('等待登录…已等 ' + ((i + 1) * 3) + ' 秒');
  }
  if (!logged) {
    log('❌ 未检测到登录，退出');
    fs.writeFileSync(OUT, JSON.stringify({ ok: false, reason: 'login-timeout' }, null, 1), 'utf8');
    await browser.close(); return;
  }
  log('✅ 登录成功，开始抓价');

  const results = [];
  async function grab(name) {
    const q = makeQuery(name);
    const url = 'https://search.jd.com/Search?keyword=' + encodeURIComponent(q) + '&enc=utf-8';
    await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 45000 });
    await sleep(3000);
    await page.evaluate(() => window.scrollBy(0, 600));
    await sleep(2000);
    return await page.evaluate(() => {
      const items = Array.from(document.querySelectorAll('#J_goodsList .gl-item, .gl-item')).slice(0, 8);
      const rows = items.map(e => {
        const t = (e.querySelector('.p-name em, .p-name') || {}).innerText || '';
        const p = (e.querySelector('.p-price i, .p-price') || {}).innerText || '';
        const shop = (e.querySelector('.p-shop a, .p-shop') || {}).innerText || '';
        const link = (e.querySelector('.p-name a') || {}).href || '';
        return { title: t.replace(/\s+/g, ' ').trim(), price: p.replace(/[^\d.]/g, ''), shop: shop.trim(), link: link.split('?')[0] };
      }).filter(r => r.title);
      return { needLogin: /请登录|欢迎登录/.test(document.title), count: items.length, rows };
    });
  }

  // 校准：先抓 3 款
  for (const t of todo.slice(0, 3)) {
    const r = await grab(t.name);
    log(`[校准] ${t.name} → 商品数 ${r.count}，首条价 ${r.rows[0] ? r.rows[0].price || '(空)' : '(无)'} ${r.rows[0] ? r.rows[0].title.slice(0, 30) : ''}`);
    results.push({ name: t.name, species: t.species, query: makeQuery(t.name), search: r });
    await sleep(1500);
  }
  fs.writeFileSync(OUT, JSON.stringify({ ok: true, stage: 'calibration', results }, null, 1), 'utf8');

  const anyPrice = results.some(r => r.search.rows.some(x => x.price && x.price.length >= 2));
  if (!anyPrice) {
    log('❌ 校准失败：3 款都拿不到明文价格，停止（京东可能同样脱敏）');
    await browser.close(); return;
  }
  log('✅ 校准通过，继续抓剩余 ' + (todo.length - 3) + ' 款');

  for (let i = 3; i < todo.length; i++) {
    const t = todo[i];
    try {
      const r = await grab(t.name);
      results.push({ name: t.name, species: t.species, query: makeQuery(t.name), search: r });
      log(`(${i + 1}/${todo.length}) ${t.name.slice(0, 20)} → ${r.rows[0] ? (r.rows[0].price || '空价') + ' | ' + r.rows[0].title.slice(0, 24) : '无结果'}`);
    } catch (e) {
      results.push({ name: t.name, error: e.message });
      log(`(${i + 1}/${todo.length}) ${t.name.slice(0, 20)} → 失败 ${e.message.slice(0, 40)}`);
    }
    fs.writeFileSync(OUT, JSON.stringify({ ok: true, stage: 'running', done: results.length, total: todo.length, results }, null, 1), 'utf8');
    await sleep(2000 + Math.random() * 1500);
  }

  log('🎉 全部完成，写入 ' + OUT);
  await browser.close();
})().catch(e => { log('致命错误: ' + e.message); try { fs.writeFileSync(OUT, JSON.stringify({ ok: false, error: e.message }), 'utf8'); } catch (_) {} });
