# 宠物成分分析工具 · 交接说明（handoff）

> 生成日期：2026-11-15 · 生成方式：只读体检，未修改任何生产代码

## 一句话介绍

基于产品**公开配料表与保证值**的宠物食品（狗粮/猫粮）五维评分引擎，输出 110 分制评分、等级（A–F）、扣分原因、国标对照、红线预警与同价位替代推荐；提供 CLI、REST API、H5 单页、微信小程序四种形态。

## 目标用户

- 新手养狗/养猫人（买粮前查一款粮的配料表质量）
- 内容创作者（作者本人：报告可复制、可截图传播）

## 当前能做什么（已从代码确认）

| 能力 | 说明 |
|---|---|
| 粘贴配料表分析 | 五维评分（蛋白40+营养25+添加剂20+透明度15+功能性10=110），等级 A–F |
| 品牌搜索 | 339 款产品库（犬 200 / 猫 139），按品牌/产品名直接出分 |
| 国标对照 | 保证值 vs GB/T 31216-2014（犬）/ GB/T 31217-2014（猫），粗蛋白低于国标触发红线 |
| 红线机制 | critical（压 34 分 F）：猫粮丙二醇、亚硝酸钠、猫粮缺牛磺酸；major（压 49 分 D）：粗蛋白低于国标 |
| 同价位替代推荐 | 排名锚点 + top3 更优替代 |
| 可复制纯文本报告 | buildReportText 输出 8 段报告，含数据来源段 |
| OCR | 本地 Tesseract.js（chi_sim），POST /ocr |
| 微信小程序 | 原生单页版（搜索/粘贴 → 14 区块报告 → 复制），体积 541KB |
| 繁简转换 | engine.toSimplified()（260 对单字 + 港台术语） |

## 当前不能做什么

- ❌ 没有用户系统 / 登录 / 数据库（无持久化，无用户数据）
- ❌ 小程序内没有拍照 OCR（H5/server 端有）
- ❌ 零食/保健品/处方粮不在评分适用范围（规则书 §1 明确，但引擎未做形态识别拦截——见 samples.md #9、#10）
- ❌ 268/339 款产品价格缺失（替代推荐因此受限）
- ❌ 不代表实验室检测结果，仅为标签文本分析（免责声明已内置）

## 如何运行

```bash
npm install          # 依赖仅 puppeteer-core（测试用）+ tesseract.js（OCR）
npm start            # node server.js，默认端口 3000（PORT 环境变量可改）
npm test             # 冒烟测试（29 项）
# 完整回归：见 deployment.md
```

## 如何部署

- H5 单文件版：`node build-mobile.js` 生成 `mobile.html` → 任意静态托管（当前线上版在 WorkBuddy 应用托管，地址由运营方掌握）
- 小程序：微信开发者工具导入 `miniprogram/`（当前 appid 为占位符 `touristappid`，需替换真实 AppID；正式发布需 ICP 备案）

## 目录说明（顶层）

```
engine.js                    # 核心评分引擎 v2.4（同构 UMD，Node/浏览器/小程序共用）
data/ingredient_dict.json    # 成分字典 v1.23.9（369 条成分 + 28 个评分规则组 + 99 品牌）
data/products.json           # 产品库元数据（引擎内另内嵌 339 款完整产品）
data/collected-*.json        # 27 个品牌的官网采集原始数据
data/corpus/                 # 测试语料
server.js                    # REST API（/analyze /ocr /products 等 7 个端点）
cli.js                       # 命令行入口
demo/index.html + engine.browser.js   # Web Demo（浏览器端无 eval 方案）
build-mobile.js              # H5 单文件生成器（mobile.html）
index.html / mobile.html / dist/index.html  # H5 三形态
miniprogram/                 # 微信小程序（原生，单页 + 4 个 lib 模块）
ocr.js                       # Tesseract OCR 模块
ingredient-knowledge-base.md # 判定规则书（AI 分析权威依据，冲突时以此为准）
smoke-test.js 等             # 测试套件（见 tests.md）
port-to-miniprogram.js       # 移植脚本：注入预计算分数 + 改造 UMD 头
collect-web.js / site-probe.js / id-scan.js / merge-collected.js  # 官网采集工具链
audit-dict.js / learn-*.js / evolve.js / update-rulegroups.js     # 字典运营工具
运营文档（内容包/验证清单/拍摄脚本等 .md）# 内容运营资产，非代码
```

详细文件清单见 `file_manifest.md`。

---

## 变更记录

> 供后续维护者快速了解引擎与文档的变更脉络。引擎自身的版本史见 `engine.js` 头部注释（v2.3 → v2.4）。

### 2026-11-15 · 交接体检 + 3 处 P0 修复（本包生成同日）

**背景**：外部顾问审阅 `engine.js` 时通过只读体检发现 3 个 P0 问题；当日修复并全量回归。修改前完整备份于项目根 `engine.js.bak-p0-20261115`（2286 行），逐行 diff 存 `handoff/p0-fix-diff.patch`（41 行变更，修改后 2313 行）。

#### 修复 1 · 猫粮缺牛磺酸红线假阴性（最严重）

