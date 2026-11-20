# 测试现状与建议用例（handoff）

## 一、现有测试〔确认〕

2026-11-15 实测各文件通过项数（Node 环境，server 未启动）：

| 命令 | 文件 | 覆盖 | 通过 |
|---|---|---|---|
| `npm test` | smoke-test.js | 引擎冒烟 15 + 知识库 8（API 用例需启动 server） | 29 ✅ |
| `npm run test:edge` | edge-test.js | 边界/多形态文本 | 38 ✅ |
| `npm run test:stress` | stress-test.js | 20 场景误伤测试 | 20 ✅ |
| — | test-mp-flow.js | 小程序全流程模拟（含缺 wx API 环境回归） | 77 ✅ |
| — | verify-mp.js | 小程序静态校验（结构/体积/契约字段） | 22 ✅ |
| — | stress-mp.js | 小程序压力（169 项断言，✅ 计数方式不同） | 全过 ✅ |
| `npm run test:api` | smoke-test.js --api | REST API 14 用例 | **需先 `node server.js`** |
| `npm run test:e2e` / test:browser / test:search / test:report | e2e/real-browser/search-browser/report-browser | 真浏览器 7 场景等 | **需先启动 server；Windows 下须 PowerShell 跑，结果落盘再读**（管道吞退出码） |
| `npm run test:all` | stress-all.js | 全量 | — |

**改动守则（来自项目备忘）**：改 engine.js 或字典后 → 必须跑全量回归且重启 server（require 缓存）；改字典/评分规则后 → 必须重跑 `node port-to-miniprogram.js`（预存分一致性校验会拦截漂移）。

## 二、建议交接方新增的 20 条测试用例

> 现有用例偏「正常路径」；以下按 samples.md 实测发现的问题设计。「必须通过」=期望断言；「不能出现的错误」=回归红线。

| # | 输入特征 | 必须通过 | 不能出现的错误 |
|---|---|---|---|
| 1 | S1 正常犬粮 | 90 分以上 A 级，rel=ok | 不得误报红线 |
| 2 | S3 正常猫粮含牛磺酸 | ≥90 A | 不得触发缺牛磺酸红线 |
| 3 | S3 去掉牛磺酸行（猫） | 触发 critical 红线，总分≤34 | 分数不得高于 34 |
| 4 | 猫粮含丙二醇 | critical 红线 + 总分≤34 | 不得按犬粮 -10 处理 |
| 5 | 犬粮含丙二醇 | -10 扣分、无红线 | 不得否决 |
| 6 | S7 极端低质 | ≤40 F | 不得出现 B 级以上 |
| 7 | S11 散文 | notIngredients=true | 不得给出分数 |
| 8 | 空字符串 | notIngredients 或明确报错 | 不得抛未捕获异常 |
| 9 | 仅标签「原料组成：」无内容 | notIngredients | 不得出分 |
| 10 | S9 零食 | （现状 70B，**待定行为**） | 若实现形态识别：不得出主粮评分 |
| 11 | S10 处方粮 | 提示「不适用」或不评分 | 不得给 B 级以上分数 |
| 12 | S12 粗蛋白 95% | （待定）极端值提示 | 不得静默按达标加分 |
| 13 | S4 全泛称 | （待定）低识别提示 | 不得静默 notIngredients（现状）也不得给高分 |
| 14 | 繁体配料表（雞肉粉、糙米） | 与简体同分 | 不得识别率骤降 |
| 15 | 含康熙部首字（⻣/⺼） | 通过 CJK_RADICAL_MAP 兜底识别 | 不得整词未识别 |
| 16 | S13 英文标签 | rel 明确标注低可用 | 不得 rel=ok 且高分 |
| 17 | 保证值在配料表之前的多行文本 | guarantees 正常提取 | 国标判定不得静默失效（历史 bug：extractGuarantees 必须先跑） |
| 18 | 标签同行「原料组成：鲜鸡肉、玉米…」 | 首原料不得丢失（起始行剥标签保留内容） | 不得首位错位成牛磺酸 |
| 19 | searchProducts('皇家I27') | 拆分为「皇家 I27」命中 | 不得 0 结果 |
| 20 | 替代推荐输入款 price=null | 无价款不得出现在推荐位 | |null-price| 距离计算不得使其靠前（历史 bug） |

> #10、#12、#13 的期望行为需产品方拍板（见 open_questions.md），先写成「待定」。
