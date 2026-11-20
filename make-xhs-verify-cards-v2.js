// 验证期图文图卡 v2.2（2026-11-13）— 纯代码渲染，零 AI 图零水印
// 文案源：验证文案_图文.md ｜ 铁律：零品牌/零分数/零结论断言/首图只放钩子/只留一个动作/不给完整答案
// v2.2 新增：① 正文关键词标黄(.mk-y)/标红(.mk-r) ② 下半部示意图内必须有文字
//            ③ 15 张下半部 15 种独立构图，禁止任何两张复用（含收口卡、备用钩子）
// 用法（必须 PowerShell 跑）: node make-xhs-verify-cards-v2.js
const puppeteer = require('puppeteer-core');
const fs = require('fs');
const path = require('path');
const { pathToFileURL } = require('url');

const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const OUT = path.join(__dirname, 'xhs-images-verify-v2');
const TMP = path.join(__dirname, '.tmp');
if (!fs.existsSync(OUT)) fs.mkdirSync(OUT, { recursive: true });
if (!fs.existsSync(TMP)) fs.mkdirSync(TMP, { recursive: true });

// 文案字词与 v1 完全一致，只加高亮标记，不改字
const SETS = [
  {
    id: 'A主推', total: 4,
    cards: [
      { type: 'hook', v: 'bag', tag: '养狗这几年', title: '买狗粮花了三百多<br><span class="mk-y">昨天第一次翻到背面</span>', sub: '<span class="mk-r">愣了一下。</span>', foot: '01 / 04' },
      { type: 'note', v: 'rank', num: '01', lead: '我一直<span class="mk-y">以为钱花在肉上了</span>。', lines: ['才知道这行是<span class="mk-y">按含量从多到少</span>排的……', '排第一的那个，跟我以为的<span class="mk-r">不太一样</span>。'], foot: '02 / 04' },
      { type: 'note', v: 'word', num: '02', lead: '后面<span class="mk-y">还有个词</span>，', big: '我<span class="mk-r">查了半天也没搞明白</span>。', quote: '养了这么久，好像从来没真正看过这袋东西到底是什么', foot: '03 / 04' },
      { type: 'ask', v: 'comment', q: '你们买粮<br>会<span class="mk-y">翻背面</span>吗？', sub: '看牌子 / 看销量 / 看狗友推荐？<br>还是我太较真了 😂', cta: '想弄明白自己家那袋的<br><span class="mk-y">评论区报个名字</span>，我整理一份发你', foot: '04 / 04' }
    ]
  },
  {
    id: 'B决策', total: 4,
    cards: [
      { type: 'hook', v: 'shop', tag: '昨晚挑粮', title: '挑狗粮挑了三个小时<br><span class="mk-y">最后还是按销量下单的</span>', sub: '你们是不是<span class="mk-r">也这样</span>？', foot: '01 / 04' },
      { type: 'note', v: 'tabs', num: '01', lead: '十几页，<span class="mk-y">每款详情页都写得好</span>，', big: '<span class="mk-r">越看越不知道</span>买哪个。', foot: '02 / 04' },
      { type: 'note', v: 'frontback', num: '02', lead: '买回来才发现，我能看懂的', big: '<span class="mk-y">只有正面</span>那几个大字。', lines: ['背面那行小字，<span class="mk-r">一个词都不认识</span>。'], foot: '03 / 04' },
      { type: 'ask', v: 'options', q: '你们平时<br><span class="mk-y">怎么挑</span>的？', sub: '会看背面吗？', cta: '有想弄明白自己家那袋的<br><span class="mk-y">报个名字</span>，我整理一份发你', foot: '04 / 04' }
    ]
  },
  {
    id: 'C小字', total: 4,
    cards: [
      { type: 'hook', v: 'zoom', tag: '养狗两年', title: '第一次认真看包装背面<br><span class="mk-y">有几个词我一个都不认识</span>', sub: '', foot: '01 / 04' },
      { type: 'note', v: 'steps', num: '01', lead: '才知道这行', big: '是按含量<span class="mk-y">从多到少</span>排的。', foot: '02 / 04' },
      { type: 'note', v: 'compare', num: '02', lead: '然后<span class="mk-r">卡在一个词</span>上：', big: '「鸡肉粉」和「鲜鸡肉」<br><span class="mk-y">到底差在哪？</span>', quote: '翻了半天也没看明白', foot: '03 / 04' },
      { type: 'ask', v: 'memo', q: '<span class="mk-y">有懂的吗？</span>', sub: '还是大家都没细究过这个？', cta: '想弄明白自家那袋的<br><span class="mk-y">报个名字</span>，我整理一份发你', foot: '04 / 04' }
    ]
  },
  {
    id: '备用钩子', total: 3,
    cards: [
      { type: 'hook', v: 'timeline', tag: '挑狗粮挑了三小时', title: '最后还是按销量下单的<br><span class="mk-y">你们是不是也这样？</span>', sub: '', foot: '01 / 04' },
      { type: 'hook', v: 'unknown', tag: '养狗两年', title: '第一次认真看包装背面<br><span class="mk-y">有几个词我一个都不认识</span>', sub: '', foot: '01 / 04' },
      { type: 'hook', v: 'checklist', tag: '每次换粮', title: '<span class="mk-y">心里没底</span><br>又说不上来在担心什么', sub: '直到我<span class="mk-r">翻到背面</span>。', foot: '01 / 04' }
    ]
  }
];

