// 通用官网配料表采集器
// 用法: node collect-web.js <列表页URL或详情页URL> [--brand=品牌名] [--out=输出文件]
// 原理: curl 抓 HTML → 提取产品链接 → 逐个抓详情页 → 解析「原料组成/添加剂组成/保证值」
const { execSync } = require('child_process');
const fs = require('fs');
const path = require('path');

// 复用引擎的繁简映射（港澳台/进口产品配料表常为繁体）
let toSimplified = s => s;
try { const eng = require('./engine.js'); if (typeof eng.toSimplified === 'function') toSimplified = eng.toSimplified; } catch (e) { /* 降级为不转换 */ }

// 港台标签别名（成份/添加物）→ 统一为「原料组成/添加剂组成」
function normLabels(s) {
  return String(s)
    .replace(/成份|成分表|成分(?=\s*[:：])/g, '原料组成')
    .replace(/添加物|添加劑/g, '添加剂组成')
    .replace(/營養分析|營養成分|营养成分/g, '产品成分分析保证值');
}

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36';
const TMP = path.join(__dirname, '.tmp');
if (!fs.existsSync(TMP)) fs.mkdirSync(TMP, { recursive: true });

// 抓取：Node 内置 fetch；HTTPS 失败自动回退 HTTP（部分老站证书过期）
async function fetchHtml(url, retry = 1) {
  const cands = [url];
  if (url.startsWith('https://')) cands.push(url.replace('https://', 'http://'));
  else if (url.startsWith('http://')) cands.push(url.replace('http://', 'https://'));
  for (const u of cands) {
    for (let i = 0; i <= retry; i++) {
      try {
        const ctrl = new AbortController();
        const timer = setTimeout(() => ctrl.abort(), 25000);
        const res = await fetch(u, { headers: { 'User-Agent': UA, 'Accept': 'text/html,*/*', 'Accept-Language': 'zh-CN,zh;q=0.9' }, signal: ctrl.signal, redirect: 'follow' });
        clearTimeout(timer);
        if (!res.ok) break;
        const buf = Buffer.from(await res.arrayBuffer());
        if (buf.length > 300) return decode(buf);
      } catch (e) { /* 换下一个候选 */ }
    }
  }
  return null;
}

function hashStr(s) { let h = 0; for (let i = 0; i < s.length; i++) { h = ((h << 5) - h + s.charCodeAt(i)) | 0; } return h; }

// 编码自适应：UTF-8 优先，乱码则试 GBK
function decode(buf) {
  const utf8 = buf.toString('utf8');
  // 中文乱码检测：UTF-8 解码失败会产出 U+FFFD
  const bad = (utf8.match(/\uFFFD/g) || []).length;
  if (bad > 3) {
    try { return new TextDecoder('gbk').decode(buf); } catch (e) { return utf8; }
  }
  // 无 BOM 的 GBK 中文：UTF-8 解码出一堆生僻字，用「原料组成」是否可读判断
  if (utf8.indexOf('原料组成') < 0 && utf8.indexOf('添加剂') < 0) {
    try {
      const gbk = new TextDecoder('gbk').decode(buf);
      if (gbk.indexOf('原料组成') >= 0 || gbk.indexOf('添加剂') >= 0) return gbk;
    } catch (e) {}
  }
  return utf8;
}

// HTML → 纯文本（保留 <br> 为换行）
function toText(html) {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, '')
    .replace(/<style[\s\S]*?<\/style>/gi, '')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|h\d|li|tr)>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&([a-zA-Z][a-zA-Z0-9]*);?/g, function (m, name) {
      const map = { alpha: 'α', beta: 'β', gamma: 'γ', delta: 'δ', times: '×', plusmn: '±', deg: '°', micro: 'μ', nbsp: ' ', amp: '&', lt: '<', gt: '>', quot: '"', sup2: '²', sup3: '³', mdash: '—', ndash: '–' };
      const v = map[name.toLowerCase()];
      return v !== undefined ? v : '';
    })
    // 下标数字归一（维生素D₃ → 维生素D3）
    .replace(/[\u2080-\u2089]/g, function (c) { return String(c.charCodeAt(0) - 0x2080); })
    .replace(/[ \t\u3000]+/g, ' ')
    .replace(/\n{2,}/g, '\n')
    .trim();
}

