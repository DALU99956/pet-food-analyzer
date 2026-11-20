// 小程序压力 / 边界测试：找剩余 bug
const path = require('path')
const ROOT = path.join(__dirname, 'miniprogram')
const analysis = require(path.join(ROOT, 'lib/analysis.js'))
const en = analysis.engine

let bugs = []
let checked = 0
function ok(cond, label, detail) {
  checked++
  if (!cond) bugs.push(label + (detail ? ' | ' + detail : ''))
}

console.log('══════ A. 异常输入是否崩溃 ══════')
const weird = [
  ['纯符号', '、，。！？；：（）【】《》'],
  ['纯数字', '1234567890 123 456'],
  ['空字符串', ''],
  ['单字', '肉'],
  ['超长（3000 字）', '鲜鸡肉、'.repeat(750)],
  ['含 HTML', '<script>alert(1)</script>鲜鸡肉、玉米'],
  ['含 emoji', '🐶🐱🍖鲜鸡肉、玉米🌽'],
  ['含换行和制表', '原料组成：\n\t鲜鸡肉\t20%\n\t玉米\n'],
  ['含 % 符号', '粗蛋白 ≥ 28.9% 鲜鸡肉 50%'],
  ['中英混排', 'Chicken meal 鸡肉粉 Rice 大米'],
  ['繁体', '鮮雞肉、雞肉粉、糙米、玉米'],
  ['只有标签', '原料组成：'],
  ['只有保证值', '粗蛋白质 ≥ 28%\n粗脂肪 ≥ 15%'],
  ['重复成分', '鸡肉、鸡肉、鸡肉、鸡肉、鸡肉、鸡肉'],
  ['全角符号', '鲜鸡肉（20%）、玉米（15％）'],
  ['数字堆', '10 20 30 40 50 60 70 80 90 100'],
  ['null 字节', '鲜鸡肉\u0000玉米'],
  ['超多成分（200项）', Array.from({ length: 200 }, (_, i) => '成分' + i).join('、')]
]

for (const [label, text] of weird) {
  try {
    const r = en.analyze(text, { species: '犬' })
    ok(!!r && !!r.score, 'analyze 返回结构缺失：' + label)
    ok(typeof r.score.total === 'number' && !isNaN(r.score.total), '总分为 NaN：' + label, String(r.score.total))
    ok(['A', 'B', 'C', 'D', 'F'].indexOf(r.score.grade) >= 0, '等级非法：' + label, String(r.score.grade))
    // shape 不能崩
    const s = analysis.shape(r, null)
    ok(typeof s.showScore === 'boolean', 'showScore 非布尔：' + label)
    ok(Array.isArray(s.dims) && s.dims.length === 5, '五维异常：' + label)
    ok(Array.isArray(s.allIngredients), '明细非数组：' + label)
    ok(s.unmatchedText === '' || typeof s.unmatchedText === 'string', 'unmatchedText 异常：' + label)
    // 报告生成
    const rep = en.buildReportText(r)
    ok(typeof rep === 'string' && rep.length > 0, '报告生成失败：' + label)
  } catch (e) {
    bugs.push('CRASH「' + label + '」: ' + e.message)
  }
}
console.log('  完成 ' + weird.length + ' 种异常输入')

console.log('══════ B. 极端产品数据 ══════')
const extremes = [
  ['无配料表', en.productLib.filter((p) => !p.ingredients)],
  ['无价格', en.productLib.filter((p) => p.price === null)],
  ['超长配料', en.productLib.filter((p) => p.ingredients && p.ingredients.length > 500)],
  ['最高分', en.productLib.filter((p) => p.score >= 95)],
  ['最低分', en.productLib.filter((p) => p.score <= 30)]
]
for (const [label, list] of extremes) {
  if (!list.length) {
    console.log('  （无样本）' + label)
    continue
  }
  const p = list[0]
  try {
    if (!p.ingredients) {
      ok(true, '跳过无配料：' + (p.name || ''))
      continue
    }
    const r = en.analyze(p.ingredients, { name: p.name, price: p.price, species: p.species })
    const s = analysis.shape(r, p)
    ok(s.name, '产品名为空：' + label)
    ok(s.total > 0, '分数为 0：' + label + ' ' + p.name)
    ok(!/undefined/.test(JSON.stringify(s.dims)), '五维含 undefined：' + label)
  } catch (e) {
    bugs.push('CRASH 产品「' + label + '」: ' + e.message)
  }
}
console.log('  完成 ' + extremes.length + ' 类极端产品')