| | 内容 |
|---|---|
| 原 Bug 逻辑 | `const hasTaurine = any(RG.taurine) \|\| /牛磺酸/.test(rawText)`——正则只认「牛磺酸」三字，**否定式写法被误判为「有」**：配料表写「添加剂组成：无牛磺酸」时，「无牛磺酸」含「牛磺酸」→ hasTaurine=true → 缺牛磺酸的 critical 红线永不触发（假阴性） |
| 修复逻辑 | 增加否定词拦截（engine.js L1778-1779）：`const hasNegativeTaurine = /(无\|不含\|未添加\|零添加\|没有)\s*牛磺酸/.test(rawText)`；`hasTaurine = any(RG.taurine) \|\| (/牛磺酸/.test(rawText) && !hasNegativeTaurine)`。原 `any(RG.taurine)` 逻辑不变 |
| 效果 | 「原料：鸡肉。添加剂组成：无牛磺酸」（猫）→ 正确触发 critical 红线，总分压至 34F；正向对照（含牛磺酸的猫粮）不误报 |

#### 修复 2 · 零食/处方粮/保健品适用范围拦截

| | 内容 |
|---|---|
| 原 Bug 逻辑 | 规则书 §1 写明零食/处方粮/保健品「不适用本评分体系」，但引擎无形态识别——实测零食被打 70B、处方粮被打 78B，违反自身规则书 |
| 修复逻辑 | analyze() 开头（L1560-1578）前置拦截：`guardText = toSimplified(配料文本) + toSimplified(产品名)`，命中 `/(零食\|处方\|营养膏\|保健品\|咬胶\|肉干\|肉条\|洁齿骨\|罐头\|湿粮)/` 时直接返回 `{error:'不适用', rel:'unusable', reliability:'unusable', notIngredients:true, score:null, report}`。三处实现细节：① 联合**产品名**检测（「比瑞吉全价犬处方粮」的「处方」只在名字里）；② 先 `toSimplified` 归一（繁体「處方/罐頭/濕糧」漏检）；③ **豁免「主食罐/主食冻干」**——规则书 §1 明确其属主粮形态，实测裸正则会误拦库内 4 款主食罐 |
| 效果 | 处方粮/零食/营养膏/咬胶 → 拦截不出分；库内 4 款不适用产品（比瑞吉处方、RC 处方、皇仕·饭拌侣、斑队长猫粮）清分为 null，搜索与替代推荐不再展示 |

#### 修复 3 · 规则书与引擎口径同步

| | 内容 |
|---|---|
| 原 Bug 逻辑 | `ingredient-knowledge-base.md` §2 写旧口径（0–100 制、基础分 50、封顶 59），与引擎实现（110 制、基础分 58、critical→34/major→49）矛盾——外部 AI/顾问按"权威规则书"分析会得出错误分数口径 |
| 修复逻辑 | 重写规则书 §2：110 分制（蛋白质 40+营养 25+添加剂 20+透明度 15+功能性 10）、基础分 58（各维初始 20/15/12/8/3）、等级切点 A≥80/B≥65/C≥50/D≥35/F<50、红线压缩值、适用范围拦截说明。前端无需改（H5/小程序均已显示 `/ 110`） |

#### 连带修复（修复 2 的必要部分，否则崩溃/漂移）

1. **`recalcProductLib`**（L1169）：analyze 返回 error 对象时 `r.score.total` 会抛错被静默 catch、产品保留旧分照常展示 → 现对 error 款清分并标 `reliability:'unusable'`
2. **`analyzeBatch`**（L1966）：批量结果排序 `b.score.total` 遇 error 对象崩溃 → 过滤 error 后再排序
3. **`createEngine` 导出 map**（L2307）：`productLib` 导出**补 `reliability`/`coverage` 字段**——原来只导出在内部数组，`port-to-miniprogram.js` 预计算读导出对象时把 4 款不适用产品记成 `'ok'`，导致小程序搜索池不过滤、null 分参与排序产生 NaN
4. **`port-to-miniprogram.js`**：注入段对 score/grade 为 null 的款写真正的 `null`（原会写出非法的 `grade: 'null'` 字符串）；一致性校验跳过 error 款。重跑移植：335 款一致 + 4 款跳过，小程序体积 543KB

#### 回归测试结果（全绿）

| 测试 | 结果 |
|---|---|
| smoke-test（含 API 14 用例，启 server 跑） | ✅ 通过 |
| edge-test（**新增 6 条 P0 回归用例**：否定式红线 / 正向对照 / 零食拦截 / 处方粮拦截 / 营养膏咬胶拦截 / 主食罐豁免） | **44/44** ✅ |
| stress-test（20 场景误伤） | 20/20 ✅ |
| verify-mp / test-mp-flow / stress-mp（小程序三件套） | 22/22、77/77、169/169 ✅ |
| 前端不渲染分数验证 | H5（L468 notIngredients / L483 unusable 拦截）✅；小程序 shape `showScore=false` ✅ |

**已知局限（如实记录，暂不修）**：不含任何品类词的零食（如「成分：鸡肉绕薯条、甘油。净含量：100g」）字面正则无法识别，仍会评分——待后续引入品类启发式（如「甘油+净含量+短成分表」组合特征），本次不扩范围。

#### 同日其他交接动作

- 只读体检生成 `handoff/` 资料包（11+1 份 md，含 `engine-core-excerpt.md` 核心摘录 1353 行、`p0-fix-diff.patch`、`compliance-checklist.md`）
- P1 待办：前端增加「与任何品牌无商业利益关联」声明（见 compliance-checklist.md §3）
