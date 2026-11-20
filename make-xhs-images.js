// 生成小红书图文卡片：HTML → PNG（输出到 xhs-images/）
// 用法（必须用 PowerShell 跑，bash 沙箱起不了 Edge）: node make-xhs-images.js
// 改文字：直接改下面 SETS 里的内容，重跑即可
const puppeteer = require('puppeteer-core');
const fs = require('fs');
const path = require('path');
const { pathToFileURL } = require('url');

const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const OUT = path.join(__dirname, 'xhs-images');
const TMP = path.join(__dirname, '.tmp');
if (!fs.existsSync(OUT)) fs.mkdirSync(OUT, { recursive: true });
if (!fs.existsSync(TMP)) fs.mkdirSync(TMP, { recursive: true });

// ── 卡片内容（改文字就在这里改）──
const SETS = [
  {
    id: '清单', total: 7,
    cards: [
      { type: 'cover', badge: '🐶 养狗经验分享', title: '狗粮配料表<br><span class="hl">自查清单</span>', sub: '只看这 5 行 · 买粮前对着看', chips: ['① 第一位', '② 动物原料', '③ 模糊词', '④ 防腐剂', '⑤ 保证值'], foot: '📌 建议收藏' },
      { type: 'content', num: '第 1 行', title: '第一位是什么', lead: '配料表按含量从多到少排<br>第一位 = 这袋粮用得最多的原料', boxes: [{ k: 'ok', t: '✅ 写「鲜鸡肉」「鸡肉粉」→ 底子稳' }, { k: 'warn', t: '🤔 写「玉米」「小麦」→ 主体其实是谷物' }] },
      { type: 'content', num: '第 2 行', title: '前 5 位里有几个动物原料', lead: '肉类、肉粉、动物油脂都算<br>理想：3 个以上', boxes: [{ k: 'warn', t: '⚠️ 看到「豌豆蛋白」「玉米蛋白粉」要留心<br>用便宜原料把蛋白数字拉高<br>毛孩子吸收率却不高' }] },
      { type: 'content', num: '第 3 行', title: '有没有「说不清」的词', list: ['「鸡肉味」≠ 有鸡肉', '「动物脂肪」「肉骨粉」没写是哪种动物', '「口味增强剂」靠风味物质提适口性'], quote: '写得越具体<br>厂家越不怕你看' },
      { type: 'content', num: '第 4 行', title: '防腐剂和色素', boxes: [{ k: 'danger', t: '尽量避开：BHA、BHT<br>（IARC 2B 类，安全性有争议）' }, { k: 'ok', t: '相对安心：混合生育酚（维E）、迷迭香提取物' }], note: '焦糖色素：只是让颜色好看，对营养没帮助' },
      { type: 'content', num: '第 5 行', title: '保证值别只看蛋白数字', rows: ['粗蛋白：成犬 ≥18% ｜ 幼犬 ≥22% ｜ 成猫 ≥25%', '粗灰分 ≤10%：越低，骨粉填充越少', '🐱 养猫必看：牛磺酸必须有标注'], note: '数字高 ≠ 好，还要看蛋白是从哪来的' },
      { type: 'end', title: '记住 3 句话', list: ['配料表按含量排序<br>第一位最重要', '写得越具体的原料<br>越值得信任', '没有哪款粮适合所有狗'], cta: '想看家里那袋粮什么水平？<br>评论区发名字 👀', small: '内容仅供参考，不构成医疗建议' }
    ]
  },
  {
    id: '预算', total: 6,
    cards: [
      { type: 'cover', badge: '💰 预算有限也能挑好粮', title: '10 块一斤的狗粮<br>能买吗？', sub: '能。但要会挑 —— 先看这 3 个位置', chips: ['① 第一位', '② 模糊词', '③ 两个数字'], foot: '📌 建议收藏' },
      { type: 'content', num: '位置 ①', title: '盯死第一位', lead: '平价粮第一位很多是玉米小麦<br>不是不能吃 —— 是你得知道钱花在哪', boxes: [{ k: 'ok', t: '✅ 同价位优先选第一位写「鲜鸡肉」的' }] },
      { type: 'content', num: '位置 ②', title: '避开三类模糊词', list: ['「肉类及其制品」→ 没写是哪种动物', '「鸡肉味」→ 只有味道，没有肉', '「口味增强剂」→ 适口性靠添加剂'], quote: '这种词越多<br>越要谨慎' },
      { type: 'content', num: '位置 ③', title: '看两个数字', rows: ['粗灰分 ≤10%：越低，骨粉填充越少', '🐱 牛磺酸必须有标注（猫自己合成不了）'], note: '这两个都在包装背面「产品成分分析保证值」那一栏' },
      { type: 'content', num: '', title: '说句实在话', lead: '预算有限真的不用焦虑<br>平价档里认真做原料的牌子是有的', quote: '怕的不是买便宜<br>是花了钱还不知道买到了什么' },
      { type: 'end', title: '你家粮什么水平？', cta: '评论区发牌子和名字<br>帮你看看配料表 👀', small: '内容仅供参考，不构成医疗建议' }
    ]
  }
];

