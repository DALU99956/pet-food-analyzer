// wx API 安全调用层
// 背景：WorkBuddy 预览器等环境只实现了部分 wx API（例如缺 wx.showLoading），
//       直接调用会抛 "wx.showLoading is not a function"，导致整个方法中断、
//       界面毫无反应。所有 wx 调用统一走这里，缺 API 时静默降级。
//
// 用法：safe('showToast', { title: 'x', icon: 'none' })     // 单参数（对象）
//       safe('setStorageSync', 'key', value)               // 多参数
function safe(name) {
  try {
    if (typeof wx !== 'undefined' && wx && typeof wx[name] === 'function') {
      const args = Array.prototype.slice.call(arguments, 1)
      return wx[name].apply(wx, args)
    }
  } catch (e) {
    // 静默：交互反馈已在页面 data（loading 等）里给出，不因一个 API 缺失而中断流程
    if (typeof console !== 'undefined' && console.warn) {
      console.warn('[wx-safe] ' + name + ' 调用失败：', e && e.message)
    }
  }
  return undefined
}

// 判断某个 API 是否存在
function has(name) {
  try {
    return typeof wx !== 'undefined' && wx && typeof wx[name] === 'function'
  } catch (e) {
    return false
  }
}

module.exports = { safe, has }
