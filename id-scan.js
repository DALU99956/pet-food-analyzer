// ID 遍历扫描器：已知官网详情页是数字 ID 连续编号时，遍历 ID 范围批量抓取
// 用法: node id-scan.js --tpl="https://www.metzpet.com/Products_details/{id}.html" --from=1 --to=400 --brand=美兹
// 原理: 并发抓 ID 页 → 含「原料组成」则解析 → 去重合并输出
const fs = require('fs');
const path = require('path');

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36';

function decode(buf) {
  const utf8 = buf.toString('utf8');
  if ((utf8.match(/\uFFFD/g) || []).length > 3) {
    try { return new TextDecoder('gbk').decode(buf); } catch (e) { return utf8; }
  }
  return utf8;
}

async function fetchHtml(url) {
  const cands = [url];
  if (url.startsWith('https://')) cands.push(url.replace('https://', 'http://'));
  for (const u of cands) {
    try {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 20000);
      const res = await fetch(u, { headers: { 'User-Agent': UA, 'Accept': 'text/html,*/*', 'Accept-Language': 'zh-CN,zh;q=0.9' }, signal: ctrl.signal, redirect: 'follow' });
      clearTimeout(timer);
      if (!res.ok) continue;
      const buf = Buffer.from(await res.arrayBuffer());
      if (buf.length > 500) return decode(buf);
    } catch (e) { /* 换候选 */ }
  }
  return null;
}

function toText(html) {
  return html.replace(/<script[\s\S]*?<\/script>/gi, '').replace(/<style[\s\S]*?<\/style>/gi, '')
    .replace(/<br\s*\/?>/gi, '\n').replace(/<\/(p|div|h\d|li|tr)>/gi, '\n')
    .replace(/<[^>]+>/g, '').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&')
    .replace(/[ \t\u3000]+/g, ' ').replace(/\n{2,}/g, '\n').trim();
}

function parseProduct(html, url, brand) {
  const flat = toText(html).replace(/\n/g, ' ');
  let name = null;
  const t = html.match(/<title>([^<]+)<\/title>/i);
  if (t) {
    name = t[1]
      .replace(/[-|_—]\s*[^-|_—]*(官方网站|官网|宠物食品|旗舰店|官方|首页|科技有限公司|宠物)[^-|_—]*$/g, '')
      .replace(/\s*[-|_—]\s*$/, '').replace(/\s+/g, ' ').trim();
  }
  if (!name || name.length < 4) {
    const h2 = html.match(/<h2[^>]*>([\s\S]{2,120}?)<\/h2>/i);
    if (h2) name = h2[1].replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
  }
  if (name) name = name.replace(/[-|_—]\s*[^-|_—]*(宠物食品|动物营养|宠物用品|生物科技|食品科技|实业|集团有限公司|股份有限公司|有限公司|科技公司|集团)[^-|_—]*$/g, '').trim();
  if (name) name = name.replace(/[-|_—]\s*$/, '').trim();

  let ing = null;
  const ingM = flat.match(/原料组成[：:\s]*([\s\S]{10,3000}?)(?=(添加剂组成|产品成分分析保证值|成分分析保证值|$))/);
  if (ingM) ing = ingM[1].trim();
  let add = null;
  const addM = flat.match(/添加剂组成[：:\s]*([\s\S]{5,1500}?)(?=(产品成分分析保证值|成分分析保证值|营养成分|$))/);
  if (addM) add = addM[1].trim();
  let guar = null;
  const guarM = flat.match(/(?:产品成分分析保证值|成分分析保证值)([\s\S]{10,600}?)$/);
  if (guarM) guar = guarM[1].trim();

  const cutTail = s => s ? s.split(/(使用方法|使用说明|储存方法|贮存|注意事项|喂食建议|产品特点|适用|净含量|规格|关键词)/)[0]
    .replace(/[。．\.]{2,}/g, '。').replace(/\s+/g, ' ').trim() : s;
  ing = cutTail(ing); add = cutTail(add);

  const NON_FOOD_RE = /(猫砂|狗砂|尿垫|清洁|消毒|玩具|牵引|项圈|零食|罐头|湿粮|洁齿|咬胶|梳|洗|护理|营养膏|驱虫|疫苗|猫条|肉酱|羊奶棒|火腿肠|肉干|肉粒)/;
  const nonFood = NON_FOOD_RE.test(name || '') || NON_FOOD_RE.test((ing || '').slice(0, 40));

  return {
    name: ((brand ? brand + ' ' : '') + (name || '')).replace(/\s+/g, ' ').trim(),
    brand: brand || null, url,
    ingredients: ing ? (ing + (add ? '。添加剂组成：' + add : '')) : null,
    guarantees: guar, nonFood,
    ok: !!(ing && ing.length > 30 && !nonFood)
  };
}

// ── 主流程 ──
const args = process.argv.slice(2);
const opt = {};
args.filter(a => a.startsWith('--')).forEach(a => { const [k, v] = a.slice(2).split('='); opt[k] = v; });
const tpl = opt.tpl;
if (!tpl) { console.log('缺少 --tpl'); process.exit(1); }
const from = parseInt(opt.from || '1', 10), to = parseInt(opt.to || '200', 10);
const CONC = parseInt(opt.conc || '8', 10);
const brand = opt.brand || 'web';
const pad = opt.pad === '1';

(async () => {
  const results = [];
  const ids = [];
  for (let i = from; i <= to; i++) ids.push(i);
  let done = 0, hit = 0;

  async function worker() {
    while (ids.length) {
      const id = ids.shift();
      if (id === undefined) break;
      const num = pad ? String(id).padStart(opt.width || '5', '0') : String(id);
      const url = tpl.replace('{id}', num);
      const html = await fetchHtml(url);
      done++;
      if (done % 50 === 0) process.stdout.write(`\r  进度 ${done}/${to - from + 1}，命中 ${hit}   `);
      if (!html) continue;
      const flat = toText(html).replace(/\n/g, ' ');
      if (!/原料(组成|成分)/.test(flat)) continue;
      const p = parseProduct(html, url, brand);
      if (p.ok && !results.some(x => x.name === p.name)) {
        results.push(p); hit++;
        console.log('\n√ ' + p.name + ' | ' + p.ingredients.length + '字');
      }
      await new Promise(r => setTimeout(r, 80));
    }
  }
  await Promise.all(Array.from({ length: CONC }, () => worker()));

  const out = opt.out || path.join(__dirname, 'data', 'collected-' + brand + '-scan.json');
  let existing = [];
  if (fs.existsSync(out)) { try { existing = JSON.parse(fs.readFileSync(out, 'utf8')).products || []; } catch (e) {} }
  const merged = existing.concat(results.filter(r => !existing.some(e => e.name === r.name)));
  fs.writeFileSync(out, JSON.stringify({ brand, collectedAt: new Date().toISOString(), count: merged.length, products: merged }, null, 2), 'utf8');
  console.log(`\n扫描完成：新增 ${results.length} 款，累计 ${merged.length} 款 → ${out}`);
})();
