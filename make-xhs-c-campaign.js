// C 轨需求验证 · 小红书图卡生成（2026-11-12）
// 数据来源：产品库实时评分（engine.createEngine 全量重算，2026-11-12）
//   麦富迪 BARF 鲜鸡肉 93A / 45元斤 | 比乐 鸭肉燕麦 91A / 22元斤
//   麦富迪 营养森林 68B / 12元斤   | 皇家 GR26 56C / 17元斤
//   疯狂小狗 冻干拼粮 53C / 12元斤 | 皇家 PR27 47D / 23.8元斤
// 用法（必须 PowerShell 跑）: node make-xhs-c-campaign.js
const puppeteer = require('puppeteer-core');
const fs = require('fs');
const path = require('path');
const { pathToFileURL } = require('url');

const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const OUT = path.join(__dirname, 'xhs-images');
const TMP = path.join(__dirname, '.tmp');
if (!fs.existsSync(OUT)) fs.mkdirSync(OUT, { recursive: true });
if (!fs.existsSync(TMP)) fs.mkdirSync(TMP, { recursive: true });

const SETS = [
  {
    id: '测6款', total: 9,
    cards: [
      { type: 'cover', badge: '🐶 实测 · 数据说话', title: '群里最常买的 6 款狗粮<br><span class="hl">只有 2 款上 90 分</span>', sub: '按包装配料表逐款评分（满分 110）<br>全程同一套规则，不偏不倚', chips: ['93 分', '91 分', '68 分', '56 分', '53 分', '47 分'], foot: '📌 先看排名，再看钱包' },
      { type: 'content', num: '第 1 名 · 45 元/斤', title: '麦富迪 BARF 鲜鸡肉<br><span class="hl">93 分 · A 级</span>', boxes: [{ k: 'ok', t: '✅ 第一位「鲜鸡肉」，还含器官肉<br>（天然 VA + 牛磺酸来源）' }, { k: 'ok', t: '✅ 无玉米小麦大豆，无诱食剂<br>配料表覆盖率 100%' }], note: '分最高的也最贵——贵有贵的道理' },
      { type: 'content', num: '第 2 名 · 22 元/斤', title: '比乐 鸭肉燕麦<br><span class="hl">91 分 · A 级</span>', boxes: [{ k: 'ok', t: '✅ 第一位「鲜鸭肉」<br>前 5 位没有植物蛋白填充' }, { k: 'warn', t: '⚠️ 全场唯一扣分：前 5 位含 2 种谷物' }], quote: '全场性价比之王<br>预算 20 档可以直接冲' },
      { type: 'content', num: '第 3 名 · 12 元/斤', title: '麦富迪 营养森林<br><span class="hl">68 分 · B 级</span>', boxes: [{ k: 'ok', t: '✅ 第一位「鸡肉粉」，来源明确' }, { k: 'warn', t: '⚠️ 前 3 位就有谷物（玉米/小麦/大豆）<br>碳水这项 25 分只拿了 4 分' }] },
      { type: 'content', num: '第 4 名 · 17 元/斤', title: '皇家 GR26 大型成犬<br><span class="hl">56 分 · C 级</span>', boxes: [{ k: 'ok', t: '✅ 鸡肉粉来源明确，含 Omega-3' }, { k: 'danger', t: '❌ 含动物水解物（风味/诱食成分）<br>❌ 「动物脂肪」没写是哪种动物<br>—— 来源不明的成分，品质波动大' }] },
      { type: 'content', num: '第 5 名 · 12 元/斤', title: '疯狂小狗 冻干拼粮<br><span class="hl">53 分 · C 级</span>', boxes: [{ k: 'warn', t: '⚠️ 前 3 位含谷物' }, { k: 'warn', t: '⚠️ 只标「鸡肉」，没标鲜/冻/干/熟<br>按规定是要标加工方式的' }] },
      { type: 'content', num: '第 6 名 · 23.8 元/斤', title: '皇家 PR27 小型成犬<br><span class="hl">47 分 · D 级</span>', boxes: [{ k: 'danger', t: '❌ 前 5 位有植物蛋白填充<br>（玉米蛋白粉 / 大豆蛋白）' }, { k: 'danger', t: '❌ 动物水解物 + 不标来源的模糊成分<br>比 GR26 还贵 6.8 元/斤，分反而低 9 分' }], quote: '多花的钱<br>没花在原料上' },
      { type: 'content', num: '', title: '总排名一览', rows: ['🥇 麦富迪 BARF 鲜鸡肉 · 93A · 45元/斤', '🥈 比乐 鸭肉燕麦 · 91A · 22元/斤', '🥉 麦富迪 营养森林 · 68B · 12元/斤', '4️⃣ 皇家 GR26 大型成犬 · 56C · 17元/斤', '5️⃣ 疯狂小狗 冻干拼粮 · 53C · 12元/斤', '6️⃣ 皇家 PR27 小型成犬 · 47D · 23.8元/斤'], note: '分数由配料表规则引擎计算，口径完全一致' },
      { type: 'end', title: '看懂 3 句话', list: ['贵 ≠ 高分<br>钱要花在原料上，不是花在名字上', '第一位 + 前 5 位<br>决定了大半分数', '「动物水解物」「动物脂肪」<br>这种模糊词越多越要留心'], cta: '你家喂的哪款？<br>评论区发名字，帮你测 👀', small: '评分基于公开配料表规则，仅供参考' }
    ]
  },
  {
    id: '皇家对比', total: 5,
    cards: [
      { type: 'cover', badge: '🤔 大牌溢价现场', title: '同是皇家<br><span class="hl">贵 6 块的这款<br>反而低 9 分</span>', sub: 'GR26 vs PR27 · 按包装配料表实测', chips: ['GR26：56 分 C', 'PR27：47 分 D'], foot: '📌 看懂这页，溢价就割不到你' },
      { type: 'content', num: '便宜的那款 · 17 元/斤', title: '皇家 GR26 大型成犬<br><span class="hl">56 分 · C 级</span>', boxes: [{ k: 'ok', t: '✅ 鸡肉粉来源明确 / 含 Omega-3' }, { k: 'danger', t: '❌ 含动物水解物（风味/诱食成分）<br>❌ 「动物脂肪」不标来源<br>❌ 前 3 位含谷物' }] },
      { type: 'content', num: '更贵的那款 · 23.8 元/斤', title: '皇家 PR27 小型成犬<br><span class="hl">47 分 · D 级</span>', boxes: [{ k: 'danger', t: '❌ 前 5 位出现植物蛋白填充<br>玉米蛋白粉 / 大豆蛋白——<br>用便宜原料把蛋白数字撑起来' }, { k: 'danger', t: '❌ 动物水解物 + 模糊成分一样不少' }], quote: '贵出来的 6 块 8<br>没有花在原料上' },
      { type: 'content', num: '3 个检查点', title: '买大牌之前<br>先看这 3 个位置', list: ['第一位：是「鲜鸡肉」还是「鸡肉粉」？<br>鲜肉 > 肉粉', '前 5 位：有没有「玉米蛋白粉」「大豆蛋白」<br>—— 这是植物蛋白填充', '有没有「动物水解物」「口味增强剂」<br>—— 诱食靠科技'], quote: '大牌 ≠ 高分<br>溢价要对应到原料才算数' },
      { type: 'end', title: '一句话总结', list: ['分数低不是品牌原罪<br>是配方里这些成分拖的后腿'], cta: '想知道你家那款多少分？<br>评论区发名字 👀', small: '评分基于公开配料表规则，仅供参考' }
    ]
  }
];

