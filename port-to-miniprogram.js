// 把 engine.js 与字典移植到小程序工程（v2：预计算产品库分数，避免冷启动重算）
const fs = require('fs')
const path = require('path')

const ROOT = 'D:/workbyyd/宠物项目'
const LIB = path.join(ROOT, 'miniprogram/lib')

// ── 1) 用根引擎（完整重算）预计算产品库分数 ──
const rootEngine = require(path.join(ROOT, 'engine.js'))
const dict = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/ingredient_dict.json'), 'utf8'))
const full = rootEngine.createEngine(dict) // 默认会 recalcProductLib

const scoreMap = {}
let unusableCount = 0
for (const p of full.productLib) {
  scoreMap[p.name] = {
    score: p.score,
    grade: p.grade,
    reliability: p.reliability || 'ok',
    coverage: p.coverage != null ? p.coverage : null
  }
  if (p.reliability === 'unusable') unusableCount++
}
console.log('预计算完成:', Object.keys(scoreMap).length, '款 | 其中不可评级', unusableCount, '款')

// ── 2) 移植 engine.js：改 UMD 头 + 注入预计算字段 ──
let engine = fs.readFileSync(path.join(ROOT, 'engine.js'), 'utf8')

const OLD_HEAD = `    // Node.js: 直接加载内置字典，导出默认实例 + 工厂
    var bundledDict = require('./data/ingredient_dict.json');
    var defaultEngine = factory(bundledDict);
    defaultEngine.createEngine = factory;
    module.exports = defaultEngine;`

const NEW_HEAD = `    // 小程序 / 纯注入环境：只导出工厂函数，字典由调用方 require 后注入
    //   const factory = require('../../lib/engine.js')
    //   const dict = require('../../lib/dict.js')
    //   const engine = factory.createEngine(dict, { skipRecalc: true })
    module.exports = factory;
    module.exports.createEngine = factory;`

if (!engine.includes(OLD_HEAD)) {
  console.error('❌ 未匹配到 UMD 头，engine.js 结构可能已变')
  process.exit(1)
}
engine = engine.replace(OLD_HEAD, NEW_HEAD)

// 注入预计算字段到 PRODUCT_LIB 每个条目
//   ⚠️ 不能用「按 \n    { name: 分段 + 段末正则」的做法：条目之间夹着 `// 猫粮 9 款` 这类注释行，
//   注释会被并进上一段，导致段末锚定失败而静默漏注入（曾漏 11 款，字段变 undefined）。
//   改为逐行扫描：遇到 name 行记住名字，遇到以 } 结尾且非注释的行即条目结束，在该行注入。
const m = engine.match(/(\n  var PRODUCT_LIB = \[)([\s\S]*?)(\n  \];)/)
if (!m) {
  console.error('❌ 未找到 PRODUCT_LIB 块')
  process.exit(1)
}
const head = m[1]
const block = m[2]
const tail = m[3]
const prefix = engine.slice(0, m.index)
const suffix = engine.slice(m.index + m[0].length)

let injected = 0
const missed = []
const notFound = []
const lines = block.split('\n')
let curName = null

for (let i = 0; i < lines.length; i++) {
  const nm = lines[i].match(/^\s*\{ name: '((?:[^'\\]|\\.)*)'/)
  if (nm) {
    curName = nm[1].replace(/\\'/g, "'")
    continue
  }
  if (curName && /\}[,]?\s*$/.test(lines[i]) && !/^\s*\/\//.test(lines[i])) {
    const sc = scoreMap[curName]
    if (!sc) {
      missed.push(curName)
    } else if (/ score: /.test(lines[i]) || / score: /.test(lines[i - 1] || '')) {
      // 已注入过，跳过
    } else {
      const cov = sc.coverage == null ? 'null' : sc.coverage
      // score/grade 为 null（零食/处方粮等不适用款）：写入真正的 null，不写 'null' 字符串
      const scorePart = sc.score == null ? ', score: null' : ', score: ' + sc.score
      const gradePart = sc.grade == null ? ', grade: null' : ", grade: '" + sc.grade + "'"
      const extra =
        scorePart +
        gradePart +
        ", reliability: '" + sc.reliability + "'" +
        ', coverage: ' + cov
      lines[i] = lines[i].replace(/(\s*\})(,?)(\s*)$/, (mm, br, cm, sp) => extra + ' ' + br + cm + sp)
      injected++
    }
    curName = null
  }
}