// 系列关键词 → 中文（用于产品名去重，未收录的原样保留）
const SERIES_MAP = {
  freegrain: '无谷', rouduole: '肉多乐', langdao: '狼道', classic: '经典', fresh: '新鲜',
  grain: '谷物', puppy: '幼犬', kitten: '幼猫', adult: '成犬', senior: '老年',
  ocean: '海洋', lamb: '羊肉', chicken: '鸡肉', beef: '牛肉', fish: '鱼肉',
  salmon: '三文鱼', tuna: '金枪鱼', duck: '鸭肉', goat: '羊乳', milk: '羊乳',
  pro: 'PRO', plus: 'PLUS', max: 'MAX', star: '星野', wild: '星野'
};
function seriesFromUrl(url) {
  const seg = (url.replace(/[?#].*$/, '').match(/\/([^\/]+)\.html?$/) || [, ''])[1];
  const parts = seg.split('-').filter(Boolean);
  const hits = parts.filter(p => SERIES_MAP[p]).map(p => SERIES_MAP[p]);
  return hits.length ? [...new Set(hits)].join(' ') : null;
}

// 解析产品页
const NON_FOOD_RE = /(猫砂|狗砂|尿垫|清洁|消毒|玩具|牵引|项圈|零食|罐头|湿粮|洁齿|咬胶|梳|洗|护理|营养膏|驱虫|疫苗)/;
function parseProduct(html, url, brand) {
  const text = toSimplified(toText(html));
  const flat = normLabels(text.replace(/\n/g, ' '));
  // 产品名：优先 title（通常含「品牌+系列+配方」，可区分同名产品），其次 h2
  let name = null;
  const t = html.match(/<title>([^<]+)<\/title>/i);
  if (t) {
    name = t[1]
      .replace(/[-|_—]\s*[^-|_—]*(官方网站|官网|宠物食品|旗舰店|官方|首页)[^-|_—]*$/g, '') // 去站名后缀
      .replace(/\s*[-|_—]\s*$/, '')
      .replace(/\s+/g, ' ')
      .trim();
  }
  // 回退链：og:title → h1 → h2（部分站点如 tbapet 由 JS 生成 title，没有 <title> 标签）
  if (!name || name.length < 4) {
    const og = html.match(/property=["']og:title["'][^>]*content=["']([^"']+)["']/i)
      || html.match(/content=["']([^"']+)["'][^>]*property=["']og:title["']/i);
    if (og) name = og[1].replace(/\s+/g, ' ').trim();
  }
  if (!name || name.length < 4) {
    const h1 = html.match(/<h1[^>]*>([\s\S]{2,160}?)<\/h1>/i);
    if (h1) name = h1[1].replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
  }
  if (!name || name.length < 4) {
    const h2 = html.match(/<h2[^>]*>([\s\S]{2,120}?)<\/h2>/i);
    if (h2) name = h2[1].replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
  }
  if (name) name = name.replace(/\s*规格[：:].*$/, '').trim();
  // 去掉公司后缀（如「-玫斯江苏宠物食品科技有限公司」）
  if (name) name = name.replace(/[-|_—]\s*[^-|_—]*(宠物食品|动物营养|宠物用品|生物科技|食品科技|实业|集团有限公司|股份有限公司|有限公司|科技公司|集团)[^-|_—]*$/g, '').trim();
  // 去掉尾部孤立的品牌/公司残段
  if (name) name = name.replace(/[-|_—]\s*$/, '').trim();
  // 原料组成（标签后有冒号或空格/换行皆可）
  let ing = null;
  const ingM = flat.match(/原料组成[：:\s]*([\s\S]{10,3000}?)(?=(添加剂组成|产品成分分析保证值|成分分析保证值|$))/);
  if (ingM) ing = ingM[1].trim();
  // 添加剂组成
  let add = null;
  const addM = flat.match(/添加剂组成[：:\s]*([\s\S]{5,1500}?)(?=(产品成分分析保证值|成分分析保证值|营养成分|$))/);
  if (addM) add = addM[1].trim();
  // 保证值
  let guar = null;
  const guarM = flat.match(/(?:产品成分分析保证值|成分分析保证值)([\s\S]{10,600}?)$/);
  if (guarM) guar = guarM[1].trim();
  // 清理配料尾巴（截断非配料说明段）与标点噪音
  const cutTail = s => s ? s.split(/(使用方法|使用说明|储存方法|贮存|注意事项|喂食建议|产品特点|适用|净含量|规格|送貨|送货|付款|運送|运费|退換|退换|相關商品|相关商品|推薦商品|推荐商品|商品描述|Keywords)/)[0]
    .replace(/[。．\.]{2,}/g, '。').replace(/\s+/g, ' ').trim() : s;
  ing = cutTail(ing); add = cutTail(add);
  // 非食品页过滤
  const nonFood = NON_FOOD_RE.test(name || '') || NON_FOOD_RE.test((ing || '').slice(0, 40));
  const specM = flat.match(/规格[：:]\s*([\d.,、\/\s]+k?g?)/);
  // 组合唯一产品名：品牌 + 页面主标题 + 系列（避免同名冲突）
  const series = seriesFromUrl(url);
  let fullName = (brand ? brand + ' ' : '') + (name || '');
  if (series && !fullName.includes(series)) fullName += '（' + series + '）';
  return {
    name: fullName.replace(/\s+/g, ' ').trim(),
    pageTitle: name,
    series, brand: brand || null, url,
    ingredients: ing ? (ing + (add ? '。添加剂组成：' + add : '')) : null,
    guarantees: guar,
    spec: specM ? specM[1].trim() : null,
    nonFood,
    ok: !!(ing && ing.length > 30 && !nonFood)
  };
}

// 从列表页提取同站详情页链接（按域名判定，兼容 http/https 混用与路径式 URL）
function extractLinks(html, baseUrl) {
  let host;
  try { host = new URL(baseUrl).hostname.replace(/^www\./, ''); } catch (e) { return []; }
  const links = new Set();
  const re = /href=["']([^"'#]+)["']/gi;
  let m;
  while ((m = re.exec(html))) {
    let href = m[1].trim();
    if (/^(javascript|mailto|tel|data):/i.test(href)) continue;
    if (/\.(jpg|jpeg|png|gif|css|js|pdf|zip|ico|svg|mp4|woff2?|ttf|webp)$/i.test(href)) continue;
    let abs;
    try { abs = href.startsWith('http') ? href : new URL(href, baseUrl).href; } catch (e) { continue; }
    try { if (new URL(abs).hostname.replace(/^www\./, '') !== host) continue; } catch (e) { continue; }
    links.add(abs);
  }
  return [...links];
}

// 产品相关链接（用于过滤非产品页，避免爬新闻/关于我们等消耗页数）
const PRODUCT_HINT = /(product|goods|item|detail|chanpin|cpzx|produce|series|category|show|mall|proinfo)/i;
const LIST_HINT = /(list|category|series|class|column|chanpin|cpzx|\/product\/?$|\/products\/?$)/i;
// 详情页识别：含 detail 关键词、GUID 路径（耐威克式）、或以数字 ID 结尾（雷米高式）
const DETAIL_HINT = /(detail|details|goods|item|proinfo|show|view|\/p\/|-[0-9a-f]{8}-[0-9a-f]{4}|\/\d{1,5}\/?$|\d+\.html?$)/i;
// 非产品页黑名单（公司介绍/新闻/招聘等）
const SKIP_RE = /(about|news|contact|job|investor|honor|history|recruit|culture|join|help|service|login|register|search|tag|author|\/en\/|\/en$|\.shtml$|zheng|lian-zheng)/i;

// ── 主流程 ──
const args = process.argv.slice(2);
const startUrls = args.filter(a => !a.startsWith('--'));
const opt = {};
args.filter(a => a.startsWith('--')).forEach(a => { const [k, v] = a.slice(2).split('='); opt[k] = v; });

(async () => {
  const results = [];
  const seen = new Set();
  const MAX_PAGES = parseInt(opt.max || '400', 10);
  // 队列带深度：默认展开两层（首页→产品列表页→详情页），详情页不再递归
  const MAX_DEPTH = parseInt(opt.depth || '2', 10);
  const CONC = parseInt(opt.conc || '6', 10); // 并发数
  const queue = startUrls.map(u => ({ url: u, depth: 0 }));
  let fetched = 0;

  async function worker() {
    while (queue.length && fetched < MAX_PAGES) {
      const item = queue.shift();
      if (!item) break;
      if (seen.has(item.url)) continue;
      seen.add(item.url);
      const { url, depth } = item;
      fetched++;
      const html = await fetchHtml(url);
      if (!html) continue;
      const flat = normLabels(toSimplified(toText(html).replace(/\n/g, ' ')));
      if (/原料组成/.test(flat)) {
        const p = parseProduct(html, url, opt.brand);
        if (p.ok) { results.push(p); console.log('√ ' + p.name + ' | ' + p.ingredients.length + '字'); }
        else if (p.nonFood) { /* 非食品页静默跳过 */ }
      } else if (depth < MAX_DEPTH) {
        // 展开：详情页优先处理，列表页排队尾，过滤公司介绍/新闻等非产品页
        const links = extractLinks(html, url).filter(l => !SKIP_RE.test(l));
        const prodLinks = links.filter(l => PRODUCT_HINT.test(l) || DETAIL_HINT.test(l));
        const useLinks = prodLinks.length >= 3 ? prodLinks : links;
        const detailLinks = useLinks.filter(l => DETAIL_HINT.test(l) && !LIST_HINT.test(l));
        const listLinks = useLinks.filter(l => LIST_HINT.test(l));
        const otherLinks = useLinks.filter(l => !detailLinks.includes(l) && !listLinks.includes(l));
        if (depth === 0) console.log('· 入口发现 ' + detailLinks.length + ' 详情 / ' + listLinks.length + ' 列表 / ' + otherLinks.length + ' 其他');
        for (const l of detailLinks.reverse()) if (!seen.has(l)) queue.unshift({ url: l, depth: depth + 1 });
        for (const l of otherLinks.reverse()) if (!seen.has(l)) queue.unshift({ url: l, depth: depth + 1 });
        for (const l of listLinks) if (!seen.has(l)) queue.push({ url: l, depth: depth + 1 });
      }
      await new Promise(r => setTimeout(r, 120));
    }
  }
  await Promise.all(Array.from({ length: CONC }, () => worker()));

  const out = opt.out || path.join(__dirname, 'data', 'collected-' + (opt.brand || 'web') + '.json');
  fs.writeFileSync(out, JSON.stringify({ brand: opt.brand || null, collectedAt: new Date().toISOString(), count: results.length, products: results }, null, 2), 'utf8');
  console.log(`\n采集完成：${results.length} 款（共请求 ${fetched} 页）→ ${out}`);
})();