console.log('══════ C. 分享回跳的二次解码 ══════')
// 小程序 onLoad 的 query 已经自动 decode，若代码再 decodeURIComponent 一次，
// 产品名里含 % 时会抛 URIError。这里模拟两种输入。
const namesWithPct = en.productLib.filter((p) => /%/.test(p.name)).map((p) => p.name)
console.log('  产品名含 % 的款数:', namesWithPct.length, namesWithPct.slice(0, 3).join(' / '))
if (namesWithPct.length) {
  const n = namesWithPct[0]
  let crashed = null
  try {
    // 模拟「输入已是解码后」的情况（真实小程序行为）
    decodeURIComponent(n)
  } catch (e) {
    crashed = e.message
  }
  if (crashed) bugs.push('二次 decode 会抛错（产品名含 %）：' + n + ' | ' + crashed)
}

console.log('══════ D. 性能（超长输入）══════')
const longText = '鲜鸡肉、鸡肉粉、糙米、玉米、鸡油、'.repeat(150)
const t0 = Date.now()
en.analyze(longText, { species: '犬' })
const dt = Date.now() - t0
console.log('  3000 字文本 analyze:', dt + 'ms')
if (dt > 500) bugs.push('超长文本分析过慢（低端机会更久）: ' + dt + 'ms')

console.log('══════ E. 页面数据结构风险 ══════')
const s = analysis.analyzeText('鲜鸡肉、鸡肉粉、糙米、玉米、鸡油、鱼油、维生素E、牛磺酸', '犬')
// wxml 里会直接访问的路径，不能是 undefined
const paths = ['dims', 'redLines', 'compliance', 'speciesNotes', 'advice', 'warnings', 'highlights', 'alternatives', 'allIngredients', 'unmatched', 'unmatchedText', 'ignoredCount']
paths.forEach((k) => {
  ok(s[k] !== undefined, '结果字段 undefined：' + k)
})
ok(s.guarantees === null || (s.guarantees && Array.isArray(s.guarantees.items)), 'guarantees 结构异常')
// 明细项数（页面会全部展开成 chips，太多会很长）
console.log('  完整明细项数:', s.allIngredients.length, '（页面全部展开为 chips）')
if (s.allIngredients.length > 40) bugs.push('完整成分明细 ' + s.allIngredients.length + ' 项全部展开，页面过长（H5 是折叠的）')

console.log('\n══════ F. WXML 字段契约（页面用到的字段必须由 shape 提供）══════')
const fs = require('fs')
const wxml = fs.readFileSync(path.join(ROOT, 'pages/index/index.wxml'), 'utf8')
const used = Array.from(new Set((wxml.match(/result\.([a-zA-Z0-9_]+)/g) || []).map((x) => x.replace('result.', ''))))
const provided = Object.keys(s)
const missing = used.filter((k) => provided.indexOf(k) < 0)
console.log('  页面引用字段:', used.length, '个 | shape 提供:', provided.length, '个')
if (missing.length) bugs.push('WXML 引用了 shape 未提供的字段: ' + missing.join(', '))
else console.log('  ✅ 全部字段都有提供')

console.log('\n══════ 结果 ══════')
console.log('检查项 ' + checked + ' 个，发现问题 ' + bugs.length + ' 个')
if (bugs.length) {
  console.log('\n问题明细:')
  bugs.forEach((b, i) => console.log('  ' + (i + 1) + '. ' + b))
  process.exit(1)
}
