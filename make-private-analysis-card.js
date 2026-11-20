// 私信专用·配料表分析切片图（2026-11-18）
// 场景：枯木逢春真发了配料表截图，S4 到手后先亮"我真逐行看了"的证据，再补完整报告
// 铁律：只放具体发现+两条提醒；零分数/零品牌/零排名/零工具名；三张构图各不相同、图内有文字、有高亮
// 配色：手账暖纸质感，真实感>设计感
// 用法（必须 PowerShell 跑）：node make-private-analysis-card.js
const puppeteer = require('puppeteer-core');
const fs = require('fs');
const path = require('path');

const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const OUT = path.join(__dirname, 'xhs-images-private-analysis');
if (!fs.existsSync(OUT)) fs.mkdirSync(OUT, { recursive: true });

// 三张卡：构图各不相同
const CARDS = [
  {
    name: '01_拆解',
    html: `
    <div class="wrap c1">
      <div class="tape"></div>
      <div class="tag">我把它逐行捋了一遍</div>
      <h1>这袋<span class="yl">鲜鸡肉粮</span><br>前 5 位长这样</h1>
      <div class="rows">
        <div class="row top"><span class="no">01</span><span class="nm">鲜鸡肉</span><span class="pc yl">80%</span></div>
        <div class="row"><span class="no">02</span><span class="nm">鲜鸡肝</span><span class="pc">6%</span></div>
        <div class="row"><span class="no">03</span><span class="nm">木薯淀粉</span><span class="pc"></span></div>
        <div class="row"><span class="no">04</span><span class="nm">甘薯颗粒</span><span class="pc"></span></div>
        <div class="row"><span class="no">05</span><span class="nm">灵芝粉</span><span class="pc">2.3%</span></div>
      </div>
      <div class="note">配料表按含量从多到少排，<br>第一位是啥，基本就定了基调。</div>
      <div class="src">根据你发的配料表整理</div>
    </div>`
  },
  {
    name: '02_亮点',
    html: `
    <div class="wrap c2">
      <div class="tag">先说我觉得扎实的地方</div>
      <h1>三个点<br><span class="yl">值得说一下</span></h1>
      <div class="checks">
        <div class="ck"><span class="box">✓</span><span>第一位是<span class="yl">真鲜肉</span>，不是肉粉</span></div>
        <div class="ck"><span class="box">✓</span><span>前几位没掺<span class="yl">玉米小麦</span>，是无谷的</span></div>
        <div class="ck"><span class="box">✓</span><span><span class="yl">牛磺酸</span>、益生菌益生元都给到了</span></div>
      </div>
      <div class="stamp">配料<br>底子<br>能打</div>
      <div class="note">单看这张配料表，结构是干净的。</div>
      <div class="src">根据你发的配料表整理</div>
    </div>`
  },
  {
    name: '03_提醒',
    html: `
    <div class="wrap c3">
      <div class="tag">再说两个想提醒你的</div>
      <h1>这俩点<br><span class="rd">多留个心眼</span></h1>
      <div class="warns">
        <div class="wn"><span class="num">1</span><div><b>粗纤维上限 9%</b><br>这个数值偏高了，<span class="rd">肠胃敏感的狗留意下</span>。</div></div>
        <div class="wn"><span class="num">2</span><div><b>灵芝人参枸杞黄芪那一长串</b><br>添加量都很小，<span class="rd">更多是概念</span>，别为这个多花钱。</div></div>
      </div>
      <div class="note">能看清的我先都告诉你了，<br>剩下的你问我。</div>
      <div class="src">根据你发的配料表整理</div>
    </div>`
  }
];