const NAMES = {
  'A主推': ['首图_钩子', '过程1_以为钱花在肉上', '过程2_那个词', '收口_报名字'],
  'B决策': ['首图_钩子', '过程1_越看越不知道', '过程2_只有正面大字', '收口_报名字'],
  'C小字': ['首图_钩子', '过程1_含量排序', '过程2_卡在一个词', '收口_报名字'],
  '备用钩子': ['钩子B_决策瘫痪', '钩子C_看不懂小字', '钩子D_隐约不放心']
};

const swoosh = `<svg class="swoosh" viewBox="0 0 460 26" preserveAspectRatio="none"><path d="M4 18 C 110 6, 210 22, 456 11" stroke="#E88B52" stroke-width="9" stroke-linecap="round" fill="none" opacity=".82"/></svg>`;
const lines = (n, cls = '') => `<div class="ln ${cls}">${'<i></i>'.repeat(n)}</div>`;
const lab = s => `<div class="vlab">${s}</div>`;
const footline = s => `<div class="vfoot-line">${s}</div>`;
const sub = s => `<div class="vsub">${s}</div>`;
const body = s => `<div class="vbody">${s}</div>`;

// ===== 15 张下半部：15 种独立构图，每张图内都有自己的文字 =====
const VIZ = {
  // A1 包装背面局部
  bag: `<div class="viz v-bag">${lab('包装背面 · 局部')}${body(`
    <div class="bag-sheet"><div class="bag-h">配料表</div>${lines(9, 'dense')}
      <div class="bag-note">这行……？</div></div><div class="vtag">背面</div>`)}
    ${footline('看不懂，但好像挺重要')}</div>`,

  // A2 排序条（横向条 + 每行文字）
  rank: `<div class="viz v-paper">${lab('配料表 · 前几位')}${sub('我以前压根没注意过这行')}${body(`
    <div class="ranklist">
      <div class="rrow"><b>1</b><span style="width:86%"></span><em>最多</em></div>
      <div class="rrow"><b>2</b><span style="width:66%"></span><em>↓</em></div>
      <div class="rrow"><b>3</b><span style="width:48%"></span><em>↓</em></div>
      <div class="rrow"><b>4</b><span style="width:32%"></span><em>最少</em></div>
    </div>`)}${footline('按含量从多到少排 →')}</div>`,

  // A3 圈住某一个词 + 手写批注
  word: `<div class="viz v-paper">${lab('卡住的那一个')}${body(`
    <div class="wlines">${lines(8, 'dense wordlines')}<div class="wring"></div>
      <div class="wbub">这词是啥？</div></div>`)}
    ${footline('查了半小时 · 没搞明白')}</div>`,

  // A4 评论输入框（收口 1，与其他两张收口完全不同）
  comment: `<div class="viz v-plain">${lab('怎么参与')}${body(`
    <div class="cmt"><div class="cmt-in">在这里报个名字<i class="caret"></i></div>
      <div class="cmt-btn">发送</div></div>
    <div class="cmt-cap">评论区 · 一个名字就行</div>`)}
    ${footline('我整理一份发你 ↓')}</div>`,

  // B1 电商列表页
  shop: `<div class="viz v-paper">${lab('刷了十几页，每页都长这样')}${body(`
    <div class="qtab"><span>综合</span><b>销量 ↓</b><span>价格</span></div>
    <div class="pcards">${['看销量', '看评价', '看牌子'].map((t, i) => `
      <div class="pcard2"><div class="pno">${i + 1}</div><div class="pthumb2"></div>
        <div class="ptag">${t}</div></div>`).join('')}</div>`)}
    ${footline('挑了三小时')}</div>`,

  // B2 叠起来的详情页
  tabs: `<div class="viz v-paper">${lab('每个详情页都写得挺好')}${sub('十几页，一个个点开看过')}${body(`
    <div class="stack2">${['详情页 ①', '详情页 ②', '详情页 ③'].map((t, i) => `
      <div class="tab2 t${i + 1}"><b>${t}</b>${lines(3, 'tiny')}<span>都挺好</span></div>`).join('')}</div>`)}
    ${footline('越看越不知道买哪个 ?')}</div>`,

  // B3 正面大字 vs 背面小字
  frontback: `<div class="viz v-paper">${lab('正面 / 背面')}${body(`
    <div class="fb2">
      <div class="f2"><div class="f2big">大字</div><div class="f2cap">看得懂的</div></div>
      <div class="f2"><div class="f2lines">${lines(9, 'tiny dense')}</div><div class="f2cap">一个词都不认识</div></div>
    </div>`)}${footline('同一袋粮')}</div>`,

  // B4 三个选项（收口 2）
  options: `<div class="viz v-plain">${lab('你们平时看哪个？')}${body(`
    <div class="opts"><span>看牌子</span><span>看销量</span><span>看推荐</span></div>
    <div class="optq">还是……根本没细看？</div>`)}
    ${footline('会看背面的举个手 ↓')}</div>`,

  // C1 放大镜看小字
  zoom: `<div class="viz v-paper">${lab('凑到灯底下才看清')}${body(`
    <div class="lens2"><div class="lens2-in">${lines(7, 'tiny dense')}</div></div>
    <div class="lens2-handle"></div><div class="lens2-word">? ? ?</div>`)}
    ${footline('还是有几个词不认识')}</div>`,

  // C2 阶梯柱（与 A2 横条刻意不同）
  steps: `<div class="viz v-paper">${lab('从多到少')}${sub('原来顺序是有讲究的')}${body(`
    <div class="steps2">${['第 1 位', '第 2 位', '第 3 位', '第 4 位'].map((t, i) => `
      <div class="st2"><i style="height:${[210, 165, 122, 80][i]}px"></i><b>${t}</b></div>`).join('')}</div>`)}
    ${footline('越往前，含量越多 →')}</div>`,

  // C3 两个词中间问号
  compare: `<div class="viz v-paper">${lab('到底差在哪')}${body(`
    <div class="cmp2"><span class="cw1">鸡肉粉</span><b>?</b><span class="cw2">鲜鸡肉</span></div>
    <div class="cmp2-note">查了半天，还是没底</div>`)}
    ${footline('有懂的吗')}</div>`,

  // C4 手写便签（收口 3）
  memo: `<div class="viz v-plain">${lab('写给自己也写给你')}${body(`
    <div class="memo"><div class="memo-tape"></div>
      <div class="memo-h">想问一句</div>
      <div class="memo-l">想弄明白自家那袋的</div>
      <div class="memo-a">报个名字 →</div></div>`)}
    ${footline('我整理一份发你')}</div>`,

  // 备用 1：挑粮三小时时间线
  timeline: `<div class="viz v-paper">${lab('昨晚挑粮的时间线')}${body(`
    <div class="tl">${[['19:00', '开始挑'], ['21:00', '还在挑'], ['22:00', '按销量下单']].map(([a, b]) => `
      <div class="tlrow"><b>${a}</b><i></i><span>${b}</span></div>`).join('')}</div>`)}
    ${footline('三个小时，白挑了 ?')}</div>`,

  // 备用 2：三个不认识的词
  unknown: `<div class="viz v-paper">${lab('有几个词')}${body(`
    <div class="unk"><div>? ? ?</div><div>? ? ?</div><div>? ? ?</div></div>
    <div class="unk-cap">一个都不认识</div>`)}
    ${footline('养狗两年，第一次发现')}</div>`,

  // 备用 3：换粮前的勾选清单
  checklist: `<div class="viz v-paper">${lab('每次换粮前')}${body(`
    <div class="checks">
      <div><b>☐</b> 心里没底</div><div><b>☐</b> 说不上来担心啥</div>
      <div class="on"><b>☑</b> 直到翻到背面</div></div>
    <div class="checks-q">? ? ?</div>`)}
    ${footline('你们也这样吗')}</div>`
};

