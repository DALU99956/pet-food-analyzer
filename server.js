// 本地服务器 — 静态文件托管 + 分析 API
// 用法: node server.js  (然后浏览器打开 http://localhost:3000/demo)
//
// API:
//   GET  /health              健康检查
//   POST /analyze             { text, name?, price?, species? } → 五维评分 + 排名锚点 + 同价位推荐
//   POST /analyze/batch       { cases: [{ text, name?, price?, species? }] } → 排名 + 同价位推荐
//   POST /ocr                 { image: "data:image/...;base64,..." } → { text, confidence, elapsed }
//   GET  /ingredient/:id      单个成分完整信息（ING 编号或中文名）
//   GET  /dict/stats          字典统计信息
//   GET  /products            产品库（交叉验证批次）
const http = require('http');
const fs = require('fs');
const path = require('path');
const engine = require('./engine');
const dict = require('./data/ingredient_dict.json');
// 产品库统一用 engine 导出的实时重算版本（避免与 data/products.json 硬编码漂移，2026-08-26）
const productLib = engine.productLib;

// ── 排名锚点与同价位推荐（基于产品库）──
function buildRanking(score, price, species) {
  const pool = productLib.filter(p => !species || p.species === species);
  const all = [...pool.map(p => p.score), score].sort((a, b) => b - a);
  const rank = all.indexOf(score) + 1;
  const ranking = {
    poolSize: pool.length,
    rank,
    topPercent: Math.round((rank / all.length) * 100)
  };
  if (price != null) {
    const lo = Math.floor(price / 10) * 10, hi = lo + 10;
    const band = pool.filter(p => p.price >= lo && p.price < hi);
    const bandScores = [...band.map(p => p.score), score].sort((a, b) => b - a);
    ranking.priceBand = {
      label: `${lo}-${hi}元档`,
      poolSize: band.length,
      rank: bandScores.indexOf(score) + 1
    };
    // 同价位推荐：价差 ≤5 元且分数高 ≥3 分的产品中得分最高者
    const better = pool
      .filter(p => p.price <= price + 5 && p.score > score + 3)
      .sort((a, b) => b.score - a.score)[0];
    if (better) {
      ranking.recommendation = {
        name: better.name, price: better.price, score: better.score, grade: better.grade,
        diff: better.score - score
      };
    }
  }
  // 更优替代清单（框架）：同物种、分数更高，按分数降序取前 3；有价格时优先同价位段
  // 无更优时降级为「同梯队参考」（分差≤5 内最高分），带 note 提示（2026-08-26 同步 engine 修复）
  let altNote = null;
  let altCandidates = pool.filter(p => p.score > score + 3);
  if (altCandidates.length === 0) {
    altCandidates = pool.filter(p => p.score >= score - 5 && p.score !== score);
    if (altCandidates.length === 0) altCandidates = pool.filter(p => p.score !== score);
    altNote = '已是库内高分梯队，无更优选择，以下为分数相近参考';
  }
  const altPool = altCandidates
    .sort((a, b) => {
      if (price != null) {
        const da = Math.abs(a.price - price), db = Math.abs(b.price - price);
        if (Math.abs(da - db) > 5) return da - db; // 价格接近者优先
      }
      return b.score - a.score;
    })
    .slice(0, 3)
    .map(p => ({ name: p.name, price: p.price, score: p.score, grade: p.grade, diff: p.score - score, url: p.url || null, note: altNote }));
  if (altPool.length > 0) ranking.alternatives = altPool;
  return ranking;
}

const PORT = process.env.PORT || 3000;
const ROOT = __dirname;
const MAX_BODY = 20 * 1024 * 1024; // 20MB 请求体上限（OCR 图片 base64）

const MIME = {
  '.html': 'text/html;charset=utf-8',
  '.js': 'application/javascript;charset=utf-8',
  '.json': 'application/json;charset=utf-8',
  '.css': 'text/css;charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.ico': 'image/x-icon'
};

