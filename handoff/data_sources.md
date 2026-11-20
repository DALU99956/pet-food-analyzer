# 数据来源说明（handoff）

> 标注约定：〔确认〕=已从代码/文档确认；〔推断〕=根据代码推断；〔缺失〕=未找到

## 1. 成分数据库

| 项 | 内容 | 来源 |
|---|---|---|
| `data/ingredient_dict.json` v1.23.9 | 369 条成分，9 类 category，含别名/风险级别/加减分影响/优劣势描述 | **人工构建 + 品牌官网采集后学习入库**（learn-*.js 管线）。〔确认〕meta.note 含「reconstructed」标记，`data/learn-history.json` 记录学习历史。无权威第三方数据库引用记录 |
| 别名/同义词映射 | 每条成分 aliases 数组 + 繁简转换表（260 对单字 + 港台术语） | 〔确认〕engine.js 内嵌 |
| 过敏原映射 | 〔缺失〕未找到独立过敏原映射数据。〔推断〕部分信息散落在成分 description/advantage 字段中 |
| 单位换算 | 〔缺失〕无通用单位换算模块。价格换算口径（总价÷净重斤数=元/斤）为人工录入规范 |
| 干物质基础 | 〔缺失〕国标对照按**保证值原值**（非干物质折算）。规则书 §6 标题写「以干物质计」但引擎未做折算——**这是潜在口径不一致**，交接后须核对 |

## 2. 产品库（339 款）

- 来源：**品牌官网静态页采集**（collect-web.js），黄金数据源=品牌官网；27 个品牌原始数据在 `data/collected-*.json`
- 覆盖：犬 200 / 猫 139，99 个品牌词；210 条有官网 url 可溯源
- 价格：71 款有价（人工按电商常卖价折算元/斤），268 款 null
- 早期 9 款交叉验证批次：`data/products.json`（meta 注明 2026-08-01 引擎 v2.1 交叉验证）
- 〔确认〕采集时做过清洗：HTML 实体解码、下标归一（D₃→D3，上标保留）、截断页脚噪音、物种推断

## 3. 营养标准 / 法规

| 标准 | 用途 | 位置 |
|---|---|---|
| GB/T 31216-2014（犬粮） | 保证值达标判定、红线 | engine.js GUAR 常量 + knowledge-base §6 |
| GB/T 31217-2014（猫粮） | 同上 | 同上 |
| AAFCO | 参考列（非判定依据） | knowledge-base §6 |
| FDA（丙二醇猫粮禁用） | 红线依据 | knowledge-base / engine 注释 |
| 中国《饲料原料目录》 | 违禁成分判定依据 | knowledge-base / engine 注释（亚硝酸钠类） |
| IARC 2B | BHA/BHT 表述口径 | 文案约束（禁「致癌」断语） |

〔缺失〕未找到这些标准的原始文件/引用链接存档，数值录入无法二次核验来源。

## 4. 评分规则组（28 组）

〔确认〕`dict.meta.ruleGroups`：freshProtein / namedMeal / organMeat / badProtein / plantProteinFill / grainTop / cornWheat / grainAll / bhaBht / naturalPreservative / taurine / omega3 / prebiotic / probiotic / joint* / vagueFlavor 等。归属维护走 update-rulegroups.js。

## 5. 测试语料

- `data/corpus/`：真实配料表语料（〔确认〕stress-corpus.js 使用）
- 麦富迪霸弗丛林食谱天然犬粮_配料表.txt：真实 BARF 45 项样例（17/17 全识别基线）
- `.tmp/log*.txt`：采集运行日志（临时文件，非资产）

## 6. 无明确来源的内容（须交接方知悉）

1. 各成分的**加减分幅度与风险定性**（如 BHA −15、复合调味料 −10）——为项目自有判断，参考了规则书 §4 但**无外部文献存档**
2. 基础分 58、等级切点——项目自定
3. 品牌价格——人工录入电商常卖价，无抓取时间戳自动化（仅 priceSource 文本标注）
