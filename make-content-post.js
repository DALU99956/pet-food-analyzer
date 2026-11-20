// 内容型验证图文：纯色大字钩子 + 工具真实报告局部截图 + 收口动作
// 真实截图来自 probe-content-post.js 跑 mobile.html 得出的 guar.png / high.png（无总分、无品牌）
const puppeteer = require('puppeteer-core');
const fs = require('fs');
const path = require('path');
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const TMP = 'D:/workbyyd/宠物项目/.tmp-content-post';
const OUT = 'D:/workbyyd/宠物项目/xhs-images-content-post';
fs.mkdirSync(OUT, { recursive: true });

const guarB64 = 'data:image/png;base64,' + fs.readFileSync(path.join(TMP, 'guar.png')).toString('base64');
const highB64 = 'data:image/png;base64,' + fs.readFileSync(path.join(TMP, 'high.png')).toString('base64');

const BASE = `margin:0;padding:0;box-sizing:border-box;font-family:"PingFang SC","Microsoft YaHei","Heiti SC",sans-serif;-webkit-font-smoothing:antialiased;`;

const pages = [
  {
    name: '01_首图_钩子.png', bg: '#E8843C',
    html: `<body style="${BASE}background:#E8843C">
      <div style="position:absolute;top:150px;left:96px;right:96px">
        <div style="font-size:34px;color:#FFF3E2;letter-spacing:3px;margin-bottom:54px">第一次认真翻到背面</div>
        <div style="font-size:104px;font-weight:800;color:#FFFDF8;line-height:1.22;letter-spacing:2px">配料表<br>第一位<br>是鲜鸡肉</div>
        <div style="width:120px;height:9px;background:#FFF3E2;margin:48px 0 40px"></div>
        <div style="font-size:52px;color:#FFF3E2;line-height:1.45;font-weight:700">我却在后面<br>那行愣住了</div>
      </div>
      <div style="position:absolute;bottom:70px;left:96px;font-size:30px;color:#FFF3E2;letter-spacing:2px">你家那袋，也翻过背面吗？</div>
    </body>`
  },
  {
    name: '02_真实_国标对照.png', bg: '#FBF6EC',
    html: `<body style="${BASE}background:#FBF6EC">
      <div style="position:absolute;top:110px;left:80px;right:80px">
        <div style="font-size:44px;color:#8A5A2B;font-weight:700;letter-spacing:1px;margin-bottom:18px">把包装上的数字</div>
        <div style="font-size:44px;color:#8A5A2B;font-weight:700;letter-spacing:1px;margin-bottom:52px">跟国标对了一遍</div>
        <div style="background:#fff;border-radius:28px;padding:30px 26px;box-shadow:0 6px 24px rgba(160,110,50,.10)">
          <img src="${guarB64}" style="width:100%;display:block" />
        </div>
      </div>
      <div style="position:absolute;bottom:52px;left:0;right:0;text-align:center;font-size:26px;color:#b9a68a;letter-spacing:1px">配料表分析切片 · 以包装实物为准</div>
    </body>`
  },
  {
    name: '03_真实_优质成分.png', bg: '#FBF6EC',
    html: `<body style="${BASE}background:#FBF6EC">
      <div style="position:absolute;top:110px;left:80px;right:80px">
        <div style="font-size:44px;color:#8A5A2B;font-weight:700;letter-spacing:1px;margin-bottom:18px">有几个词看不懂</div>
        <div style="font-size:44px;color:#8A5A2B;font-weight:700;letter-spacing:1px;margin-bottom:52px">我还专门查了查</div>
        <div style="background:#fff;border-radius:28px;padding:30px 26px;box-shadow:0 6px 24px rgba(160,110,50,.10)">
          <img src="${highB64}" style="width:100%;display:block" />
        </div>
      </div>
      <div style="position:absolute;bottom:52px;left:0;right:0;text-align:center;font-size:26px;color:#b9a68a;letter-spacing:1px">配料表分析切片 · 以包装实物为准</div>
    </body>`
  },
  {
    name: '04_收口_报名字.png', bg: '#E8843C',
    html: `<body style="${BASE}background:#E8843C">
      <div style="position:absolute;top:200px;left:96px;right:96px">
        <div style="font-size:36px;color:#FFF3E2;letter-spacing:2px;margin-bottom:48px">写到这里，还是没搞明白</div>
        <div style="font-size:96px;font-weight:800;color:#FFFDF8;line-height:1.22;letter-spacing:2px">你家那袋<br>叫什么</div>
        <div style="width:120px;height:9px;background:#FFF3E2;margin:48px 0 40px"></div>
        <div style="font-size:46px;color:#FFF3E2;line-height:1.45;font-weight:700">评论区报个名字<br>我逐行给你看</div>
      </div>
      <div style="position:absolute;bottom:70px;left:96px;font-size:30px;color:#FFF3E2;letter-spacing:2px">不花钱，也不卖东西</div>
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
  console.log('DONE');
})().catch(e => { console.error('ERR', e); process.exit(1); });
