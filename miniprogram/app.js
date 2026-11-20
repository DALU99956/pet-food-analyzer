// 全局数据：最近查询（wx API 走安全层，缺 API 时不崩）
const { safe } = require('./lib/wx-safe.js')

App({
  globalData: {
    // 待分析的结果对象（页面间共享）
    result: null,
    // 最近查询（最多 10 条）
    recent: []
  },

  onLaunch() {
    const recent = safe('getStorageSync', 'recentQueries')
    if (Array.isArray(recent)) this.globalData.recent = recent
  },

  // 记录一次查询（产品名 + 分数）
  pushRecent(item) {
    if (!item || !item.name) return
    const list = this.globalData.recent.filter((x) => x.name !== item.name)
    list.unshift(item)
    this.globalData.recent = list.slice(0, 10)
    safe('setStorageSync', 'recentQueries', this.globalData.recent)
  }
})