function renderCard(c) {
  const deco = `<div class="topbar"></div><div class="holes"><i></i><i></i><i></i></div>`;
  if (c.type === 'hook') {
    return `<div class="card hook">${deco}
      <div class="ghost">01</div>
      <div class="tag">${c.tag}</div>
      <h1>${c.title}</h1>${swoosh}
      ${c.sub ? `<div class="sub">${c.sub}</div>` : ''}
      ${VIZ[c.v]}
      <div class="foot"><span>${c.foot}</span><span class="sim-global">示意 · 非实物</span></div>
    </div>`;
  }
  if (c.type === 'note') {
    return `<div class="card note">${deco}
      <div class="ghost">${c.num}</div>
      <div class="num">${c.num}</div>
      ${c.lead ? `<div class="lead">${c.lead}</div>` : ''}
      ${c.big ? `<div class="big">${c.big}</div>` : ''}
      ${(c.lines || []).map(l => `<div class="line">${l}</div>`).join('')}
      ${c.quote ? `<div class="quote"><div class="tape tape-q"></div>${c.quote}</div>` : ''}
      ${VIZ[c.v]}
      <div class="foot"><span>${c.foot}</span><span class="sim-global">示意 · 非实物</span></div>
    </div>`;
  }
  return `<div class="card ask">${deco}
    <div class="tape tape-top"></div><div class="ghost">?</div>
    <div class="rule rule-top"></div>
    <h2>${c.q}</h2>${swoosh}
    <div class="sub">${c.sub}</div>
    ${VIZ[c.v]}
    <div class="cta">${c.cta}</div>
    <div class="foot"><span>${c.foot}</span><span class="sim-global">示意 · 非实物</span></div>
  </div>`;
}