const CSS = `
*{margin:0;padding:0;box-sizing:border-box}
body{width:1080px;height:1440px;overflow:hidden;font-family:"Microsoft YaHei","PingFang SC",sans-serif;
  background:#EDE3CE;color:#3A3226}
.wrap{position:relative;width:1080px;height:1440px;padding:96px 88px;
  background:
    radial-gradient(circle at 12% 18%, rgba(255,255,255,.35) 0, transparent 30%),
    radial-gradient(circle at 88% 82%, rgba(200,170,120,.18) 0, transparent 32%),
    #F6EFDD;
  box-shadow:inset 0 0 120px rgba(160,130,80,.18)}
.wrap:before{content:"";position:absolute;inset:34px;border:2px dashed rgba(160,130,80,.28);pointer-events:none}
.tape{position:absolute;top:44px;left:50%;transform:translateX(-50%) rotate(-2deg);
  width:180px;height:44px;background:rgba(255,228,120,.65);box-shadow:0 2px 6px rgba(0,0,0,.08)}
.tag{display:inline-block;font-size:30px;color:#8A6E42;letter-spacing:2px;
  border-bottom:3px solid #D9B96B;padding-bottom:8px;margin-bottom:40px}
h1{font-size:78px;line-height:1.28;font-weight:800;letter-spacing:1px;margin-bottom:56px}
.yl{background:linear-gradient(transparent 58%, #FFE45C 58%);padding:0 4px}
.rd{color:#D0453B;border-bottom:5px solid #D0453B;padding-bottom:2px}
.src{position:absolute;right:88px;bottom:66px;font-size:24px;color:#A08B66;letter-spacing:1px}
.note{position:absolute;left:88px;bottom:64px;font-size:32px;line-height:1.6;color:#6B5B40}

/* 卡1 竖排配料条 */
.c1 .rows{margin-top:20px;border-top:3px solid #C9A15A}
.c1 .row{display:flex;align-items:center;height:118px;border-bottom:2px solid rgba(160,130,80,.28);font-size:44px}
.c1 .row.top{background:rgba(255,228,120,.28)}
.c1 .no{width:110px;font-size:34px;color:#B08D52;font-weight:700}
.c1 .nm{flex:1;font-weight:700}
.c1 .pc{font-size:46px;color:#B5791F;font-weight:800}
.c1 .pc.yl{background:linear-gradient(transparent 60%,#FFE45C 60%)}

/* 卡2 勾选清单 + 印章 */
.c2 .checks{margin-top:10px}
.c2 .ck{display:flex;align-items:flex-start;gap:26px;font-size:46px;line-height:1.5;margin-bottom:46px}
.c2 .box{flex:0 0 62px;width:62px;height:62px;background:#5E9E72;color:#fff;border-radius:14px;
  font-size:40px;text-align:center;line-height:62px;font-weight:700;transform:rotate(-3deg)}
.c2 .stamp{position:absolute;right:88px;top:150px;width:210px;height:210px;border:8px double #C9523F;
  border-radius:50%;color:#C9523F;font-size:42px;font-weight:800;line-height:1.1;text-align:center;
  display:flex;align-items:center;justify-content:center;transform:rotate(14deg);opacity:.78}

/* 卡3 编号提醒块 */
.c3 .warns{margin-top:16px}
.c3 .wn{display:flex;gap:28px;background:rgba(255,255,255,.5);border-left:8px solid #D0453B;
  padding:34px 32px;margin-bottom:38px;font-size:38px;line-height:1.55}
.c3 .wn b{font-size:42px}
.c3 .num{flex:0 0 66px;width:66px;height:66px;background:#D0453B;color:#fff;border-radius:50%;
  font-size:38px;font-weight:800;text-align:center;line-height:66px}
`;

(async () => {
  const browser = await puppeteer.launch({
    executablePath: EDGE,
    headless: 'new',
    args: ['--no-sandbox', '--disable-gpu', '--hide-scrollbars']
  });
  const page = await browser.newPage();
  await page.setViewport({ width: 1080, height: 1440, deviceScaleFactor: 1 });
  for (const c of CARDS) {
    await page.setContent(`<!doctype html><html><head><meta charset="utf-8"><style>${CSS}</style></head><body>${c.html}</body></html>`, { waitUntil: 'load' });
    await page.screenshot({ path: path.join(OUT, c.name + '.png') });
    console.log('saved', c.name + '.png');
  }
  await browser.close();
  console.log('DONE', OUT);
})();
