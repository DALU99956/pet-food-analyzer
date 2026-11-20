const app = getApp()
const analysis = require('../../lib/analysis.js')
const { safe, has } = require('../../lib/wx-safe.js')
const engine = analysis.engine

Page({
  data: {
    mode: 'paste', // paste | search（默认粘配料表，与 H5 一致）
    species: '犬',
    // 粘贴面板
    text: '',
    productName: '',
    price: '',
    // 搜索面板
    keyword: '',
    results: [],
    total: 0,
    searched: false,
    brands: [],
    libCount: 0,
    // 搜索筛选（对齐 H5 的 f-price / f-grade）
    priceOptions: ['全部价位', '¥10 以下', '¥10-30', '¥30-60', '¥60 以上'],
    gradeOptions: ['全部等级', 'A 级（高分优选）', 'B 级', 'C 级', 'D 级（偏低）', 'F 级（不建议）'],
    priceIdx: 0,
    gradeIdx: 0,
    // 通用
    loading: false,
    recent: [],
    // 结果（内联渲染）
    result: null,
    showReport: false,
    showAll: false,
    // 复制兜底：剪贴板不可用时，展开全文让用户长按复制
    showReportText: false,
    reportText: ''
  },

  onLoad(options) {
    let brands = []
    try {
      brands = engine
        .listBrands('犬')
        .slice(0, 10)
        .map(function (b) {
          return { brand: b.brand.replace(/^法国/, '') }
        })
    } catch (e) {
      brands = [{ brand: '皇家' }]
    }
    const seen = {}
    brands = brands.filter(function (x) {
      if (seen[x.brand]) return false
      seen[x.brand] = 1
      return true
    })

    this.setData({
      brands: brands.slice(0, 8),
      libCount: (engine.productLib || []).length
    })

    // 分享卡片回跳：带 product 参数直接出同款报告
    if (options && options.product) {
      // 小程序 onLoad 的 query 通常已自动解码；只有在仍含 %XX 时才再解一次，
      // 否则产品名里带 % 会抛 URIError 导致整页白屏
      let name = String(options.product)
      try {
        if (/%[0-9A-Fa-f]{2}/.test(name)) name = decodeURIComponent(name)
      } catch (e) {
        /* 解码失败就用原值，不阻断 */
      }
      this.setData({ keyword: name, mode: 'search' })
      setTimeout(() => this.openByName(name), 260)
    }
  },

  onShow() {
    this.setData({ recent: app.globalData.recent || [] })
  },

  // ── 模式 / 物种 ──
  setMode(e) {
    const m = e.currentTarget.dataset.m
    if (m === this.data.mode) return
    this.setData({ mode: m, loading: false })
  },

  setSpecies(e) {
    const s = e.currentTarget.dataset.s
    this.setData({ species: s }, () => {
      if (this.data.mode === 'search' && this.data.keyword) this.doSearch()
    })
  },

  // ── 粘配料表 ──
  onText(e) {
    const v = e.detail.value
    this.setData({ text: v })
    // 触到上限时提醒（超出部分会被截断，导致配料表不完整）
    if (v && v.length >= 3000 && !this._lenWarned) {
      this._lenWarned = true
      safe('showToast', { title: '已到 3000 字上限，后面的内容可能没粘进来', icon: 'none', duration: 3000 })
    }
  },
  onName(e) {
    this.setData({ productName: e.detail.value })
  },
  onPrice(e) {
    this.setData({ price: e.detail.value })
  },

  tipOcr() {
    safe('showModal', {
      title: '拍照识别暂未开放',
      content: '小程序版暂不支持拍照识别。更准的做法：在微信里长按配料表图片 → 提取文字，复制后粘贴到输入框。',
      showCancel: false,
      confirmText: '知道了'
    })
  },

  // 统一的结果渲染入口（内联，不跳页）
  _render(r) {
    try {
      const shaped = analysis.shape(r, null)
      this._raw = r
      const view = {}
      Object.keys(shaped).forEach((k) => {
        if (k !== '_raw') view[k] = shaped[k]
      })
      view.unmatchedText = (shaped.unmatched || []).join('、')

      if (shaped.showScore) {
        app.pushRecent({
          name: shaped.name,
          species: shaped.species,
          score: shaped.total,
          grade: shaped.grade
        })
        app.globalData.result = shaped
      }

      this.setData({ result: view, showReport: true, loading: false }, () => {
        // 输入区已收起，报告就在首屏；滚动只是锦上添花
        safe('pageScrollTo', { scrollTop: 0, duration: 200 })
      })
    } catch (e) {
      console.error('[render error]', e)
      this.setData({ loading: false })
      safe('showModal', {
        title: '出结果时出错',
        content: String((e && e.message) || e),
        showCancel: false
      })
    }
  },

  doAnalyze() {
    const text = (this.data.text || '').trim()
    if (text.length < 10) {
      safe('showToast', { title: '请先粘贴配料表', icon: 'none' })
      return
    }
    const priceRaw = parseFloat(this.data.price)
    const price = isNaN(priceRaw) ? null : priceRaw
    const name = (this.data.productName || '').trim() || null

    this.setData({ loading: true })
    setTimeout(() => {
      try {
        const r = engine.analyze(text, {
          species: this.data.species,
          price: price,
          name: name
        })
        this._render(r)
      } catch (err) {
        this.setData({ loading: false })
        safe('showModal', {
          title: '分析失败',
          content: String((err && err.message) || err),
          showCancel: false
        })
      }
    }, 30)
  },

  // ── 搜产品 ──
  onInput(e) {
    const v = e.detail.value
    this.setData({ keyword: v })
    clearTimeout(this._t)
    this._t = setTimeout(() => {
      if (v.trim()) this.doSearch()
      else this.setData({ searched: false, results: [], total: 0 })
    }, 260)
  },

  doSearch() {
    const kw = (this.data.keyword || '').trim()
    if (!kw) {
      safe('showToast', { title: '先输入品牌或产品名', icon: 'none' })
      return
    }
    const seq = (this._seq = (this._seq || 0) + 1)
    this.setData({ loading: true })
    setTimeout(() => {
      if (seq !== this._seq) return
      try {
        // 与 H5 的 doSearch 参数保持一致：价位区间 + 等级 + limit 60
        const opts = { species: this.data.species, sort: 'score', limit: 60 }
        const pr = this._priceRange()
        if (pr) {
          opts.priceMin = pr[0]
          opts.priceMax = pr[1]
        }
        const g = this._grade()
        if (g) opts.grade = g

        const res = engine.searchProducts(kw, opts)
        if (seq !== this._seq) return
        this.setData({
          results: res.items || [],
          total: res.total || 0,
          searched: true,
          loading: false
        })
        if (res.speciesNote) {
          safe('showToast', { title: res.speciesNote, icon: 'none', duration: 2200 })
        }
      } catch (err) {
        if (seq !== this._seq) return
        this.setData({ loading: false })
        safe('showModal', {
          title: '查询出错',
          content: String((err && err.message) || err),
          showCancel: false
        })
      }
    }, 30)
  },

  pickBrand(e) {
    this.setData({ keyword: e.currentTarget.dataset.b }, () => this.doSearch())
  },

  // 价位筛选（索引 → priceMin/priceMax）
  onPriceFilter(e) {
    this.setData({ priceIdx: Number(e.detail.value) }, () => this.doSearch())
  },

  // 等级筛选
  onGradeFilter(e) {
    this.setData({ gradeIdx: Number(e.detail.value) }, () => this.doSearch())
  },

  // 价位区间表（与 H5 一致：0-10 / 10-30 / 30-60 / 60+）
  _priceRange() {
    const map = {
      0: null,
      1: [0, 10],
      2: [10, 30],
      3: [30, 60],
      4: [60, 99999]
    }
    return map[this.data.priceIdx] || null
  },

  _grade() {
    return ['', 'A', 'B', 'C', 'D', 'F'][this.data.gradeIdx] || ''
  },

  pickResult(e) {
    const item = this.data.results[e.currentTarget.dataset.idx]
    if (!item) return
    const full = engine.productLib.filter(function (p) {
      return p.name === item.name
    })[0]
    if (!full || !full.ingredients) {
      safe('showModal', {
        title: '这款暂无完整配料表',
        content: '产品：' + item.name,
        showCancel: false
      })
      return
    }
    // 不用 wx.showLoading（部分环境未实现），改用页面 loading 状态
    this.setData({ loading: true })
    setTimeout(() => {
      try {
        const r = engine.analyze(full.ingredients, {
          name: full.name,
          price: full.price,
          species: full.species
        })
        this._render(r)
      } catch (err) {
        console.error('[pickResult]', err)
        this.setData({ loading: false })
        safe('showModal', {
          title: '分析失败',
          content: String((err && err.message) || err),
          showCancel: false
        })
      }
    }, 30)
  },

  pickRecent(e) {
    this.openByName(e.currentTarget.dataset.name)
  },

  openByName(name) {
    const full = engine.productLib.filter(function (p) {
      return p.name === name
    })[0]
    if (!full || !full.ingredients) {
      // 兜底：库里没有这款（例如对方分享的是自己粘贴分析的结果）
      this.setData({ mode: 'search', keyword: name }, () => {
        this.doSearch()
        safe('showToast', {
          title: '产品库里没有这款，请粘贴配料表查',
          icon: 'none',
          duration: 2500
        })
      })
      return
    }
    try {
      const r = engine.analyze(full.ingredients, {
        name: full.name,
        price: full.price,
        species: full.species
      })
      this._render(r)
    } catch (e) {
      this.setData({ mode: 'search' }, () => this.doSearch())
    }
  },

  // ── 报告操作 ──
  onCopyReport() {
    const d = this.data.result
    if (!d || !d.showScore) {
      safe('showToast', { title: '先修正配料表再复制', icon: 'none' })
      return
    }
    let text = ''
    try {
      text = this._raw ? engine.buildReportText(this._raw) : ''
    } catch (e) {
      text = ''
    }
    if (!text) {
      safe('showToast', { title: '报告生成失败', icon: 'none' })
      return
    }

    // 环境没有剪贴板 API（如部分预览器）：直接展开全文，让用户长按复制
    if (!has('setClipboardData')) {
      this.setData({ reportText: text, showReportText: true })
      safe('showToast', { title: '请长按下方文字全选复制', icon: 'none', duration: 2500 })
      return
    }

    let handled = false
    const fallback = () => {
      if (handled) return
      handled = true
      this.setData({ reportText: text, showReportText: true })
      safe('showToast', { title: '请长按下方文字全选复制', icon: 'none', duration: 2500 })
    }

    safe('setClipboardData', {
      data: text,
      success: () => {
        if (handled) return
        handled = true
        safe('showToast', { title: '已复制，去微信粘贴', icon: 'success' })
      },
      fail: fallback
    })

    // 有些环境既不回调 success 也不回调 fail（静默失败），超时后走兜底，避免用户毫无反馈
    setTimeout(fallback, 1200)
  },

  closeReportText() {
    this.setData({ showReportText: false })
  },

  onResetReport() {
    this.setData({
      showReport: false,
      result: null,
      showAll: false,
      text: '',
      productName: '',
      price: ''
    })
    this._lenWarned = false
    safe('pageScrollTo', { scrollTop: 0, duration: 200 })
  },

  // 完整成分明细折叠/展开（50 项全展开会让页面太长）
  toggleAll() {
    this.setData({ showAll: !this.data.showAll })
  },

  onShareAppMessage() {
    const d = this.data.result
    if (d && d.showScore) {
      return {
        title: d.total + ' 分（' + d.grade + '级）· ' + d.name,
        path: '/pages/index/index?product=' + encodeURIComponent(d.name || '')
      }
    }
    return {
      title: '宠物成分分析 · 粘贴配料表，秒懂你家口粮',
      path: '/pages/index/index'
    }
  }
})
