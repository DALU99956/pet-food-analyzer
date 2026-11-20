// 站点可采性探测器
// 用法: node site-probe.js [--file=sites.txt] 或 node site-probe.js url1 url2 ...
// 对每个站点：抓首页 → 统计同站链接 → 抽 1 个疑似详情页 → 检查是否含「原料组成」
// 输出：可采 / 半可采 / 不可采（JS 渲染）
const fs = require('fs');
const path = require('path');

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36';

function decode(buf) {
  const utf8 = buf.toString('utf8');
  if ((utf8.match(/\uFFFD/g) || []).length > 3) {
    try { return new TextDecoder('gbk').decode(buf); } catch (e) { return utf8; }
  }
  if (utf8.indexOf('原料组成') < 0 && utf8.indexOf('添加剂') < 0) {
    try {
      const gbk = new TextDecoder('gbk').decode(buf);
      if (gbk.indexOf('原料组成') >= 0 || gbk.indexOf('添加剂') >= 0) return gbk;
    } catch (e) {}
  }
  return utf8;
}

async function fetchHtml(url, timeout = 20000) {
  try {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeout);
    const res = await fetch(url, {
      headers: { 'User-Agent': UA, 'Accept': 'text/html,application/xhtml+xml,*/*', 'Accept-Language': 'zh-CN,zh;q=0.9' },
      signal: ctrl.signal, redirect: 'follow'
    });
    clearTimeout(timer);
    if (!res.ok) return { err: 'HTTP ' + res.status };
    const buf = Buffer.from(await res.arrayBuffer());
    return { html: decode(buf), len: buf.length, finalUrl: res.url };
  } catch (e) {
    return { err: e.message.slice(0, 60) };
  }
}

function toText(html) {
  return html.replace(/<script[\s\S]*?<\/script>/gi, '').replace(/<style[\s\S]*?<\/style>/gi, '')
    .replace(/<br\s*\/?>/gi, '\n').replace(/<\/(p|div|h\d|li|tr)>/gi, '\n')
    .replace(/<[^>]+>/g, '').replace(/&nbsp;/g, ' ').replace(/[ \t\u3000]+/g, ' ').replace(/\n{2,}/g, '\n').trim();
}

// 提取同站链接（不限 .html，兼容 /product/detail/123 这类）
function extractLinks(html, baseUrl) {
  const origin = new URL(baseUrl).origin;
  const links = new Set();
  const re = /href=["']([^"'#]+)["']/gi;
  let m;
  while ((m = re.exec(html))) {
    let href = m[1].trim();
    if (/^(javascript|mailto|tel|data):/i.test(href)) continue;
    if (/\.(jpg|jpeg|png|gif|css|js|pdf|zip|ico|svg|mp4)$/i.test(href)) continue;
    let abs;
    try { abs = href.startsWith('http') ? href : new URL(href, baseUrl).href; } catch (e) { continue; }
    if (!abs.startsWith(origin)) continue;
    links.add(abs);
  }
  return [...links];
}

// 判断链接是否像"产品详情页"
const DETAIL_HINT = /(product|prodetail|detail|products_details|goods|item|chanpin|cpzx|show|info)/i;
const LIST_HINT = /(product|products|chanpin|cpzx|list|category|series|goods)/i;

async function probe(site) {
  let url = site.trim();
  if (!url) return null;
  if (!/^https?:\/\//.test(url)) url = 'https://' + url;
  const host = new URL(url).hostname;
  const r = await fetchHtml(url);
  if (r.err) {
    // 试 http
    const r2 = await fetchHtml(url.replace('https://', 'http://'));
    if (r2.err) return { host, status: '不可达', note: r.err };
    return await probeWith(host, url.replace('https://', 'http://'), r2);
  }
  return await probeWith(host, url, r);
}

async function probeWith(host, url, r) {
  const links = extractLinks(r.html, r.finalUrl || url);
  const detailLinks = links.filter(l => DETAIL_HINT.test(l));
  if (links.length < 5) {
    return { host, status: '❌JS渲染', note: `首页仅 ${links.length} 个链接`, links: links.length };
  }
  // 首页自身就是详情页？
  const homeText = toText(r.html);
  if (/原料组成[：:]/.test(homeText)) {
    return { host, status: '✅可采(首页即详情)', note: '首页含原料组成' };
  }
  // 抽 2 个疑似详情页验证
  const candidates = (detailLinks.length ? detailLinks : links).slice(0, 6);
  let hit = 0, tried = 0;
  for (const c of candidates) {
    if (tried >= 3) break;
    tried++;
    const rr = await fetchHtml(c);
    if (rr.err) continue;
    const t = toText(rr.html);
    if (/原料组成[：:]/.test(t)) { hit++; }
    await new Promise(res => setTimeout(res, 200));
  }
  if (hit > 0) return { host, status: '✅可采', note: `详情页${hit}/${tried}含配料`, links: links.length, details: detailLinks.length, sample: candidates[0] };
  return { host, status: '⚠️待查', note: `${links.length}链接/${detailLinks.length}详情，抽样无配料`, sample: candidates[0] };
}

(async () => {
  const args = process.argv.slice(2);
  let sites = args.filter(a => !a.startsWith('--'));
  const fileArg = args.find(a => a.startsWith('--file='));
  if (fileArg) {
    const f = fileArg.split('=')[1];
    sites = sites.concat(fs.readFileSync(f, 'utf8').split(/\r?\n/).map(s => s.trim()).filter(s => s && !s.startsWith('#')));
  }
  const results = [];
  for (const s of sites) {
    const r = await probe(s);
    if (r) { results.push(r); console.log(`${r.status}  ${r.host.padEnd(30)} ${r.note}`); }
  }
  const out = path.join(__dirname, 'data', 'site-probe.json');
  fs.writeFileSync(out, JSON.stringify({ probedAt: new Date().toISOString(), results }, null, 2), 'utf8');
  const ok = results.filter(r => r.status.startsWith('✅'));
  console.log(`\n可采站点：${ok.length}/${results.length} → ${out}`);
})();
