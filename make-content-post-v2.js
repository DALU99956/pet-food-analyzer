// 内容型验证图文 v2：爆款大字钩子 + 完整真实报告截图(含总分,裁竞品)占主角 + 收口
// 报告源：.tmp-content-post/full-report.png（probe-report-layout.js 真跑 mobile.html 得到，已裁同价位替代）
const puppeteer = require('puppeteer-core');
const fs = require('fs');
const path = require('path');
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const TMP = 'D:/workbyyd/宠物项目/.tmp-content-post';
const OUT = 'D:/workbyyd/宠物项目/xhs-images-content-post';
fs.mkdirSync(OUT, { recursive: true });

const reportBuf = fs.readFileSync(path.join(TMP, 'full-report.png'));
const reportB64 = 'data:image/png;base64,' + reportBuf.toString('base64');
// PNG IHDR: width@16, height@20
const rw = reportBuf.readUInt32BE(16), rh = reportBuf.readUInt32BE(20);
console.log('report size', rw, rh);

// 截图在内容页里的显示宽度（画布1080，左右各留72）
const SHOW_W = 936;
const scale = SHOW_W / rw;
const showH = Math.round(rh * scale); // 缩放后总高
// 按卡片边界切分（CSS像素 top，来自 probe-report-layout.js；截图物理像素 = CSS × 2）
const BOUND = { scoreGuar: 0, adviceCarb: 472, transp: 1030 };
const px = (cssTop) => Math.round(cssTop * 2 * scale); // CSS top → 缩放后物理偏移
// 截图视窗高度（占画面约八成，标题一行小字）
const WIN_H = 1180;
const maxOffset = Math.max(0, showH - WIN_H);

const BASE = `margin:0;padding:0;box-sizing:border-box;font-family:"PingFang SC","Microsoft YaHei","Heiti SC",sans-serif;-webkit-font-smoothing:antialiased;`;
const FOOT = `<div style="position:absolute;bottom:34px;left:0;right:0;text-align:center;font-size:24px;color:#b9a68a;letter-spacing:1px">真实配料表分析 · 以包装实物为准</div>`;

function reportPage(title, offset) {
  const off = offset > maxOffset ? maxOffset : offset;
  return `<body style="${BASE}background:#FBF6EC">
    <div style="position:absolute;top:52px;left:72px;right:72px;font-size:38px;color:#8A5A2B;font-weight:700;letter-spacing:1px">${title}</div>
    <div style="position:absolute;top:130px;left:72px;right:72px;height:${WIN_H}px;overflow:hidden;background:#fff;border-radius:24px">
      <img src="${reportB64}" style="position:absolute;top:-${off}px;left:0;width:${SHOW_W}px;display:block" />
    </div>
    ${FOOT}
  </body>`;
}

const pages = [
  // 首图：身份代入 + 未完成信息。人设统一为「后来自己查明白了」，不再装困惑（否则与后面完整报告打架）
  {
    name: '01_首图_钩子.png', bg: '#E8843C',
    html: `<body style="${BASE}background:#E8843C">
      <div style="position:absolute;top:180px;left:88px;right:88px">
        <div style="font-size:32px;color:#FFF3E2;letter-spacing:2px;margin-bottom:56px">养狗两年，一直照着正面挑的</div>
        <div style="font-size:78px;font-weight:800;color:#FFFDF8;line-height:1.2;letter-spacing:1px">翻到背面<br>那行小字</div>
        <div style="width:110px;height:8px;background:#FFF3E2;margin:52px 0 48px"></div>
        <div style="font-size:50px;color:#FFF3E2;line-height:1.45;font-weight:700">我才算<br>看明白</div>
      </div>
      <div style="position:absolute;bottom:80px;left:88px;font-size:30px;color:#FFF3E2;letter-spacing:2px">你家那袋，也翻过背面吗？</div>
    </body>`
  },
  { name: '02_真实_分数国标.png', bg: '#FBF6EC', html: reportPage('分数和国标，都摆出来', px(BOUND.scoreGuar)) },
  { name: '03_真实_五维评分.png', bg: '#FBF6EC', html: reportPage('逐项拆开，一项项都有依据', px(BOUND.adviceCarb)) },
  { name: '04_真实_优质成分.png', bg: '#FBF6EC', html: reportPage('查明白的词，记了下来', px(BOUND.transp)) },
  // 收口：单一动作。从「我逐行给你看」(代做)改成「自己也能查」(递工具)，去掉此地无银的「不卖东西」
  {
    name: '05_收口_报名字.png', bg: '#E8843C',
    html: `<body style="${BASE}background:#E8843C">
      <div style="position:absolute;top:230px;left:88px;right:88px">
        <div style="font-size:34px;color:#FFF3E2;letter-spacing:2px;margin-bottom:56px">写到这，该看的都摆出来了</div>
        <div style="font-size:80px;font-weight:800;color:#FFFDF8;line-height:1.2;letter-spacing:1px">你家那袋<br>叫什么</div>
        <div style="width:110px;height:8px;background:#FFF3E2;margin:52px 0 48px"></div>
        <div style="font-size:44px;color:#FFF3E2;line-height:1.45;font-weight:700">评论区报个名字<br>我把自己查的法子发你</div>
      </div>
      <div style="position:absolute;bottom:80px;left:88px;font-size:30px;color:#FFF3E2;letter-spacing:2px">配料表粘进去，就能一行行看</div>
    </body>`
  }
];

(async () => {
  const browser = await puppeteer.launch({ executablePath: EDGE, headless: 'new', args: ['--no-sandbox', '--disable-gpu'] });
  const page = await browser.newPage();
  await page.setViewport({ width: 1080, height: 1440, deviceScaleFactor: 1 });
  for (const p of pages) {
    const head = `<!doctype html><html><head><meta charset="utf-8"><style>html,body{margin:0;padding:0;width:1080px;height:1440px;overflow:hidden;background:${p.bg}}</style></head>`;
    await page.setContent(head + p.html + '</html>', { waitUntil: 'load' });
    await new Promise(r => setTimeout(r, 250));
    await page.screenshot({ path: path.join(OUT, p.name), clip: { x: 0, y: 0, width: 1080, height: 1440 } });
    console.log('saved', p.name);
  }
  await browser.close();
  console.log('DONE showH=', showH, 'maxOffset=', maxOffset);
})().catch(e => { console.error('ERR', e); process.exit(1); });