const NAMES = {
  '测6款': ['封面', '第1名麦富迪BARF', '第2名比乐', '第3名麦富迪森林', '第4名皇家GR26', '第5名疯狂小狗', '第6名皇家PR27', '总排名', '结尾'],
  '皇家对比': ['封面', 'GR26', 'PR27', '3个检查点', '结尾']
};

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
h1{font-size:104px;font-weight:900;color:#33251C;line-height:1.34;margin-top:84px;letter-spacing:2px}
.hl{background:linear-gradient(180deg,transparent 60%,#FFC59F 60%)}
.sub{font-size:46px;color:#7A6A5C;font-weight:600;margin-top:56px;line-height:1.6}
.chips{display:flex;flex-wrap:wrap;gap:22px;margin-top:auto}
.chip{background:#fff;border:3px solid #FFDFC9;border-radius:999px;padding:18px 38px;font-size:38px;color:#B4562E;font-weight:800}
.foot{font-size:46px;font-weight:900;color:#C24E1D;margin-top:44px}
.num{align-self:flex-start;background:#FFE1CD;color:#C24E1D;border-radius:999px;padding:16px 46px;font-size:42px;font-weight:900}
h2{font-size:80px;font-weight:900;color:#33251C;margin-top:44px;line-height:1.32}
.num+h2{margin-top:44px}
.lead{font-size:48px;line-height:1.8;color:#6B5949;font-weight:600;margin-top:40px}
.box{border-radius:36px;padding:42px 46px;font-size:42px;line-height:1.66;font-weight:800;margin-top:34px}
.ok{background:#EAF6EC;color:#2F7A44;border:4px solid #CDE8D3}
.warn{background:#FFF3D9;color:#A96A00;border:4px solid #F4DFAF}
.danger{background:#FDEBE8;color:#B4402F;border:4px solid #F5CFC7}
.li{font-size:45px;line-height:1.62;color:#4A3B2F;font-weight:700;margin-top:40px;padding-left:54px;position:relative}
.li::before{content:'•';position:absolute;left:6px;top:-2px;color:#F0764A;font-weight:900;font-size:64px}
.quote{background:#33251C;color:#FFE9D9;border-radius:36px;padding:50px 46px;font-size:48px;font-weight:900;line-height:1.6;text-align:center;margin-top:48px}
.row{background:#fff;border:4px solid #EEDFCE;border-radius:32px;padding:30px 40px;font-size:40px;line-height:1.5;color:#4A3B2F;font-weight:700;margin-top:26px;white-space:nowrap}
.note{font-size:38px;color:#9A8674;font-weight:600;margin-top:40px;line-height:1.6}
.endlist{margin-top:20px}
.cta{background:#F0764A;color:#fff;border-radius:40px;padding:54px 46px;font-size:50px;font-weight:900;line-height:1.65;text-align:center;margin-top:auto}
.small{font-size:34px;color:#B9A695;font-weight:600;margin-top:34px;text-align:center}
`;

(async () => {
  const html = `<!DOCTYPE html><html><head><meta charset="utf-8"><style>${CSS}</style></head><body>` +
    SETS.map(s => s.cards.map((c, i) => renderCard(c, i, s.total)).join('\n')).join('\n') + '</body></html>';
  const htmlPath = path.join(TMP, 'xhs-c-cards.html');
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