function sendJson(res, status, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(status, {
    'Content-Type': 'application/json;charset=utf-8',
    'Access-Control-Allow-Origin': '*'
  });
  res.end(body);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', c => {
      size += c.length;
      if (size > MAX_BODY) { reject(new Error('请求体过大')); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

// ── API 路由 ──
const routes = {
  'GET /health': (req, res) => sendJson(res, 200, {
    status: 'ok',
    engineVersion: engine.engineVersion || 'unknown',
    dictVersion: dict.meta && dict.meta.version,
    ingredients: dict.ingredients.length
  }),

  'GET /dict/stats': (req, res) => {
    const cats = {}, risks = {};
    for (const i of dict.ingredients) {
      cats[i.category] = (cats[i.category] || 0) + 1;
      risks[i.risk_level] = (risks[i.risk_level] || 0) + 1;
    }
    sendJson(res, 200, {
      version: dict.meta && dict.meta.version,
      total: dict.ingredients.length,
      byCategory: cats,
      byRiskLevel: risks
    });
  },

  'POST /analyze': async (req, res) => {
    let body;
    try { body = JSON.parse(await readBody(req)); }
    catch (e) { return sendJson(res, 400, { error: '请求体不是合法 JSON' }); }
    if (!body || typeof body.text !== 'string' || !body.text.trim())
      return sendJson(res, 400, { error: '缺少必填字段 text（配料表文字）' });
    const opts = {};
    if (body.name != null) opts.name = String(body.name);
    if (body.price != null && !isNaN(Number(body.price))) opts.price = Number(body.price);
    if (body.species === '猫' || body.species === '犬') opts.species = body.species;
    const result = engine.analyze(body.text.trim(), opts);

    // 价格自动补全：用户未填价格时，若产品名命中产品库则回填库内价格（前端可回显）
    if (opts.price == null && result.meta.product) {
      const hit = productLib.find(p => p.name === result.meta.product)
        || productLib.find(p => result.meta.product.indexOf(p.name) >= 0)
        || productLib.find(p => p.name.indexOf(result.meta.product) >= 0);
      if (hit) {
        result.meta.priceHint = hit.price;
        result.meta.priceSource = 'library';
      }
    }
    result.ranking = buildRanking(result.score.total, result.meta.priceHint ?? null, result.meta.species);
    sendJson(res, 200, result);
  },

  'GET /products': (req, res) => sendJson(res, 200, {
    version: dict.meta && dict.meta.version,
    total: productLib.length,
    products: productLib
  }),

  // POST /ocr { image: "data:image/jpeg;base64,..." } → { text, confidence, elapsed }
  'POST /ocr': async (req, res) => {
    let body;
    try { body = JSON.parse(await readBody(req)); }
    catch (e) { return sendJson(res, 400, { error: '请求体不是合法 JSON' }); }
    const m = body && typeof body.image === 'string'
      ? /^data:image\/(png|jpe?g|webp|bmp|gif);base64,(.+)$/s.exec(body.image) : null;
    if (!m) return sendJson(res, 400, { error: '缺少 image 字段（data:image/...;base64,... 格式）' });
    const buf = Buffer.from(m[2], 'base64');
    if (buf.length > 15 * 1024 * 1024) return sendJson(res, 400, { error: '图片过大（>15MB）' });
    try {
      const { recognizeBuffer } = require('./ocr'); // 懒加载 tesseract.js，避免拖慢启动
      const r = await recognizeBuffer(buf);
      sendJson(res, 200, { text: (r.text || '').trim(), confidence: r.confidence, elapsed: r.elapsed });
    } catch (e) {
      console.error('OCR 失败:', e.message);
      sendJson(res, 500, { error: 'OCR 识别失败: ' + e.message });
    }
  },

  'POST /analyze/batch': async (req, res) => {
    let body;
    try { body = JSON.parse(await readBody(req)); }
    catch (e) { return sendJson(res, 400, { error: '请求体不是合法 JSON' }); }
    if (!body || !Array.isArray(body.cases) || body.cases.length === 0)
      return sendJson(res, 400, { error: '缺少必填字段 cases（数组）' });
    if (body.cases.length > 50)
      return sendJson(res, 400, { error: '单次批量最多 50 个产品' });
    for (const c of body.cases) {
      if (!c || typeof c.text !== 'string' || !c.text.trim())
        return sendJson(res, 400, { error: '每个 case 必须包含非空 text 字段' });
    }
    sendJson(res, 200, engine.analyzeBatch(body.cases));
  }
};

// GET /ingredient/:id — 支持 ING 编号或中文名
function handleIngredient(req, res, id) {
  const key = decodeURIComponent(id).trim();
  const entry = dict.ingredients.find(i =>
    i.id.toLowerCase() === key.toLowerCase() ||
    i.name === key ||
    (i.aliases && i.aliases.includes(key))
  );
  if (!entry) return sendJson(res, 404, { error: `成分不存在: ${key}` });
  sendJson(res, 200, entry);
}

// ── 静态文件（含路径穿越防护）──
function serveStatic(req, res, urlPath) {
  let p = decodeURIComponent(urlPath);
  if (p === '/') p = '/demo/index.html';
  if (p.endsWith('/')) p += 'index.html';
  let filePath = path.normalize(path.join(ROOT, p));
  if (!filePath.startsWith(ROOT)) {
    res.writeHead(403, { 'Content-Type': 'text/plain;charset=utf-8' });
    return res.end('403 Forbidden');
  }
  try {
    if (fs.statSync(filePath).isDirectory()) filePath = path.join(filePath, 'index.html');
  } catch (e) { /* 不存在则交给下方 readFile 处理 404 */ }
  const ext = path.extname(filePath);
  // 防浏览器缓存旧版前端代码（避免缓存问题导致用户看不到最新修复）
  const noCache = ext === '.html' || p.indexOf('/engine.js') >= 0 || p.indexOf('/engine.browser.js') >= 0;
  fs.readFile(filePath, (err, data) => {
    if (err) {
      res.writeHead(404, { 'Content-Type': 'text/plain;charset=utf-8' });
      return res.end('404 Not Found');
    }
    res.writeHead(200, {
      'Content-Type': MIME[ext] || 'application/octet-stream',
      'Cache-Control': noCache ? 'no-store, must-revalidate' : 'public, max-age=300'
    });
    res.end(data);
  });
}

const server = http.createServer(async (req, res) => {
  try {
    const urlPath = req.url.split('?')[0];
    const routeKey = req.method + ' ' + urlPath;

    // CORS 预检
    if (req.method === 'OPTIONS') {
      res.writeHead(204, {
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
        'Access-Control-Allow-Headers': 'Content-Type'
      });
      return res.end();
    }

    if (routes[routeKey]) return await routes[routeKey](req, res);

    const ingMatch = urlPath.match(/^\/ingredient\/(.+)$/);
    if (req.method === 'GET' && ingMatch) return handleIngredient(req, res, ingMatch[1]);

    // /demo 缺尾斜杠会让页面内相对路径（engine.browser.js）解析到根目录 → 301 到 /demo/
    if (req.method === 'GET' && (urlPath === '/demo' || urlPath === '/demo/index.html')) {
      res.writeHead(301, { Location: '/demo/' });
      return res.end();
    }

    if (req.method === 'GET') return serveStatic(req, res, urlPath);

    sendJson(res, 405, { error: 'Method Not Allowed' });
  } catch (e) {
    console.error('服务器错误:', e);
    sendJson(res, 500, { error: '服务器内部错误' });
  }
});

server.listen(PORT, () => {
  console.log(`\n🐾 宠粮分析服务已启动`);
  console.log(`   Demo:  http://localhost:${PORT}/demo`);
  console.log(`   API:   POST http://localhost:${PORT}/analyze`);
  console.log(`   按 Ctrl+C 停止\n`);
});