const NAMES = {
  '清单': ['封面', '第1行', '第2行', '第3行', '第4行', '第5行', '结尾'],
  '预算': ['封面', '位置1', '位置2', '位置3', '实在话', '结尾']
};

// ── 渲染 ──
const boxHTML = b => `<div class="box ${b.k}">${b.t}</div>`;
const liHTML = t => `<div class="li">${t}</div>`;

function renderCard(c, i, total) {
  const page = `${i + 1} / ${total}`;
  if (c.type === 'cover') {
    return `<div class="card" data-page="${page}">
      <div class="deco c1"></div><div class="deco c2"></div>
      <div class="badge">${c.badge}</div>
      <h1>${c.title}</h1>
      <div class="sub">${c.sub}</div>
      <div class="chips">${c.chips.map(x => `<span class="chip">${x}</span>`).join('')}</div>
      <div class="foot">${c.foot}</div>
    </div>`;
  }
  if (c.type === 'content') {
    return `<div class="card" data-page="${page}">
      <div class="deco c1"></div>
      ${c.num ? `<div class="num">${c.num}</div>` : ''}
      <h2>${c.title}</h2>
      ${c.lead ? `<div class="lead">${c.lead}</div>` : ''}
      ${(c.boxes || []).map(boxHTML).join('')}
      ${(c.list || []).map(liHTML).join('')}
      ${(c.rows || []).map(r => `<div class="row">${r}</div>`).join('')}
      ${c.quote ? `<div class="quote">${c.quote}</div>` : ''}
      ${c.note ? `<div class="note">${c.note}</div>` : ''}
    </div>`;
  }
  return `<div class="card" data-page="${page}">
    <div class="deco c1"></div><div class="deco c2"></div>
    <h2>${c.title}</h2>
    <div class="endlist">${(c.list || []).map(liHTML).join('')}</div>
    <div class="cta">${c.cta}</div>
    <div class="small">${c.small}</div>
  </div>`;
}