const CSS = `
*{box-sizing:border-box;margin:0;padding:0}
body{font-family:"Microsoft YaHei","Microsoft YaHei UI",sans-serif;background:#3A332C}
.card{width:1080px;height:1440px;padding:100px 92px 84px;position:relative;display:flex;flex-direction:column;overflow:hidden;margin:0 0 48px;
  background:radial-gradient(1200px 900px at 14% 6%,#FFFDF8 0%,#FBF5EA 52%,#F3E7D5 100%);border:1px solid #E8DAC6}
.card::before{content:"";position:absolute;inset:0;pointer-events:none;z-index:0;opacity:.30;mix-blend-mode:multiply;
  background-image:url("data:image/svg+xml;utf8,<svg xmlns='http://www.w3.org/2000/svg' width='200' height='200'><filter id='n'><feTurbulence type='fractalNoise' baseFrequency='.9' numOctaves='3' stitchTiles='stitch'/><feColorMatrix type='saturate' values='0'/></filter><rect width='200' height='200' filter='url(%23n)' opacity='.17'/></svg>")}
.card>*{position:relative;z-index:1}
.topbar{position:absolute!important;top:0;left:0;right:0;height:10px;z-index:2!important;background:linear-gradient(90deg,#E88B52 0 34%,#E9C98E 34% 68%,#A8B39A 68% 100%);opacity:.72}
.holes{position:absolute!important;left:26px;top:230px;z-index:2!important;display:flex;flex-direction:column;gap:190px}
.holes i{display:block;width:16px;height:16px;border-radius:50%;background:#E4D4BE;box-shadow:inset 0 2px 3px rgba(90,65,40,.22)}
.ghost{position:absolute!important;right:44px;top:120px;font-size:300px;line-height:1;font-weight:900;color:#E9D9C2;opacity:.32;z-index:0!important;letter-spacing:-18px;pointer-events:none}
.tag{align-self:flex-start;font-size:34px;color:#8A6E55;font-weight:700;border:2px solid #DFCBB2;border-radius:999px;padding:14px 36px;background:rgba(255,253,247,.72)}
h1{font-size:76px;font-weight:900;color:#33261C;line-height:1.5;margin-top:74px;letter-spacing:1px}
.swoosh{width:420px;height:26px;display:block;margin-top:16px;flex-shrink:0}
.sub{font-size:44px;color:#7A6552;font-weight:600;margin-top:36px;line-height:1.7}
.rule{height:3px;background:#DFCDB5;margin-top:30px;width:130px;flex-shrink:0}
.rule-top{margin-top:8px;margin-bottom:0}
.foot{font-size:30px;color:#AC9679;font-weight:700;margin-top:22px;letter-spacing:2px;display:flex;justify-content:space-between;align-items:center;flex-shrink:0}
.sim-global{font-size:22px;color:#9C8467;opacity:.78;font-weight:600;letter-spacing:0}
.num{font-size:38px;color:#C2703F;font-weight:900;letter-spacing:4px}
.lead{font-size:50px;line-height:1.66;color:#6B5949;font-weight:600;margin-top:60px}
.big{font-size:76px;line-height:1.5;color:#33261C;font-weight:900;margin-top:20px}
.line{font-size:43px;line-height:1.75;color:#5B4C3E;font-weight:600;margin-top:38px;border-left:7px solid #E0B98C;padding-left:32px}
.quote{margin-top:52px;background:#F5E9D7;border:2px solid #E6D3B8;border-radius:10px;padding:44px 46px;font-size:40px;line-height:1.66;color:#6B5949;font-weight:700;box-shadow:0 14px 30px rgba(92,64,36,.10);transform:rotate(-.7deg);position:relative;flex-shrink:0}
.tape{position:absolute;top:-24px;left:50%;margin-left:-96px;width:192px;height:50px;z-index:4;background:rgba(236,207,163,.72);border-left:2px dashed rgba(255,255,255,.65);border-right:2px dashed rgba(255,255,255,.65);transform:rotate(-4deg);box-shadow:0 3px 8px rgba(90,60,30,.10)}
.tape-q{top:-20px;margin-left:-80px;width:160px;height:42px}
.tape-top{top:44px;left:auto;right:80px;margin-left:0;transform:rotate(7deg);width:180px;height:46px}
h2{font-size:94px;font-weight:900;color:#33261C;line-height:1.42;margin-top:66px}
.ask .sub{margin-top:28px}
.cta{position:relative;background:#EE7B4C;color:#fff;border-radius:34px;padding:44px 40px;font-size:46px;font-weight:900;line-height:1.62;text-align:center;margin-top:22px;box-shadow:0 18px 34px rgba(196,90,45,.24);flex-shrink:0}

/* ===== 正文高亮 ===== */
.mk-y{background:#FFE08A;color:#3A2A18;padding:0 12px;border-radius:10px;box-decoration-break:clone;-webkit-box-decoration-break:clone}
.mk-r{color:#CE4327;border-bottom:7px solid #E86A4C;font-weight:900;box-decoration-break:clone;-webkit-box-decoration-break:clone}
.cta .mk-y{background:#FFF0C4;color:#B4471C}

/* ===== 下半部视觉：flex 撑满，中间不留大白 ===== */
.viz{margin-top:34px;flex:1;min-height:410px;width:100%;border:12px solid #FFFDF8;border-radius:10px;padding:32px 44px;position:relative;overflow:hidden;box-shadow:0 18px 38px rgba(92,64,36,.15);display:flex;flex-direction:column;justify-content:space-between;flex-shrink:0}
.hook .viz{min-height:440px}
.ask .viz{min-height:230px}
.v-paper{background:#FCF6EA;transform:rotate(-.5deg)}
.v-bag{background:linear-gradient(128deg,#E3CDAE 0%,#D8BE9A 42%,#E7D3B5 100%);transform:rotate(.7deg)}
.v-bag::after{content:"";position:absolute;inset:0;background:repeating-linear-gradient(118deg,rgba(255,255,255,.055) 0 3px,transparent 3px 22px);pointer-events:none}
.v-plain{background:transparent;border:none;box-shadow:none;padding:16px 4px;min-height:210px}
.vlab{font-size:29px;color:#8A6E52;font-weight:800;letter-spacing:2px;flex-shrink:0}
.vsub{font-size:28px;color:#A08A6E;font-weight:700;margin-top:12px;flex-shrink:0}
.vfoot-line{font-size:30px;color:#B0764B;font-weight:800;text-align:right;letter-spacing:1px;flex-shrink:0}
.vbody{flex:1;display:flex;align-items:center;justify-content:center;position:relative;padding:16px 0;min-height:0}
.vtag{position:absolute;right:8px;top:14px;font-size:26px;color:#7A6147;border:2px solid rgba(122,97,71,.45);border-radius:8px;padding:8px 18px;font-weight:800}
.ln{display:flex;flex-direction:column;gap:20px}
.ln i{display:block;height:15px;border-radius:8px;background:rgba(86,66,45,.28)}
.ln i:nth-child(1){width:88%}.ln i:nth-child(2){width:70%}.ln i:nth-child(3){width:93%}.ln i:nth-child(4){width:62%}
.ln i:nth-child(5){width:84%}.ln i:nth-child(6){width:75%}.ln i:nth-child(7){width:90%}.ln i:nth-child(8){width:58%}.ln i:nth-child(9){width:80%}
.ln.dense{gap:15px}.ln.dense i{height:13px}
.ln.tiny{gap:9px}.ln.tiny i{height:8px;border-radius:5px}

/* A1 包装背面 */
.bag-sheet{width:82%;background:rgba(255,250,238,.58);border:2px solid rgba(122,97,71,.28);border-radius:10px;padding:26px 34px;position:relative;transform:rotate(-1.2deg)}
.bag-h{font-size:30px;color:#7A6147;font-weight:900;letter-spacing:4px;margin-bottom:20px;border-bottom:2px solid rgba(122,97,71,.3);padding-bottom:10px}
.bag-note{position:absolute;right:-46px;bottom:-20px;font-size:30px;color:#C2531F;font-weight:900;background:#FFF0C4;border-radius:12px;padding:10px 20px;transform:rotate(-7deg);box-shadow:0 6px 14px rgba(92,64,36,.14)}
/* A2 排序条 */
.ranklist{width:100%;display:flex;flex-direction:column;gap:22px}
.rrow{display:flex;align-items:center;gap:20px}
.rrow b{font-size:36px;color:#C2703F;font-weight:900;width:40px;flex-shrink:0}
.rrow span{height:32px;border-radius:16px;background:#E7D7BE;flex-shrink:0}
.rrow:first-child span{background:linear-gradient(90deg,#EE8B52,#F2B079)}
.rrow em{font-size:27px;color:#8A6E52;font-weight:800;font-style:normal;white-space:nowrap;flex-shrink:0;margin-left:auto}
/* A3 圈词 */
.wlines{width:80%;position:relative}
.wordlines{gap:20px}
.wordlines i{height:16px}
.wordlines i:nth-child(4){background:rgba(238,139,82,.55);width:52%}
.wring{position:absolute;left:34px;top:76px;width:330px;height:72px;border:7px solid #EE8B52;border-radius:50%;transform:rotate(-5deg);opacity:.9}
.wbub{position:absolute;right:-108px;top:132px;font-size:30px;color:#C2531F;font-weight:900;background:#FFF0C4;border-radius:16px;padding:14px 22px;transform:rotate(5deg);white-space:nowrap;box-shadow:0 8px 18px rgba(92,64,36,.14)}
/* A4 评论输入框 */
.cmt{width:100%;display:flex;gap:18px;align-items:center}
.cmt-in{flex:1;height:98px;background:#FFFDF8;border:3px solid #E3D2B8;border-radius:22px;display:flex;align-items:center;padding:0 30px;font-size:34px;color:#9C8467;font-weight:700}
.caret{width:4px;height:38px;background:#EE8B52;margin-left:8px}
.cmt-btn{width:150px;height:98px;border-radius:22px;background:#EE8B52;color:#fff;font-size:36px;font-weight:900;display:flex;align-items:center;justify-content:center}
.cmt-cap{position:absolute;left:6px;bottom:2px;font-size:28px;color:#8A6E52;font-weight:800}
/* B1 电商列表 */
.qtab{position:absolute;left:0;top:20px;display:flex;gap:44px;font-size:30px;color:#9C8467;font-weight:700}
.qtab b{color:#C2531F;font-weight:900;border-bottom:5px solid #EE8B52;padding-bottom:6px}
.pcards{display:flex;gap:22px;width:100%;margin-top:56px}
.pcard2{flex:1;height:230px;background:#F6EDDC;border:2px solid #E5D5BC;border-radius:16px;padding:18px;position:relative}
.pno{position:absolute;left:-10px;top:-14px;width:42px;height:42px;border-radius:50%;background:#EE8B52;color:#fff;font-size:26px;font-weight:900;display:flex;align-items:center;justify-content:center}
.pthumb2{height:112px;background:#DFC9A9;border-radius:10px}
.ptag{margin-top:20px;font-size:28px;color:#8A6E52;font-weight:800}
/* B2 叠页 */
.stack2{position:relative;width:84%;height:300px}
.tab2{position:absolute;width:76%;height:152px;background:#FBF4E7;border:2px solid #E3D2B8;border-radius:16px;padding:14px 22px;box-shadow:0 10px 22px rgba(92,64,36,.12)}
.tab2 b{font-size:26px;color:#8A6E52;font-weight:900;display:block;margin-bottom:8px}
.tab2 span{position:absolute;right:20px;bottom:12px;font-size:24px;color:#C2703F;font-weight:900}
.tab2 .ln{margin-top:0;gap:7px}
.t1{left:0;top:0;transform:rotate(-6deg)}.t2{left:10%;top:70px;transform:rotate(4deg)}.t3{left:20%;top:140px;transform:rotate(-2deg)}
/* B3 正背对比 */
.fb2{display:flex;gap:26px;width:100%;height:260px}
.f2{flex:1;border:2px solid #E3D2B8;border-radius:16px;background:#FBF4E7;position:relative;display:flex;align-items:center;justify-content:center;padding:20px}
.f2big{font-size:76px;color:#C9A578;font-weight:900;letter-spacing:6px}
.f2lines{width:88%}
.f2cap{position:absolute;left:0;right:0;bottom:14px;text-align:center;font-size:27px;color:#8A6E52;font-weight:800}
/* B4 三选项 */
.opts{display:flex;gap:24px;width:100%;justify-content:center}
.opts span{font-size:38px;color:#5B4C3E;font-weight:900;background:#F6EDDC;border:3px solid #E3D2B8;border-radius:999px;padding:24px 34px;transform:rotate(-2deg)}
.opts span:nth-child(2){transform:rotate(2deg);background:#FFF0C4;border-color:#EEC79A}
.opts span:nth-child(3){transform:rotate(-1deg)}
.optq{position:absolute;left:0;right:0;bottom:0;text-align:center;font-size:32px;color:#C2531F;font-weight:900}
/* C1 放大镜 */
.lens2{position:absolute;left:34%;top:10px;width:250px;height:250px;border-radius:50%;border:14px solid #D9B98C;background:#FFFDF7;box-shadow:0 12px 26px rgba(92,64,36,.18);overflow:hidden;padding:40px 34px}
.lens2-in .ln{gap:12px}.lens2-in .ln i{height:9px;background:rgba(86,66,45,.38)}
.lens2-handle{position:absolute;left:calc(34% + 214px);top:236px;width:118px;height:26px;border-radius:13px;background:#C9A578;transform:rotate(42deg)}
.lens2-word{position:absolute;right:16px;top:60px;font-size:60px;color:#EE8B52;font-weight:900;letter-spacing:8px}
/* C2 阶梯 */
.steps2{display:flex;align-items:flex-end;gap:22px;height:250px}
.st2{display:flex;flex-direction:column;align-items:center;justify-content:flex-end;gap:12px}
.st2 i{display:block;width:112px;border-radius:14px 14px 0 0;background:#E7D7BE}
.st2:first-child i{background:linear-gradient(180deg,#EE8B52,#F2B079)}
.st2 b{font-size:26px;color:#8A6E52;font-weight:900;white-space:nowrap}
/* C3 两词对比 */
.cmp2{display:flex;align-items:center;justify-content:center;gap:30px;width:100%}
.cmp2 span{font-size:50px;font-weight:900;color:#33261C;background:#F6EDDC;border:3px solid #E3D2B8;border-radius:20px;padding:32px 28px;white-space:nowrap}
.cw1{transform:rotate(-3deg)}.cw2{transform:rotate(3deg)}
.cmp2 b{font-size:84px;color:#EE8B52;font-weight:900}
.cmp2-note{position:absolute;left:0;right:0;bottom:2px;text-align:center;font-size:29px;color:#8A6E52;font-weight:800}
/* C4 便签 */
.memo{width:76%;background:#FFF6DF;border:2px solid #EAD7AE;border-radius:8px;padding:38px 44px;transform:rotate(-1.6deg);box-shadow:0 14px 30px rgba(92,64,36,.14);position:relative}
.memo-tape{position:absolute;top:-24px;left:50%;margin-left:-90px;width:180px;height:46px;background:rgba(236,207,163,.75);transform:rotate(-4deg);border-left:2px dashed rgba(255,255,255,.7);border-right:2px dashed rgba(255,255,255,.7)}
.memo-h{font-size:52px;color:#33261C;font-weight:900;margin-top:10px}
.memo-l{font-size:33px;color:#7A6552;font-weight:700;margin-top:18px;border-top:2px dashed #E2CDA8;padding-top:18px}
.memo-a{font-size:38px;color:#C2531F;font-weight:900;margin-top:16px;text-align:right}
/* 备用1 时间线 */
.tl{width:86%;display:flex;flex-direction:column;gap:26px}
.tlrow{display:flex;align-items:center;gap:24px;font-size:34px;color:#6B5949;font-weight:800}
.tlrow b{width:130px;color:#C2703F;font-weight:900;font-size:36px;flex-shrink:0}
.tlrow i{width:16px;height:16px;border-radius:50%;background:#EE8B52;flex-shrink:0;box-shadow:0 0 0 7px rgba(238,139,82,.16)}
.tlrow span{background:#F6EDDC;border-radius:12px;padding:12px 24px}
/* 备用2 不认识的词 */
.unk{display:flex;flex-direction:column;gap:18px;width:78%}
.unk div{font-size:44px;color:#C9A578;font-weight:900;letter-spacing:16px;background:#F6EDDC;border:2px dashed #E3D2B8;border-radius:14px;padding:14px 28px}
.unk div:nth-child(2){transform:rotate(1.2deg);margin-left:34px}
.unk-cap{position:absolute;right:10px;bottom:6px;font-size:30px;color:#C2531F;font-weight:900;background:#FFF0C4;padding:10px 20px;border-radius:12px;transform:rotate(-5deg)}
/* 备用3 勾选清单 */
.checks{display:flex;flex-direction:column;gap:22px;width:88%}
.checks div{font-size:35px;color:#6B5949;font-weight:800;background:#FBF4E7;border:2px solid #E3D2B8;border-radius:14px;padding:16px 26px;display:flex;align-items:center;gap:20px}
.checks div b{font-size:40px;color:#C9A578}
.checks div.on{background:#FFF0C4;border-color:#EEC79A;color:#C2531F}
.checks div.on b{color:#EE8B52}
.checks-q{position:absolute;right:12px;bottom:0;font-size:46px;color:#EEC79A;font-weight:900;letter-spacing:8px}
`;

