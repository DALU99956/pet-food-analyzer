# 架构说明（handoff）

> 标注约定：〔确认〕=已从代码确认；〔推断〕=根据代码推断；〔缺失〕=未找到

## 技术栈

| 层 | 技术 | 状态 |
|---|---|---|
| 语言 | JavaScript（Node.js ≥18，CommonJS） | 〔确认〕package.json `"type":"commonjs"`，用内置 fetch/node:http |
| 前端（Web） | 原生 HTML/CSS/JS 单文件（无框架、无构建工具） | 〔确认〕demo/index.html、mobile.html 由 build-mobile.js 字符串拼接生成 |
| 前端（小程序） | 微信原生（WXML/WXSS/JS），无 npm 依赖 | 〔确认〕miniprogram/ |
| 后端 | Node 内置 `http` 模块手写路由（无 Express/Koa） | 〔确认〕server.js 282 行 |
| 数据库 | **无**。全部数据为 JSON 文件 + 引擎内嵌常量 | 〔确认〕未找到任何 DB 连接 |
| 模型/AI API | **无外部 LLM/付费 API 调用**。OCR 用本地 tesseract.js | 〔确认〕全项目 grep 无 API key/token |
| 部署 | ① 本地 `node server.js`（端口 3000）② H5 单文件静态托管 ③ 微信小程序 | 〔确认〕 |
| 依赖管理 | npm，仅 2 个运行依赖：tesseract.js ^7、puppeteer-core ^25（仅测试） | 〔确认〕 |

## 架构图（文字版）

```
┌──────────────┐   ┌──────────────┐   ┌──────────────────┐
│ CLI (cli.js) │   │ Web Demo     │   │ 微信小程序        │
└──────┬───────┘   │ demo/*.html  │   │ miniprogram/     │
       │           └──────┬───────┘   └────────┬─────────┘
       │                  │ fetch 字典         │ require lib/engine.js
       ▼                  ▼                    ▼
┌─────────────────────────────────────────────────────────┐
│           engine.js  v2.4（同构 UMD 核心模块）             │
│  createEngine(dict, {skipRecalc}) → { analyze,           │
│    searchProducts, listBrands, buildReportText,          │
│    toSimplified, productLib }                            │
└───────┬─────────────────────────┬───────────────────────┘
        │ require                 │ 内嵌 PRODUCT_LIB 339 款
        ▼                         ▼
┌─────────────────────┐  ┌─────────────────────────────┐
│ data/               │  │ engine.js 内嵌常量            │
│ ingredient_dict.json│  │ PRODUCT_LIB（配方+价格+来源） │
│ v1.23.9 · 369 成分  │  │ GUAR 营养标准（国标值）       │
└─────────────────────┘  └─────────────────────────────┘

┌──────────────┐
│ server.js    │  REST API：/analyze /analyze/batch /ocr
│ (node:http)  │           /ingredient/:id /dict/stats /products /health
└──────┬───────┘
       └──► ocr.js（tesseract.js，chi_sim 本地识别，无外部 API）
```

## 数据流（POST /analyze 为例）

1. 接收 `{ text, name?, price?, species? }`
2. `toSimplified()` 繁简归一 + NFKC（限康熙部首码位，避免全角符号被改）+ 标签归一（成份→成分）
3. `extractGuarantees(rawText)` 先从原文抽保证值（必须在切配料行之前）
4. `extractIngredientLines()` 剥标签、切分原料段/添加剂段（起始行保留内容）
5. 分词 → 字典匹配（含别名/别名归一/CJK 部首补充区兜底）
6. 五维加减分（规则组读 `dict.meta.ruleGroups`，数据驱动）
7. 红线判定（critical→34 / major→49）+ 合规检查 + 物种提示
8. `searchProducts`/排名锚点 → 同价位 top3 替代（价格接近优先，**无价款垫底**）
9. 输出结构化结果（score/grade/redLines/compliance/guarantees/disclaimer/trafficLight/alternatives）

## 外部依赖

- **tesseract.js ^7**：OCR，语言固定 chi_sim（v7 在 Windows 下 chi_sim+eng 组合会乱码报错，故单语）
- **puppeteer-core ^25**：仅浏览器自动化测试用，运行时不需要
- 运行时零网络依赖（全离线）

## 模型/AI 调用点

〔缺失〕无任何外部模型或 AI API 调用点。整个系统是**规则引擎**（字典匹配 + 加减分规则），不是机器学习模型。所有"智能"来自人工维护的字典与规则。

## 数据库表结构

〔缺失〕没有数据库。数据形态为两类 JSON：

**ingredient_dict.json schema**（〔确认〕）
```jsonc
{
  "meta": {
    "version": "1.23.9",
    "ruleGroups": { "freshProtein": ["ING001", ...], ... },  // 28 组，ID→成分分组
    "brands": [...],          // 99 个品牌词（识别+剥离）
    "speciesRules": {...},    // 物种差异化规则
    "speciesScoring": {...}
  },
  "ingredients": [{
    "id": "ING001", "name": "鲜鸡肉", "name_en": "...",
    "aliases": [...],          // 别名数组
    "category": "protein_animal",  // 9 类枚举
    "risk_level": "...", "score_impact": ...,
    "description": "...", "advantage": "...", "disadvantage": "...",
    "standard_limits": ...,    // ⚠️ 多数为"待补全"占位
    "reconstructed": true|false
  }]
}
```

**产品库 schema**（〔确认〕engine.js 内嵌 PRODUCT_LIB）
```jsonc
{
  "name": "皇家 大型成犬 GR26",
  "brand": "...", "species": "犬"|"猫",
  "price": 30|null,           // ⚠️ 单位是「元/斤」，非 MSRP
  "priceSource": "...",       // 折算口径说明
  "url": "...",               // 官网采集页（210 条已回填）
  "ingredients": "原料组成：...添加剂组成：...",
  "score": 56, "grade": "C", "reliability": "ok", "coverage": 100  // port-to-miniprogram.js 注入的预计算字段
}
```

## 关键架构决策（交接必读）

1. **同构设计**：engine.js 用 UMD 包装，同一份代码跑在 Node / 浏览器 / 小程序。浏览器端禁止 eval，用 `demo/engine.browser.js` fetch 字典注入。
2. **小程序移植管线**：`port-to-miniprogram.js` 做三件事——改造 UMD 头（去掉 `require('./data/...json')` 的静态依赖）、把字典转成 JS 模块、用根引擎预计算 339 款分数注入 PRODUCT_LIB。**改字典或评分规则后必须重跑此脚本**，否则预存分漂移（脚本内有一致性校验会报错）。
3. **`skipRecalc`**：小程序启动时跳过 339 款逐款重算（3846ms→183ms），用预存分排序；点开单款时仍实时分析。
4. **mobile.html 是生成物**：改 demo/index.html 功能必须同步改 build-mobile.js 模板后重新生成，否则两端漂移。