const CSS = `
*{box-sizing:border-box;margin:0;padding:0}
body{font-family:"Microsoft YaHei","Microsoft YaHei UI",sans-serif;background:#444}
.card{width:1080px;height:1440px;background:#FFF6EA;padding:100px 88px;margin:0 0 48px;position:relative;display:flex;flex-direction:column;overflow:hidden}
.card::after{content:attr(data-page);position:absolute;right:88px;bottom:60px;font-size:32px;color:#C8B8A6;font-weight:700}
.deco{position:absolute;border-radius:50%;background:#FFE6CF;opacity:.55;z-index:0}
.c1{width:520px;height:520px;right:-180px;top:-160px}
.c2{width:260px;height:260px;left:-100px;bottom:-80px}
.card>*{position:relative;z-index:1}
.badge{align-self:flex-start;background:#33251C;color:#FFE9D9;border-radius:999px;padding:18px 42px;font-size:38px;font-weight:800}
h1{font-size:116px;font-weight:900;color:#33251C;line-height:1.32;margin-top:84px;letter-spacing:2px}
.hl{background:linear-gradient(180deg,transparent 60%,#FFC59F 60%)}
.sub{font-size:48px;color:#7A6A5C;font-weight:600;margin-top:56px;line-height:1.6}
.chips{display:flex;flex-wrap:wrap;gap:22px;margin-top:auto}
.chip{background:#fff;border:3px solid #FFDFC9;border-radius:999px;padding:18px 38px;font-size:38px;color:#B4562E;font-weight:800}
.foot{font-size:46px;font-weight:900;color:#C24E1D;margin-top:44px}
.num{align-self:flex-start;background:#FFE1CD;color:#C24E1D;border-radius:999px;padding:16px 46px;font-size:42px;font-weight:900}
h2{font-size:88px;font-weight:900;color:#33251C;margin-top:48px;line-height:1.3}
.num+h2{margin-top:48px}
.lead{font-size:48px;line-height:1.8;color:#6B5949;font-weight:600;margin-top:40px}
.box{border-radius:36px;padding:44px 48px;font-size:44px;line-height:1.7;font-weight:800;margin-top:36px}
.ok{background:#EAF6EC;color:#2F7A44;border:4px solid #CDE8D3}
.warn{background:#FFF3D9;color:#A96A00;border:4px solid #F4DFAF}
.danger{background:#FDEBE8;color:#B4402F;border:4px solid #F5CFC7}
.li{font-size:46px;line-height:1.65;color:#4A3B2F;font-weight:700;margin-top:42px;padding-left:54px;position:relative}
.li::before{content:'•';position:absolute;left:6px;top:-2px;color:#F0764A;font-weight:900;font-size:64px}
.quote{background:#33251C;color:#FFE9D9;border-radius:36px;padding:52px 48px;font-size:50px;font-weight:900;line-height:1.6;text-align:center;margin-top:52px}
.row{background:#fff;border:4px solid #EEDFCE;border-radius:32px;padding:42px 44px;font-size:44px;line-height:1.65;color:#4A3B2F;font-weight:700;margin-top:34px}
.note{font-size:38px;color:#9A8674;font-weight:600;margin-top:42px;line-height:1.6}
.endlist{margin-top:20px}
.cta{background:#F0764A;color:#fff;border-radius:40px;padding:56px 48px;font-size:52px;font-weight:900;line-height:1.65;text-align:center;margin-top:auto}
.small{font-size:34px;color:#B9A695;font-weight:600;margin-top:34px;text-align:center}
`;

(async () => {
  const html = `<!DOCTYPE html><html><head><meta charset="utf-8"><style>${CSS}</style></head><body>` +
    SETS.map(s => s.cards.map((c, i) => renderCard(c, i, s.total)).join('\n')).join('\n') + '</body></html>';
  const htmlPath = path.join(TMP, 'xhs-cards.html');
  fs.writeFileSync(htmlPath, html, 'utf8');

  const browser = await puppeteer.launch({
    executablePath: EDGE,
    headless: 'new',
    args: ['--no-sandbox', '--disable-gpu', '--force-color-profile=srgb', '--font-render-hinting=none']
  });
  const page = await browser.newPage();
  await page.setViewport({ width: 1200, height: 1500, deviceScaleFactor: 1 });
  const errs = [];
  page.on('pageerror', e => errs.push(e.message));
  await page.goto(pathToFileURL(htmlPath).href, { waitUntil: 'networkidle0', timeout: 30000 });
  await page.evaluate(() => document.fonts.ready);
  await new Promise(r => setTimeout(r, 400));

  const els = await page.$$('.card');
  console.log('卡片总数:', els.length);

  let n = 0;
  for (const set of SETS) {
    for (let i = 0; i < set.cards.length; i++) {
      const el = els[n];
      const name = `${set.id}${i + 1}_${NAMES[set.id][i]}.png`;
      await el.screenshot({ path: path.join(OUT, name) });
      console.log('✅', name);
      n++;
    }
  }

  console.log('');
  console.log('全部完成 →', OUT);
  console.log('页面错误:', errs.length ? errs.join(' | ') : '无');
  await browser.close();
  process.exit(0);
})().catch(e => { console.error('失败:', e.message); process.exit(1); });
