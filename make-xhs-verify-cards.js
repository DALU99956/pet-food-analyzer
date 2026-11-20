// 验证期图文图卡生成（2026-11-13）
// 文案源：验证文案_图文.md ｜ 铁律：零品牌/零分数/零结论断言/只留一个动作
// 设计：备忘录式克制排版，首图只做钩子不放动作
// 用法（必须 PowerShell 跑）: node make-xhs-verify-cards.js
const puppeteer = require('puppeteer-core');
const fs = require('fs');
const path = require('path');
const { pathToFileURL } = require('url');

const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const OUT = path.join(__dirname, 'xhs-images-verify');
const TMP = path.join(__dirname, '.tmp');
if (!fs.existsSync(OUT)) fs.mkdirSync(OUT, { recursive: true });
if (!fs.existsSync(TMP)) fs.mkdirSync(TMP, { recursive: true });

// 三套完整笔记 + 3 张备用钩子首图（A/B/C/D 四条钩子）
const SETS = [
  {
    id: 'A主推', total: 4,
    cards: [
      { type: 'hook', tag: '养狗这几年', title: '买狗粮花了三百多<br><span class="hl">昨天第一次翻到背面</span>', sub: '愣了一下。', foot: '01 / 04' },
      { type: 'note', num: '01', lead: '我一直以为钱花在肉上了。', lines: ['才知道这行是按含量从多到少排的……', '排第一的那个，跟我以为的不太一样。'], mask: true, foot: '02 / 04' },
      { type: 'note', num: '02', lead: '后面还有个词，', big: '我查了半天也没搞明白。', quote: '养了这么久，好像从来没真正看过这袋东西到底是什么', foot: '03 / 04' },
      { type: 'ask', q: '你们买粮<br>会翻背面吗？', sub: '看牌子 / 看销量 / 看狗友推荐？<br>还是我太较真了 😂', cta: '想弄明白自己家那袋的<br>评论区报个名字，我整理一份发你', small: '', foot: '04 / 04' }
    ]
  },
  {
    id: 'B决策', total: 4,
    cards: [
      { type: 'hook', tag: '昨晚挑粮', title: '挑狗粮挑了三个小时<br><span class="hl">最后还是按销量下单的</span>', sub: '你们是不是也这样？', foot: '01 / 04' },
      { type: 'note', num: '01', lead: '十几页，每款详情页都写得好，', big: '越看越不知道买哪个。', foot: '02 / 04' },
      { type: 'note', num: '02', lead: '买回来才发现，我能看懂的', big: '只有正面那几个大字。', lines: ['背面那行小字，一个词都不认识。'], mask: true, foot: '03 / 04' },
      { type: 'ask', q: '你们平时<br>怎么挑的？', sub: '会看背面吗？', cta: '有想弄明白自己家那袋的<br>报个名字，我整理一份发你', small: '', foot: '04 / 04' }
    ]
  },
  {
    id: 'C小字', total: 4,
    cards: [
      { type: 'hook', tag: '养狗两年', title: '第一次认真看包装背面<br><span class="hl">有几个词我一个都不认识</span>', sub: '', foot: '01 / 04' },
      { type: 'note', num: '01', lead: '才知道这行', big: '是按含量从多到少排的。', foot: '02 / 04' },
      { type: 'note', num: '02', lead: '然后卡在一个词上：', big: '「鸡肉粉」和「鲜鸡肉」<br>到底差在哪？', quote: '翻了半天也没看明白', foot: '03 / 04' },
      { type: 'ask', q: '有懂的吗？', sub: '还是大家都没细究过这个？', cta: '想弄明白自家那袋的<br>报个名字，我整理一份发你', small: '', foot: '04 / 04' }
    ]
  },
  {
    id: '备用钩子', total: 3,
    cards: [
      { type: 'hook', tag: '挑狗粮挑了三小时', title: '最后还是按销量下单的<br><span class="hl">你们是不是也这样？</span>', sub: '（B 钩子备用首图）', foot: '钩子 B' },
      { type: 'hook', tag: '养狗两年', title: '第一次认真看包装背面<br><span class="hl">有几个词我一个都不认识</span>', sub: '（C 钩子备用首图）', foot: '钩子 C' },
      { type: 'hook', tag: '每次换粮', title: '心里没底<br><span class="hl">又说不上来在担心什么</span>', sub: '直到我翻到背面。　（D 钩子备用首图）', foot: '钩子 D' }
    ]
  }
];

const NAMES = {
  'A主推': ['首图_钩子', '过程1_以为钱花在肉上', '过程2_那个词', '收口_报名字'],
  'B决策': ['首图_钩子', '过程1_越看越不知道', '过程2_只有正面大字', '收口_报名字'],
  'C小字': ['首图_钩子', '过程1_含量排序', '过程2_卡在一个词', '收口_报名字'],
  '备用钩子': ['钩子B_决策瘫痪', '钩子C_看不懂小字', '钩子D_隐约不放心']
};