(async () => {
  const html = `<!DOCTYPE html><html><head><meta charset="utf-8"><style>${CSS}</style></head><body>` +
    SETS.map(s => s.cards.map(renderCard).join('\n')).join('\n') + '</body></html>';
  const htmlPath = path.join(TMP, 'xhs-verify-cards-v2.html');
  fs.writeFileSync(htmlPath, html, 'utf8');

  const browser = await puppeteer.launch({
    executablePath: EDGE, headless: 'new',
    args: ['--no-sandbox', '--disable-gpu', '--force-color-profile=srgb', '--font-render-hinting=none']
  });
  const page = await browser.newPage();
  await page.setViewport({ width: 1200, height: 1500, deviceScaleFactor: 1 });
  const errs = [];
  page.on('pageerror', e => errs.push(e.message));
  await page.goto(pathToFileURL(htmlPath).href, { waitUntil: 'networkidle0', timeout: 30000 });
  await page.evaluate(() => document.fonts.ready);
  await new Promise(r => setTimeout(r, 500));

  const els = await page.$$('.card');
  console.log('卡片总数:', els.length);
  const check = await page.evaluate(() => [...document.querySelectorAll('.card')].map((el, i) => {
    const v = el.querySelector('.viz');
    return {
      i: i + 1,
      over: el.scrollHeight > el.clientHeight + 2,
      vizOver: v ? v.scrollHeight > v.clientHeight + 2 : false,
      vizText: v ? v.innerText.replace(/\s+/g, ' ').trim() : '',
      vizHtml: v ? v.innerHTML.replace(/\s+/g, '') : '',
      marks: el.querySelectorAll('.mk-y,.mk-r').length
    };
  }));
  console.log('卡片溢出:', JSON.stringify(check.filter(x => x.over).map(x => x.i)));
  console.log('视觉区溢出:', JSON.stringify(check.filter(x => x.vizOver).map(x => x.i)));
  console.log('图内无文字的卡片:', JSON.stringify(check.filter(x => x.vizText.length < 8).map(x => x.i)));
  console.log('正文无高亮的卡片:', JSON.stringify(check.filter(x => x.marks === 0).map(x => x.i)));
  console.log('不同下半部文字数:', new Set(check.map(x => x.vizText)).size, '/', els.length);
  console.log('不同下半部构图数:', new Set(check.map(x => x.vizHtml)).size, '/', els.length);
  check.forEach(x => console.log('  #' + x.i, '高亮' + x.marks + '处', '|', x.vizText.slice(0, 46)));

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
