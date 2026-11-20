// 业务封装层：引擎单例 + 结果整形（字段对齐 H5 版所有区块）
const factory = require('./engine.js')
const dict = require('./dict.js')
const advice = require('./advice.js')

// skipRecalc：跳过启动时的 339 款全量重算（Node 上 3.8s，小程序低端机更久）
// 改用 PRODUCT_LIB 里预存的 score/grade/reliability（由 port-to-miniprogram.js 写入）
// 用户实际查看某一款时仍会实时 analyze，分数准确
const engine = factory.createEngine(dict, { skipRecalc: true })

const FACE = { A: '😄', B: '😊', C: '😐', D: '😟', F: '😢' }
const DIM_LABEL = {
  protein: '蛋白',
  carb: '碳水',
  additive: '添加剂',
  transparency: '透明度',
  functional: '功能性'
}
const DIM_ORDER = ['protein', 'carb', 'additive', 'transparency', 'functional']

// 把引擎原始结果整形为页面可直接渲染的结构（与 H5 render() 的字段一一对应）
function shape(result, product) {
  const sc = result.score || {}
  const dims = sc.dims || {}
  const meta = result.meta || {}
  const ing = result.ingredients || {}

  const unusable = result.reliability === 'unusable'
  const notIng = !!result.notIngredients
  const showScore = !unusable && !notIng

  // 五维：保留 plus / minus 全量（H5 每项都展示）
  const dimList = DIM_ORDER.map(function (k) {
    const v = dims[k] || { score: 0, max: 1, plus: [], minus: [] }
    const pct = Math.max(0, Math.min(100, Math.round((v.score / v.max) * 100)))
    return {
      key: k,
      label: DIM_LABEL[k],
      score: v.score,
      max: v.max,
      pct: pct,
      plus: (v.plus || []).filter(Boolean),
      minus: (v.minus || []).filter(Boolean),
      fillClass: pct >= 80 ? 'fill-green' : pct >= 50 ? 'fill-yellow' : 'fill-red'
    }
  })

  const price = meta.priceHint != null ? meta.priceHint : null
  const priceSource = meta.priceSource || null
  const priceSourceDetail = meta.priceSourceDetail || null

  let priceSourceText = null
  if (price != null) {
    if (priceSource === 'library' && priceSourceDetail) priceSourceText = priceSourceDetail
    else if (priceSource === 'text') priceSourceText = '从你粘贴的文本中识别'
    else if (priceSource === 'user') priceSourceText = '你填写的价格'
    else priceSourceText = '来源待补'
  }

  // 保证值对照（可能为空）
  const g = result.guarantees
  const guarantees =
    g && g.items && g.items.length
      ? {
          standardRef: g.standardRef || '',
          stageLabel: g.stageLabel || '',
          stageAssumed: !!g.stageAssumed,
          items: g.items.map(function (it) {
            return {
              name: it.name,
              value: (it.op || '') + it.value + '%',
              standard: it.standard || '—',
              status: it.status,
              statusText: it.status === 'pass' ? '✓ 达标' : it.status === 'fail' ? '✗ 未达标' : '仅展示'
            }
          })
        }
      : null

  // 合规问题（只取 status=issue）
  const compliance = (result.compliance || [])
    .filter(function (c) {
      return c.status === 'issue'
    })
    .map(function (c) {
      return { rule: c.rule, detail: c.detail }
    })

  return {
    name: meta.product || meta.detectedName || (product && product.name) || '未命名产品',
    species: meta.species || '犬',
    total: sc.total,
    grade: sc.grade,
    face: FACE[sc.grade] || '😐',
    showScore: showScore,
    gradeLabel: (function () {
      if (notIng) return '这段文字不像配料表'
      if (unusable) return '识别质量过低，未出分'
      return sc.gradeLabel || ''
    })(),
    trafficLight: sc.trafficLight || '',
    trafficLabel: sc.trafficLabel || '',
    coverage: meta.coverage || 0,
    matched: ing.matched || 0,
    totalIng: ing.total || 0,
    dims: dimList,
    // 红线
    redLines: (result.redLines || []).map(function (r) {
      return { rule: r.rule, detail: r.detail }
    }),
    // 保证值 / 合规 / 物种提示 / 建议
    guarantees: guarantees,
    compliance: compliance,
    speciesNotes: result.speciesNotes || [],
    advice: showScore ? advice.buildAdvice(result) : [],
    // 需留意 / 优质成分
    warnings: (result.warnings || []).map(function (w) {
      return { name: w.name, reason: w.reason }
    }),
    highlights: (result.highlights || []).map(function (h) {
      return { name: h.name, note: h.note }
    }),
    // 同价位替代
    alternatives: (result.alternatives || []).map(function (a) {
      return { name: a.name, score: a.score, grade: a.grade, price: a.price, diff: a.diff, note: a.note || '' }
    }),
    altNote: (result.alternatives && result.alternatives[0] && result.alternatives[0].note) || '',
    // 完整成分明细（过滤掉已被忽略的营销词，减少 setData 体积）
    allIngredients: (ing.all || [])
      .filter(function (x) {
        return !x.ignored
      })
      .map(function (x) {
        return {
          name: x.name + (x.pct != null ? ' ' + x.pct + '%' : ''),
          risk: x.matched ? x.risk || 'safe' : 'unknown'
        }
      }),
    unmatched: ing.unmatched || [],
    // WXML 里不能对数组做 join，统一在数据层拼好（不要依赖页面临时补，否则其他地方拿到 undefined）
    unmatchedText: (ing.unmatched || []).join('、'),
    ignoredCount: (ing.ignored || []).length,
    coverageNote: result.coverageNote || '',
    // 价格与来源
    price: price,
    priceSource: priceSource,
    priceSourceDetail: priceSourceDetail,
    priceSourceText: priceSourceText,
    ingredientSource: meta.ingredientSource || { type: 'user' },
    // 状态
    reliability: result.reliability || 'ok',
    reliabilityNote: result.reliabilityNote || '',
    disclaimer: result.disclaimer || '',
    notIngredients: notIng,
    _raw: result
  }
}

function analyzeProduct(product, priceOverride) {
  const price = priceOverride != null ? priceOverride : product.price
  const r = engine.analyze(product.ingredients, {
    name: product.name,
    price: price,
    species: product.species
  })
  return shape(r, product)
}

function analyzeText(text, species, price) {
  const r = engine.analyze(text, { species: species || '犬', price: price })
  return shape(r, null)
}

module.exports = {
  engine: engine,
  shape: shape,
  analyzeProduct: analyzeProduct,
  analyzeText: analyzeText,
  buildReport: function (shaped) {
    return engine.buildReportText(shaped && shaped._raw ? shaped._raw : shaped)
  }
}