function renderCard(c) {
  if (c.type === 'hook') {
    return `<div class="card hook">
      <div class="tag">${c.tag}</div>
      <h1>${c.title}</h1>
      ${c.sub ? `<div class="sub">${c.sub}</div>` : ''}
      <div class="rule"></div>
      <div class="foot">${c.foot}</div>
    </div>`;
  }
  if (c.type === 'note') {
    return `<div class="card note">
      <div class="num">${c.num}</div>
      ${c.lead ? `<div class="lead">${c.lead}</div>` : ''}
      ${c.big ? `<div class="big">${c.big}</div>` : ''}
      ${(c.lines || []).map(l => `<div class="line">${l}</div>`).join('')}
      ${c.mask ? `<div class="maskbox"><span>配料表 · 局部</span><div class="bars"><i></i><i></i><i></i><i></i></div><div class="blur"></div></div>` : ''}
      ${c.quote ? `<div class="quote">${c.quote}</div>` : ''}
      <div class="foot">${c.foot}</div>
    </div>`;
  }
  return `<div class="card ask">
    <div class="rule"></div>
    <h2>${c.q}</h2>
    <div class="sub">${c.sub}</div>
    <div class="cta">${c.cta}</div>
    ${c.small ? `<div class="small">${c.small}</div>` : ''}
    <div class="foot">${c.foot}</div>
  </div>`;
}

// 克制排版：无阴影、无渐变、无装饰圆，像备忘录截图
const CSS = `
*{box-sizing:border-box;margin:0;padding:0}
body{font-family:"Microsoft YaHei","Microsoft YaHei UI",sans-serif;background:#555}
.card{width:1080px;height:1440px;background:#FFFBF4;padding:110px 92px;position:relative;display:flex;flex-direction:column;overflow:hidden;margin:0 0 48px}
.tag{align-self:flex-start;font-size:34px;color:#8A7665;font-weight:700;border:2px solid #E8DCCB;border-radius:999px;padding:14px 36px}
h1{font-size:88px;font-weight:900;color:#33261C;line-height:1.5;margin-top:92px;letter-spacing:1px}
.hl{background:linear-gradient(180deg,transparent 62%,#FFE0BE 62%)}
.sub{font-size:46px;color:#7A6857;font-weight:600;margin-top:64px;line-height:1.7}
.rule{height:3px;background:#EADFCF;margin-top:auto;width:120px}
.foot{font-size:30px;color:#BBA894;font-weight:600;margin-top:40px}
.note .foot{margin-top:auto}
.num{font-size:38px;color:#C2703F;font-weight:900;letter-spacing:4px}
.lead{font-size:50px;line-height:1.7;color:#6B5949;font-weight:600;margin-top:88px}
.big{font-size:76px;line-height:1.5;color:#33261C;font-weight:900;margin-top:24px}
.line{font-size:44px;line-height:1.8;color:#5B4C3E;font-weight:600;margin-top:56px;border-left:6px solid #EADFCF;padding-left:32px}
.quote{background:#F6EDE1;border-radius:28px;padding:48px 44px;font-size:42px;line-height:1.7;color:#6B5949;font-weight:700;margin-top:72px}
.maskbox{margin-top:72px;border:3px dashed #E2D3BF;border-radius:28px;padding:36px 40px;position:relative;background:#FFFDF9}
.maskbox>span{font-size:30px;color:#B09A83;font-weight:700}
.bars{margin-top:28px;display:flex;flex-direction:column;gap:18px}
.bars i{display:block;height:22px;border-radius:11px;background:#EDE2D3}
.bars i:nth-child(1){width:86%}.bars i:nth-child(2){width:64%}.bars i:nth-child(3){width:78%}.bars i:nth-child(4){width:52%}
.blur{position:absolute;right:36px;top:96px;width:200px;height:56px;background:#33261C;opacity:.10;border-radius:12px}
h2{font-size:96px;font-weight:900;color:#33261C;line-height:1.42;margin-top:88px}
.ask .sub{margin-top:40px}
.cta{background:#F0764A;color:#fff;border-radius:36px;padding:52px 46px;font-size:48px;font-weight:900;line-height:1.7;text-align:center;margin-top:auto}
.small{font-size:32px;color:#B09A83;margin-top:30px;text-align:center}
`;

(async () => {
  const html = `<!DOCTYPE html><html><head><meta charset="utf-8"><style>${CSS}</style></head><body>` +
    SETS.map(s => s.cards.map(renderCard).join('\n')).join('\n') + '</body></html>';
  const htmlPath = path.join(TMP, 'xhs-verify-cards.html');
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
      const name = `${set.id}${i + 1}_${NAMES[set.id][i]}.png`;
      await els[n].screenshot({ path: path.join(OUT, name) });
      console.log('✅', name);
      n++;
    }
  }
  console.log('\n全部完成 →', OUT);
  console.log('页面错误:', errs.length ? errs.join(' | ') : '无');
  await browser.close();
  process.exit(0);
})().catch(e => { console.error('失败:', e.message); process.exit(1); });