engine = prefix + head + lines.join('\n') + tail + suffix
fs.writeFileSync(path.join(LIB, 'engine.js'), engine, 'utf8')
console.log('engine.js →', (Buffer.byteLength(engine) / 1024).toFixed(0) + 'KB | 注入分数', injected, '款')
if (missed.length) console.log('⚠️ 未匹配到预计算分数的条目:', missed.length, missed.slice(0, 5))

// ── 3) 字典转 JS 模块 ──
const dictJs =
  '// 成分字典（由 data/ingredient_dict.json 自动生成，勿手改）\n' +
  '// 版本: ' + (dict.meta && dict.meta.version) + ' ｜ 成分数: ' + (dict.ingredients || []).length + '\n' +
  'module.exports = ' + JSON.stringify(dict) + '\n'
fs.writeFileSync(path.join(LIB, 'dict.js'), dictJs, 'utf8')
console.log('dict.js   →', (Buffer.byteLength(dictJs) / 1024).toFixed(0) + 'KB | 成分', (dict.ingredients || []).length, '条')

// ── 4) 校验：skipRecalc 版必须与完整重算版完全一致 ──
console.log('\n--- 冷启动 / 一致性校验 ---')
const t0 = process.hrtime.bigint()
const mpFactory = require(path.join(LIB, 'engine.js'))
const mpDict = require(path.join(LIB, 'dict.js'))
const mpEngine = mpFactory.createEngine(mpDict, { skipRecalc: true })
const t1 = process.hrtime.bigint()
console.log('小程序版初始化耗时:', (Number(t1 - t0) / 1e6).toFixed(0) + 'ms（原 3846ms）')

let mismatch = 0
let checked = 0
let skipped = 0
for (const p of mpEngine.productLib) {
  if (!p.ingredients) continue
  const r = mpEngine.analyze(p.ingredients, { name: p.name, price: p.price, species: p.species })
  // 不适用款（零食/处方粮）：analyze 返回 error（score=null），预存分也是 null，跳过比对
  if (r.error) { skipped++; continue }
  checked++
  if (r.score.total !== p.score || r.score.grade !== p.grade) {
    mismatch++
    if (mismatch <= 3) {
      console.log('  ⚠️ 预存分与实时分不一致:', p.name, '预存', p.score + p.grade, '实时', r.score.total + r.score.grade)
    }
  }
}
console.log('一致性抽查:', checked, '款（跳过不适用', skipped, '款）| 不一致', mismatch, '款', mismatch === 0 ? '✅ 完全一致' : '❌ 需要重新移植')

// 功能回归
const s = mpEngine.searchProducts('皇家', { species: '犬', sort: 'score', limit: 5 })
console.log('搜索皇家:', s.items.length, '款 | 首条', s.items[0] ? s.items[0].name + ' ' + s.items[0].score + s.items[0].grade : '无')
const sample = mpEngine.productLib.find((p) => p.name === '皇家 大型成犬 GR26')
if (sample) {
  const rr = mpEngine.analyze(sample.ingredients, { name: sample.name, price: sample.price, species: sample.species })
  console.log('原始用例回归（皇家 GR26）:', rr.score.total + rr.score.grade, '| 替代推荐', (rr.alternatives || []).length, '款')
}

// ── 5) 体积 ──
function dirSize(d) {
  let total = 0
  for (const f of fs.readdirSync(d, { withFileTypes: true })) {
    const p = path.join(d, f.name)
    total += f.isDirectory() ? dirSize(p) : fs.statSync(p).size
  }
  return total
}
console.log('工程体积:', (dirSize(path.join(ROOT, 'miniprogram')) / 1024).toFixed(0) + 'KB / 2048KB')
