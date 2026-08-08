# 宠粮成分分析项目 — 长期备忘

## ⚠️ 交付纪律（用户明确要求，2026-08-08）
**每次交付前必须自己验证一遍，不得让用户当人肉测试仪。**
1. 改完代码 → 先本地 `node` 验证核心逻辑
2. 验证清单（必须全绿）：
   - `npm test` — 引擎冒烟
   - `npm run test:api` — API 接口（需先启动 server）
   - `npm run test:stress` — 20 场景误伤检测
   - `npm run test:browser` — 真浏览器 7 场景
3. 遇到问题 → 回滚/修复后重新验证，**全绿后才能交付**
4. **禁止只修单个症状不系统排查** — 改成必须跑全量回归

## 项目概况
- 工作区：`D:\workbyyd\宠物项目`（从 `D:\codex gonzuo\宠物项目` 迁移而来，2026-08-07）
- 核心：成分字典（`data/ingredient_dict.json`，107 条 v1.5.0）+ 五维评分引擎（`engine.js` v2.3，同构 UMD 模块）+ CLI + Web Demo + 本地服务器（含 REST API）
- 完整产品/规则文档：`PRODUCT_DOC.md`
- 字典运营工具：`audit-dict.js`（一致性审计）+ `learn-batch.js`（半自动学习流水线，消费 unrecognized.log）+ `learn-ingredients.js`（人工核对后批量入库）+ `update-rulegroups.js`（评分分组迁移）+ `data/pending-ingredients.json`（待人工确认清单）+ `data/corpus/`（验收语料库）

## 关键约定（踩坑沉淀，新增成分/改代码必须遵守）
- 字典描述文字一律用「」引号，禁止 ASCII 双引号（会破坏 JSON）
- category 仅限 9 类：protein_animal / protein_plant / carbohydrate / fat_oil / preservative / additive_color / additive_thickener / vitamin_mineral / other
- 新增成分走 `learn-ingredients.js` 流程（自动分配 ID、防重复、清 log），改完立即 JSON.parse 验证
- 学习流水线：`learn-batch.js --apply` 自动入库「确定性别名」（核心词去加工后缀/前缀后与字典名同源）；**编辑距离≤1 对中文误判率高，仅作人工建议**；新成分进 pending-ingredients.json 人工核对
- 正则注意：Unicode 下 `\W` 匹配所有中文（误杀）→ 用 `\p{P}\p{S}`；写中文文件用 Write 工具不用 heredoc（编码会损坏）
- 评分规则分组在 `dict.meta.ruleGroups`（28 组，v2.3 起数据驱动）；新增成分参与评分只需把 ID 加进对应分组，无需改 engine.js；改分组用 `update-rulegroups.js` 或直接编辑字典后跑冒烟测试
- 浏览器端不 eval：`<script src="../engine.js">` 暴露 `PetFoodEngineFactory`，`demo/engine.browser.js` fetch 字典后注入
- 前端渲染动态文本必须过 `esc()` 转义（用户输入成分名/产品名直接进 innerHTML，有 XSS 风险）
- mobile.html 是 build-mobile.js 的生成物——demo/index.html 的任何功能改动必须同步修改 build-mobile.js 模板后重新生成，否则两端功能漂移（犬/猫切换曾因此丢失）
- species 参数：'犬' 默认；'猫' 触发牛磺酸红线(critical压34)、丙二醇红线、谷物加重扣分；v2.4 起丙二醇犬粮仅 -10 不否决（知识库 §4.1）
- v2.4 知识库融合：ingredient-knowledge-base.md 为判定规则书（冲突以其为准）；引擎输出新增 redLines/compliance/guarantees/disclaimer/trafficLight 五字段；保证值在 match() 前剥离（extractGuarantees），对照 GB/T 31216/31217
- 红线两档：critical 压 34（F）= 猫粮丙二醇/亚硝酸钠/猫粮牛磺酸缺失；major 压 49（D）= 粗蛋白低于国标
- 文案合规：禁用「潜在致癌」等定性断语，BHA/BHT 统一用「IARC 2B 类，安全性有争议」（知识库 §0.5）
- 品牌识别：dict.meta.brands 品牌库；analyze 自动剥离首段品牌（meta.detectedName），前端据此回填产品名。只在品牌库命中时剥离，防误伤未识别成分
- 无效输入：parsed ≥3 且覆盖率 <30% → notIngredients=true，前端不渲染分数只给引导卡
- 价格补全：用户未填价格且产品名命中 products.json → 回填 priceHint + priceSource='library'，前端回显输入框
- 噪音词分层：STRONG_NOISE_RE（常卖价/原价/秒杀等强营销）阻止品牌延展；IGNORE_RE 范围更广（含升级款/新包装/全价/成犬等，可作产品名变体也会被正文 ignored）；品牌延展 nx regex 加 lookahead 锚定词边界
- 前端解释文案维护在 demo/index.html 的 MINUS_EXPLAIN 与 buildAdvice（mobile 版在 build-mobile.js 同步维护）
- 替代推荐：server buildRanking 输出 ranking.alternatives（top 3，url 预留接电商）

## 验证基线（smoke-test.js，15 引擎用例 + 8 知识库用例 + 14 API 用例）
- 鲜朗式 96A、皇家式 16F、高分配方 93A、冻干粮 94A、禁用成分 17F、猫粮无牛磺酸 34F、猫粮有牛磺酸 94A
- v2.4 新增：保证值达标 92A、蛋白低于国标 49D 红线、猫粮 GB/T 31217 对照、犬丙二醇 78B 无红线、猫丙二醇 34F 红线、动物水解物合规 issue、裸肉名透明度 -10、免责声明+🟢
- 真实 BARF 粮配料表（45 项含剂量标注/括号/另含前缀）应 17/17 全识别
- 全量测试：`node smoke-test.js --api`（需先 `node server.js`）
- 改了 engine.js 或字典后必须重启 server.js 再测 API（require 缓存）
- 真浏览器测试必须用 PowerShell 跑（bash 沙箱起不了 Edge），且管道吞退出码 → 结果落盘文件再读
- 公网部署：`cp mobile.html dist/index.html` 后调 CloudStudio 部署工具（仅支持纯静态）；GitHub 直连超时不可用

## 待办（PRODUCT_DOC §10）
- P1 电商佣金闭环；P2 小程序、个性健康定制、RAG
- 字典 standard_limits 法规字段仍为「待补全」占位（重建版遗留）
- OCR 实际照片识别率待实测（本地 Tesseract 中文准确率有限，生产建议换百度 OCR API）；tesseract.js v7 组合语言 chi_sim+eng 在 Windows 报错，已固定单语言 chi_sim
- 匹配容错：OCR 错字/全角符号/夹空格的预处理与编辑距离容错待做
- `unrecognized.log` 无限增长，需轮转/去重
- 产品库仅 9 款（文档分数为 v2.1 字典实测），需持续扩充并与当前字典重算对齐
