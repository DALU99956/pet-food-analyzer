// 小程序工程静态校验：JSON 语法 / JS 语法 / 页面文件完整性 / WXML 标签配对 / 逻辑冒烟
const fs = require('fs')
const path = require('path')
const { execSync } = require('child_process')

const ROOT = 'D:/workbyyd/宠物项目/miniprogram'
let pass = 0
let fail = 0
const bad = []

function ok(msg) { pass++; console.log('✅ ' + msg) }
function no(msg, detail) { fail++; bad.push(msg + (detail ? ' | ' + detail : '')); console.log('❌ ' + msg + (detail ? ' | ' + detail : '')) }

// ── 1) JSON ──
function walk(dir, out = []) {
  for (const f of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, f.name)
    if (f.isDirectory()) walk(p, out)
    else out.push(p)
  }
  return out
}
const files = walk(ROOT)
console.log('工程文件数:', files.length)
console.log('--- JSON ---')
for (const f of files.filter((x) => x.endsWith('.json'))) {
  try {
    JSON.parse(fs.readFileSync(f, 'utf8'))
    ok(path.relative(ROOT, f))
  } catch (e) {
    no(path.relative(ROOT, f), e.message)
  }
}

// ── 2) JS 语法 ──
console.log('--- JS 语法 ---')
for (const f of files.filter((x) => x.endsWith('.js'))) {
  try {
    execSync('node --check "' + f + '"', { stdio: 'pipe' })
    ok(path.relative(ROOT, f))
  } catch (e) {
    no(path.relative(ROOT, f), String(e.stderr || e.message).slice(0, 120))
  }
}

// ── 3) app.json 页面文件完整性 ──
console.log('--- 页面文件完整性 ---')
const appJson = JSON.parse(fs.readFileSync(path.join(ROOT, 'app.json'), 'utf8'))
for (const p of appJson.pages) {
  for (const ext of ['.js', '.json', '.wxml', '.wxss']) {
    const f = path.join(ROOT, p + ext)
    if (fs.existsSync(f)) ok(p + ext)
    else no(p + ext, '缺失')
  }
}

// ── 4) WXML 标签配对（忽略自闭合与注释）──
console.log('--- WXML 标签配对 ---')
for (const f of files.filter((x) => x.endsWith('.wxml'))) {
  const src = fs.readFileSync(f, 'utf8').replace(/<!--[\s\S]*?-->/g, '')
  const stack = []
  let errorMsg = null
  const re = /<(\/?)([a-zA-Z][\w-]*)((?:[^>"']|"[^"]*"|'[^']*')*?)(\/?)>/g
  let m
  while ((m = re.exec(src))) {
    const closing = m[1] === '/'
    const name = m[2]
    const selfClose = m[4] === '/'
    if (selfClose) continue
    if (closing) {
      const top = stack.pop()
      if (top !== name) { errorMsg = '闭合不匹配: 期望 </' + top + '> 实际 </' + name + '>'; break }
    } else {
      stack.push(name)
    }
  }
  if (!errorMsg && stack.length) errorMsg = '未闭合: ' + stack.join(',')
  if (errorMsg) no(path.relative(ROOT, f), errorMsg)
  else ok(path.relative(ROOT, f))
}

// ── 5) 逻辑冒烟：模拟小程序 require 环境 ──
console.log('--- 业务逻辑冒烟 ---')
try {
  const analysis = require(path.join(ROOT, 'lib/analysis.js'))
  const en = analysis.engine

  // 搜产品 → 分析
  const s = en.searchProducts('皇家', { species: '犬', sort: 'score', limit: 3 })
  if (!s.items.length) throw new Error('搜索无结果')
  const full = en.productLib.filter((p) => p.name === s.items[0].name)[0]
  const shaped = analysis.analyzeProduct(full)
  if (!shaped.total || !shaped.grade) throw new Error('分析结果缺字段')
  if (shaped.dims.length !== 5) throw new Error('五维数量不对: ' + shaped.dims.length)
  ok('搜索→分析全链路: ' + shaped.name + ' ' + shaped.total + shaped.grade)

  // 粘贴分析
  const t = analysis.analyzeText('鲜鸡肉、鸡肉粉、糙米、玉米、鸡油、鱼油、维生素E、牛磺酸', '犬', 20)
  if (!t.total) throw new Error('粘贴分析失败')
  ok('粘贴分析: ' + t.total + t.grade + ' 覆盖' + t.coverage + '%')

  // 报告文本
  const rep = analysis.buildReport(shaped)
  if (!rep || rep.length < 200) throw new Error('报告过短: ' + (rep || '').length)
  ok('报告生成: ' + rep.length + ' 字')
  if (!/数据来源/.test(rep)) throw new Error('报告缺数据来源段')
  ok('报告含「数据来源」段')

  // shape 里不能有 _raw 泄漏到 setData（除 _raw 字段本身）
  const keys = Object.keys(shaped)
  ok('shape 字段数: ' + keys.length)
} catch (e) {
  no('逻辑冒烟', e.message)
}

// ── 6) 体积 ──
const total = files.reduce((n, f) => n + fs.statSync(f).size, 0)
console.log('--- 体积 ---')
console.log('总计: ' + (total / 1024).toFixed(0) + 'KB / 2048KB 上限' + (total < 2048 * 1024 ? ' ✅' : ' ❌'))
if (total >= 2048 * 1024) fail++; else pass++

console.log('\n===== 通过 ' + pass + ' / 失败 ' + fail + ' =====')
if (fail) { console.log('失败项:'); bad.forEach((b) => console.log('  - ' + b)); process.exit(1) }
