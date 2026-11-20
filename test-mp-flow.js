// 单页结构全流程测试：模拟 App/Page/wx 运行时，跑真实页面逻辑
const path = require('path')

const ROOT = path.join(__dirname, 'miniprogram')

let pass = 0
let fail = 0
const failures = []
function check(name, cond, detail) {
  if (cond) {
    pass++
    console.log('✅ ' + name)
  } else {
    fail++
    failures.push(name + (detail ? ' | ' + detail : ''))
    console.log('❌ ' + name + (detail ? ' | ' + detail : ''))
  }
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

// ── wx API 模拟 ──
const calls = { toast: [], navigate: [], clipboard: [], modal: [], title: [], scroll: [] }
let appInst = null

global.wx = {
  showToast: (o) => calls.toast.push(o.title || ''),
  hideToast: () => {},
  showLoading: () => {},
  hideLoading: () => {},
  navigateTo: (o) => calls.navigate.push(o.url),
  reLaunch: (o) => calls.navigate.push('RELAUNCH:' + o.url),
  redirectTo: (o) => calls.navigate.push('REDIRECT:' + o.url),
  navigateBack: () => calls.navigate.push('BACK'),
  pageScrollTo: (o) => calls.scroll.push(o.selector || o.scrollTop || 0),
  setClipboardData: (o) => {
    calls.clipboard.push(o.data)
    o.success && o.success()
  },
  showModal: (o) => {
    calls.modal.push(o.title || '')
    o.success && o.success({ confirm: true })
  },
  setNavigationBarTitle: (o) => calls.title.push(o.title),
  showShareMenu: () => {},
  getStorageSync: () => null,
  setStorageSync: () => {},
  getSystemInfoSync: () => ({ platform: 'devtools', windowWidth: 375 })
}

global.App = (cfg) => {
  appInst = cfg
  if (typeof cfg.onLaunch === 'function') cfg.onLaunch.call(cfg)
}
global.getApp = () => appInst

let lastCfg = null
global.Page = (cfg) => {
  lastCfg = cfg
}
global.Component = (cfg) => {
  lastCfg = cfg
}

function instantiate(cfg) {
  const inst = Object.assign({}, cfg)
  inst.data = JSON.parse(JSON.stringify(cfg.data || {}))
  inst.setData = function (patch, cb) {
    Object.keys(patch).forEach((k) => {
      this.data[k] = patch[k]
    })
    if (cb) cb()
  }
  return inst
}

function loadPage(rel) {
  lastCfg = null
  const abs = path.join(ROOT, rel)
  delete require.cache[require.resolve(abs)]
  require(abs)
  if (!lastCfg) throw new Error('页面未调用 Page(): ' + rel)
  return instantiate(lastCfg)
}

function freshApp() {
  Object.keys(require.cache).forEach((k) => {
    if (k.includes('miniprogram')) delete require.cache[k]
  })
  appInst = null
  require(path.join(ROOT, 'app.js'))
}

;(async () => {
  console.log('══════ 1. 应用启动 ══════')
  freshApp()
  check('App 已初始化', !!appInst)
  check('globalData.result 初始为 null', appInst.globalData.result === null)

  console.log('\n══════ 2. 首页加载 ══════')
  const page = loadPage('pages/index/index.js')
  page.onLoad({})
  check('默认模式为「粘配料表」', page.data.mode === 'paste')
  check('品牌快捷入口已生成', page.data.brands.length > 0, '数量 ' + page.data.brands.length)
  check('产品库数量已注入', page.data.libCount > 300, String(page.data.libCount))
  check('初始不显示报告', page.data.showReport === false)
  page.onShow()
  check('onShow 不报错', true)

  console.log('\n══════ 3. 粘配料表 → 出分（用户报的核心问题）══════')
  calls.toast.length = 0
  page.onText({ detail: { value: '原料组成：鸭肉粉、鸡肉粉、大米、小麦、牛油、鸡油、谷朊粉、甜菜粕、小麦粉、宠物饲料复合调味料、大豆油、矿物质、鱼油、酿酒酵母细胞壁。添加剂组成：牛磺酸、维生素A、维生素E、果寡糖、丝兰粉' } })
  page.onPrice({ detail: { value: '20' } })
  page.onName({ detail: { value: '测试粮' } })
  page.doAnalyze()
  await sleep(150)
  check('点击分析后立即出结果（不跳页）', page.data.showReport === true, 'showReport=' + page.data.showReport)
  check('结果有总分', page.data.result && page.data.result.total > 0, page.data.result ? String(page.data.result.total) : '无 result')
  check('结果有等级', page.data.result && !!page.data.result.grade, page.data.result ? page.data.result.grade : '')
  check('结果有 5 个维度', page.data.result && page.data.result.dims.length === 5, page.data.result ? String(page.data.result.dims.length) : '')
  check('未报错 toast', calls.toast.length === 0, calls.toast.join(','))
  check('已滚动到报告位置', calls.scroll.length > 0, JSON.stringify(calls.scroll))
  const carried = page.data.result
  check('产品名已带入', carried.name === '测试粮', carried.name)
  check('价格已带入', carried.price === 20, String(carried.price))
  check('_raw 未进入 data', carried._raw === undefined)
  check('_raw 存在于实例（供复制）', !!page._raw)

  console.log('\n══════ 4. 报告 14 区块字段完整性 ══════')
  const blocks = [
    ['评分头卡', typeof carried.total === 'number' && !!carried.grade && !!carried.face],
    ['红线数组', Array.isArray(carried.redLines)],
    ['保证值（可能为空）', carried.guarantees === null || Array.isArray(carried.guarantees.items)],
    ['合规提示', Array.isArray(carried.compliance)],
    ['物种提示', Array.isArray(carried.speciesNotes)],
    ['解读建议', Array.isArray(carried.advice) && carried.advice.length > 0],
    ['五维加减分', carried.dims.every((d) => Array.isArray(d.plus) && Array.isArray(d.minus))],
    ['需留意成分', Array.isArray(carried.warnings)],
    ['优质成分', Array.isArray(carried.highlights)],
    ['替代推荐', Array.isArray(carried.alternatives)],
    ['未识别', Array.isArray(carried.unmatched) && typeof carried.unmatchedText === 'string'],
    ['已忽略计数', typeof carried.ignoredCount === 'number'],
    ['完整明细', Array.isArray(carried.allIngredients) && carried.allIngredients.length > 0],
    ['性价比提示字段', 'price' in carried]
  ]
  blocks.forEach(([n, okk]) => check('区块·' + n, okk))

  console.log('\n══════ 5. 复制报告 ══════')
  calls.clipboard.length = 0
  page.onCopyReport()
  await sleep(50)
  check('已写入剪贴板', calls.clipboard.length === 1)
  const rep = calls.clipboard[0] || ''
  check('报告长度合理', rep.length > 200, rep.length + ' 字')
  check('含数据来源段', /数据来源/.test(rep))
  check('含免责声明', /仅供参考|兽医/.test(rep))

  console.log('\n══════ 6. 分享 ══════')
  const share = page.onShareAppMessage()
  check('分享标题带分数', /\d+\s*分/.test(share.title), share.title)
  check('分享路径带产品名', share.path.indexOf('product=') >= 0, share.path)

  console.log('\n══════ 7. 重置 ══════')
  page.onResetReport()
  check('重置后隐藏报告', page.data.showReport === false)
  check('重置后清空输入', page.data.text === '' && page.data.price === '')

  console.log('\n══════ 8. 搜索流程 ══════')
  const p2 = loadPage('pages/index/index.js')
  p2.onLoad({})
  p2.setMode({ currentTarget: { dataset: { m: 'search' } } })
  check('切换到搜索模式', p2.data.mode === 'search')
  p2.onInput({ detail: { value: '皇家' } })
  await sleep(420)
  check('搜索有结果', p2.data.results.length > 0, '数量 ' + p2.data.results.length)
  check('进入搜索态', p2.data.searched === true)

  p2.pickResult({ currentTarget: { dataset: { idx: 0 } } })
  await sleep(120)
  check('点结果后直接出报告', p2.data.showReport === true)
  check('点结果后有分数', p2.data.result.total > 0, String(p2.data.result.total))
  check('最近查询已记录', (appInst.globalData.recent || []).length > 0)

  console.log('\n══════ 9. 物种切换与筛选 ══════')
  p2.setSpecies({ currentTarget: { dataset: { s: '猫' } } })
  await sleep(420)
  check('切换猫粮后重新搜索', p2.data.species === '猫')
  check('猫粮结果均为猫', p2.data.results.every((x) => x.species === '猫'), p2.data.results.map((x) => x.species).join(','))

  // 筛选器（对齐 H5 的 f-price / f-grade）
  const p2b = loadPage('pages/index/index.js')
  p2b.onLoad({})
  p2b.setMode({ currentTarget: { dataset: { m: 'search' } } })
  p2b.setData({ keyword: '皇家' })
  p2b.doSearch()
  await sleep(250)
  const tAll = p2b.data.total
  check('无筛选基准结果', tAll > 0, String(tAll))

  p2b.setData({ gradeIdx: 4 }) // D 级
  p2b.doSearch()
  await sleep(250)
  check('等级筛选生效（全部为 D）', p2b.data.results.every((x) => x.grade === 'D'), p2b.data.results.map((x) => x.grade).join(','))
  check('等级筛选后不混入另一物种', p2b.data.results.every((x) => x.species === '犬'), p2b.data.results.map((x) => x.species).join(','))

  p2b.setData({ gradeIdx: 0, priceIdx: 2 }) // 全部等级 + ¥10-30
  p2b.doSearch()
  await sleep(250)
  check(
    '价位筛选生效（10-30）',
    p2b.data.results.every((x) => x.price != null && x.price >= 10 && x.price <= 30),
    p2b.data.results.map((x) => x.price).join(',')
  )

  p2b.setData({ priceIdx: 0 })
  p2b.doSearch()
  await sleep(250)
  check('清空筛选后恢复', p2b.data.total === tAll, p2b.data.total + ' vs ' + tAll)

  console.log('\n══════ 10. 分享回跳 ══════')
  const analysis0 = require(path.join(ROOT, 'lib/analysis.js'))
  // 10.1 库内产品：应直接出同款报告
  const libName = analysis0.engine.productLib.filter((p) => p.ingredients)[0].name
  const p3 = loadPage('pages/index/index.js')
  p3.onLoad({ product: encodeURIComponent(libName) })
  await sleep(420)
  check(
    '库内产品回跳后自动出报告',
    p3.data.showReport === true && p3.data.result.total > 0,
    JSON.stringify({ show: p3.data.showReport, total: p3.data.result && p3.data.result.total })
  )
  // 10.2 库外名字（粘贴模式分享）：应给提示而不是空白
  calls.toast.length = 0
  const p3b = loadPage('pages/index/index.js')
  p3b.onLoad({ product: encodeURIComponent('我家露露的粮') })
  await sleep(420)
  check('库外产品给出提示（不空白）', calls.toast.length > 0 && p3b.data.mode === 'search', calls.toast.join(','))

  console.log('\n══════ 11. 边界与异常 ══════')
  calls.toast.length = 0
  const p4 = loadPage('pages/index/index.js')
  p4.onLoad({})
  p4.onText({ detail: { value: '鸡肉' } })
  p4.doAnalyze()
  check('过短文本被拦截', calls.toast.length > 0, calls.toast.join(','))

  const p5 = loadPage('pages/index/index.js')
  p5.onLoad({})
  p5.onText({ detail: { value: '今天天气不错，我带狗出去玩了，它很开心，跑了很久也不累，回家就睡了' } })
  p5.doAnalyze()
  await sleep(150)
  check(
    '非配料表能出提示（不显示分数）',
    p5.data.showReport === true && p5.data.result.showScore === false,
    JSON.stringify({ show: p5.data.showReport, showScore: p5.data.result && p5.data.result.showScore })
  )

  calls.toast.length = 0
  const p6 = loadPage('pages/index/index.js')
  p6.onLoad({})
  p6.setMode({ currentTarget: { dataset: { m: 'search' } } })
  p6.setData({ keyword: '   ' })
  p6.doSearch()
  check('空关键词给出提示', calls.toast.length > 0, calls.toast.join(','))

  p6.setData({ keyword: 'zzz不存在的牌子zzz' })
  p6.doSearch()
  await sleep(120)
  check('搜不到时 total=0', p6.data.total === 0, String(p6.data.total))

  console.log('\n══════ 12. 误导防护（回归）══════')
  const analysis = require(path.join(ROOT, 'lib/analysis.js'))
  const lowCov = analysis.analyzeText('鲜鸡肉、鸡肉粉、糙米、玉米、鸡油、神秘成分甲、神秘成分乙、神秘成分丙、神秘成分丁', '犬')
  check('低覆盖可靠性为 unusable', lowCov.reliability === 'unusable', lowCov.reliability)
  check('unusable 时不展示分数', lowCov.showScore === false, 'showScore=' + lowCov.showScore + ' total=' + lowCov.total)
  check('unusable 时文案提识别质量', /识别|质量|未出分/.test(lowCov.gradeLabel), lowCov.gradeLabel)

  const prose = analysis.analyzeText('今天天气不错，我带着狗出去散步，它跑得很开心，回家吃了饭就睡了，明天还要上班', '犬')
  check('散文被判非配料表', prose.notIngredients === true)
  check('非配料表不展示分数', prose.showScore === false)
  check('非配料表文案正确', /不像配料表/.test(prose.gradeLabel), prose.gradeLabel)

  const okOne = analysis.analyzeText('鲜鸡肉、鸡肉粉、糙米、玉米、鸡油、鱼油、维生素E、牛磺酸', '犬', 20)
  check('正常款 showScore=true', okOne.showScore === true)
  check('用户填价文案正确', okOne.priceSourceText === '你填写的价格', String(okOne.priceSourceText))

  console.log('\n══════ 13. 性能 ══════')
  const t0 = Date.now()
  for (let i = 0; i < 10; i++) analysis.engine.analyze('鲜鸡肉、鸡肉粉、糙米、玉米', { species: '犬' })
  const tA = (Date.now() - t0) / 10
  const t1 = Date.now()
  for (let i = 0; i < 10; i++) analysis.engine.searchProducts('皇家', { species: '犬', limit: 20 })
  const tS = (Date.now() - t1) / 10
  check('分析 < 150ms', tA < 150, tA.toFixed(1) + 'ms')
  check('搜索 < 50ms', tS < 50, tS.toFixed(1) + 'ms')

  console.log('\n══════ 14. WXML 静态规则 ══════')
  const fs = require('fs')
  const wxmls = ['pages/index/index.wxml']
  for (const f of wxmls) {
    const src = fs.readFileSync(path.join(ROOT, f), 'utf8')
    const badKey = /wx:key="index"/.test(src)
    check(f + ' 无非法 wx:key="index"', !badKey, badKey ? '应改为 *this 或数据字段名' : '')
    check(f + ' 无 undefined 比较', !/=+\s*undefined/.test(src))
    // 复制报告按钮必须唯一（曾出现上下两个）
    const copyBtns = (src.match(/bindtap="onCopyReport"/g) || []).length
    check('复制报告按钮只有 1 个', copyBtns === 1, '实际 ' + copyBtns + ' 个')
    // 返回入口：状态条链接 + 底部按钮
    const resetBtns = (src.match(/bindtap="onResetReport"/g) || []).length
    check('返回入口存在且不冗余（≤2）', resetBtns >= 1 && resetBtns <= 2, '实际 ' + resetBtns + ' 个')
  }

  console.log('\n══════ 15. 缺 API 环境回归（模拟 WorkBuddy 预览器）══════')
  // 预览器实测缺 wx.showLoading，直接调用会抛 "is not a function" 中断整个方法
  delete global.wx.showLoading
  delete global.wx.hideLoading
  delete global.wx.pageScrollTo
  delete global.wx.setClipboardData
  const p7 = loadPage('pages/index/index.js')
  p7.onLoad({})
  p7.setMode({ currentTarget: { dataset: { m: 'search' } } })
  p7.setData({ keyword: '皇家' })
  p7.doSearch()
  await sleep(300)
  check('缺 API 时搜索仍可用', p7.data.results.length > 0, '结果 ' + p7.data.results.length)
  p7.pickResult({ currentTarget: { dataset: { idx: 0 } } })
  await sleep(200)
  check(
    '缺 showLoading 时点产品仍能出报告（核心回归）',
    p7.data.showReport === true && p7.data.result && p7.data.result.total > 0,
    JSON.stringify({ show: p7.data.showReport, total: p7.data.result && p7.data.result.total })
  )
  // 缺 setClipboardData 时点复制不能崩，且要展开全文兜底
  p7.onCopyReport()
  check(
    '缺剪贴板时展开全文兜底',
    p7.data.showReportText === true && (p7.data.reportText || '').length > 200,
    'showReportText=' + p7.data.showReportText + ' len=' + (p7.data.reportText || '').length
  )
  check('兜底全文含数据来源段', /数据来源/.test(p7.data.reportText || ''))
  p7.closeReportText()
  check('关闭兜底层', p7.data.showReportText === false)

  console.log('\n══════ 结果 ══════')
  console.log('通过 ' + pass + ' / 失败 ' + fail)
  if (fail) {
    console.log('\n失败明细:')
    failures.forEach((x) => console.log('  - ' + x))
    process.exit(1)
  }
})().catch((e) => {
  console.error('测试器异常:', e)
  process.exit(1)
})
