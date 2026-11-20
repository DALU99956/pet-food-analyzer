// 扣分解释 + 解读建议（从 build-mobile.js 移植，保证与 H5 版输出一致）
const MINUS_EXPLAIN = [
  [/未识别/, '成分库暂未收录这个名称，不代表有害，建议对照包装原文核对'],
  [/BHA|BHT/, 'IARC 2B 类合成抗氧化剂，安全性有争议，高端粮普遍改用天然防腐'],
  [/动物水解物/, '水解蛋白是风味/诱食成分，标签应标「复合调味料」；属标注问题，不是安全问题'],
  [/诱食剂|口味增强/, '靠风味物质刺激食欲，可能掩盖原料品质不足'],
  [/肉骨粉|来源未标|不标来源/, '未写清具体动物种类，属「标注透明度」问题；不代表原料有害'],
  [/植物蛋白填充/, '用廉价植物蛋白拉高标称蛋白，吸收率远低于动物蛋白'],
  [/玉米|小麦|谷物/, '谷物碳水营养密度低，长期大量易肥胖'],
  [/碳水占比/, '碳水偏高说明肉含量被稀释'],
  [/蔗糖/, '纯热量无营养，宠物粮无添加必要'],
  [/卡拉胶/, '可能刺激肠道黏膜，敏感个体建议避开'],
  [/乙氧基喹啉/, '欧盟已禁用防腐剂，安全性存在争议'],
  [/亚硝酸钠|禁用成分/, '法规禁用成分，一票否决级别'],
  [/丙二醇/, 'FDA 禁止用于猫粮；犬粮中允许使用但长期安全性有争议'],
  [/未标加工方式/, '标签规定要求标注加工方式与动物种类（如「鲜鸡肉」而非「鸡肉」），未标注属于标签违规'],
  [/低于国标/, '保证值未达到对应阶段国标最低要求，营养价值不达标'],
  [/牛磺酸/, '猫无法自体合成牛磺酸，缺乏可致心肌病和视力退化']
]

const DIM_ORDER = ['protein', 'carb', 'additive', 'transparency', 'functional']

function explainMinus(m) {
  for (let i = 0; i < MINUS_EXPLAIN.length; i++) {
    if (MINUS_EXPLAIN[i][0].test(m)) return MINUS_EXPLAIN[i][1]
  }
  return null
}

// r = 引擎原始 analyze 结果
function buildAdvice(r) {
  const tips = []
  const g = r.score.grade
  if (g === 'A') tips.push('👍 配方整体优秀，成分透明度高，可以作为主粮放心候选。')
  else if (g === 'B') tips.push('🙂 配方良好，个别成分有优化空间，可以结合价格和自家宠物适应情况考虑。')
  else if (g === 'C') tips.push('🤔 配方一般，存在多处扣分项。正在喂也不用恐慌，下次换粮时建议对比同价位高分产品。')
  else if (g === 'D') tips.push('😟 配方较差，不建议长期单一饲喂，可逐步过渡换粮（7 天换粮法）。')
  else tips.push('⛔ 配方存在严重问题（禁用成分或必需营养缺失），不建议购买/继续饲喂。')

  const minus = []
  DIM_ORDER.forEach((k) => {
    const v = (r.score.dims || {})[k] || {}
    ;(v.minus || []).forEach((m) => minus.push(m))
  })
  minus.slice(0, 4).forEach((m) => {
    const ex = explainMinus(m)
    tips.push('• ' + m + (ex ? ' —— ' + ex : ''))
  })

  const un = (r.ingredients && r.ingredients.unmatched) || []
  if (un.length >= 5) tips.push('有 ' + un.length + ' 项成分未被成分库收录（多为新名词或写法差异），不参与评分，结果可能略有偏差。')
  if (r.coverageNote) tips.push('⚠️ ' + r.coverageNote + '。')
  return tips
}

module.exports = { explainMinus, buildAdvice, MINUS_EXPLAIN }
