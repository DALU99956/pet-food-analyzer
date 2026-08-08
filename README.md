# 🐾 宠粮AI成分分析

基于规则引擎的宠物食品配料表分析工具：粘贴或拍照配料表 → 五维评分 → 风险成分提示。对标「美丽修行」，做宠粮赛道的成分透明化。

> 本文件为项目说明与交付状态。完整产品设计 / 技术架构 / 评分规则细节见 [PRODUCT_DOC.md](./PRODUCT_DOC.md)。

---

## ⚠️ 重建说明（2026-08-06）

原目录中的 **`data/ingredient_dict.json`（核心成分字典）与 `demo/` 页面已丢失**（经全盘/微信缓存检索无备份）。本次已基于 `PRODUCT_DOC.md`、`engine.js`、`learn-*.js` 逆向重建：

| 项目 | 状态 |
|------|------|
| `data/ingredient_dict.json` | ✅ 重建 70 条（引擎引用的 57 个 ID 全覆盖，9 大分类齐全）；每条带 `reconstructed: true`，`standard_limits` 为「待补全」占位，**需人工核对后恢复原条目** |
| `demo/index.html` + `demo/engine.browser.js` | ✅ 重建（浏览器 fetch 字典+引擎，纯前端评分） |
| `mobile.html` | ✅ 由 `build-mobile.js` 重新生成（自包含单文件，可双击/传手机使用） |
| `build-mobile.js` | ✅ 修复浏览器端 `fs/path` require 报错 |
| `server.js` | ✅ 修复 `/demo` 不带斜杠 404 |
| `preview-server.js` | ✅ 修复写死的旧路径 `D:/Tare/cw` → `__dirname` |
| `learn-ingredients.js` / `learn-ostrich.js` | ✅ 加防重复入库保护 |
| `smoke-test.js` | ✅ 新增冒烟测试 |

验证结果（Node v22 实测）：鲜朗式配方 96 分 A、优质配方 93 分 A、劣质配方 16 分 F；浏览器版引擎结果与 Node 一致。

> 重建条目中 `ING012/110/111/112/114/133/154-162` 等 ID 的名称/编号系推测，已在条目内用 `note` 标注，请优先核对。

---

## 当前状态（v2.2，2026-08-07 优化版）

| 模块 | 状态 | 说明 |
|------|------|------|
| 成分字典 | ✅ 已完成 | 107 条目（v1.5.0），9 大分类，含半自动学习流水线（audit + learn-batch） |
| 五维评分引擎 | ✅ 已完成 | v2.2，同构模块（Node/浏览器共用一份代码），冻干生骨肉/鱼油等新成分已接入评分规则 |
| CLI 工具 | ✅ 已完成 | 文字 + 图片两种输入 |
| Web Demo | ✅ 已完成 | API 优先，后端不可用时自动回退浏览器本地引擎；支持拍照/上传配料表（浏览器端 Tesseract.js 中文 OCR） |
| 本地服务器 | ✅ 已完成 | 静态托管 + 路径穿越防护 |
| 后端 HTTP API | ✅ 已完成 | `POST /analyze`（含排名锚点+同价位推荐）、`POST /analyze/batch`、`POST /ocr`（图片识别）、`GET /ingredient/:id`、`GET /dict/stats`、`GET /products`、`GET /health` |
| 猫粮差异化评分 | ✅ 已完成 | v2.3：牛磺酸一票否决、丙二醇 -25、谷物容忍度更低（`species: '猫'`） |
| 电商佣金闭环 | ⏳ 待实现 | |

> v2.3 优化说明（2026-08-07）：
> 1. **规则数据驱动**：28 个评分规则 ID 分组迁入 `dict.meta.ruleGroups`，新增成分参与评分无需改引擎代码。
> 2. **猫粮差异化**：牛磺酸一票否决（总分压至 F）、丙二醇对猫 -25、谷物扣分加重；API 与 Demo 均支持犬/猫切换。
> 3. **前端安全与体验**：修复 innerHTML 拼接的 XSS 漏洞（全量转义）；新增完整成分明细表、加载状态、排名锚点与同价位推荐展示。
> 4. **产品库**：`data/products.json` 录入 9 款交叉验证产品，`POST /analyze` 自动附总排名/前 X%/价格档排名。

> v2.2 优化说明（2026-08-07，工作区 workbyyd 侧）：
> 1. **引擎同构化**：`engine.js` 改造为 UMD 同构模块，浏览器端通过 `PetFoodEngineFactory(dict)` 注入字典，**彻底移除原 eval 远程执行 Node 代码的方案**（安全风险 + 路径强耦合）。
> 2. **后端 API 落地**：PRODUCT_DOC §10 的 P0 接口已实现并集成进 `server.js`（零依赖，原生 http）。
> 3. **字典补全**：新增 12 个 P0 成分（冻干生骨肉、鸡水解粉、黑米、鱼油、蛋黄粉、豌豆、木薯粉、南瓜、蓝莓、鹰嘴豆、胡萝卜、姜黄），ING163-174。
> 4. **修复 learn-ingredients.js**：`category: 'functional'` 非法分类 → 规范为 `other`，并补充分类规范注释。
> 5. **测试扩展**：`smoke-test.js` 新增冻干粮/禁用成分用例与 8 项 API 测试（`node smoke-test.js --api`）。

---

## 快速启动

需 Node.js（建议 18+）。**本机尚未安装 Node**，请先到 [nodejs.org](https://nodejs.org) 安装 LTS 版本（或使用本次验证用的便携版）。首次使用安装依赖（仅 OCR 用到 tesseract.js）：

```bash
npm install
```

### 1. 命令行 — 文字分析

```bash
node cli.js "鲜鸡肉62%, 鲜鸭肉8%, 鲜鸡肝8%, 马铃薯全粉7%, 鸡油4%, 牛磺酸, 果寡糖"
# 带产品名和价格
node cli.js --name "鲜朗 低温烘焙" --price 33 "鲜鸡肉62%, 鲜鸭肉8%, ..."
```

### 2. 命令行 — 图片分析（OCR）

```bash
node cli.js --image ./配料表.jpg
node cli.js --name "某品牌" --price 25 --image ./photo.jpg
```

### 3. Web Demo

```bash
npm start
# 或: node server.js
# → 浏览器打开 http://localhost:3000/demo
```

> 本机未装 Node 时，可直接**双击 `start-server.bat`**（使用项目内 `.runtime/node` 便携版 Node，已 gitignore），启动后访问 http://localhost:3000/demo；关闭窗口即停止服务器。

支持粘贴配料表文字或上传配料表照片（首次 OCR 会下载中文语言包约 30MB）。

### 4. 代码调用

```js
const { analyze } = require('./engine');
const result = analyze('鲜鸡肉20%, 鸡肉粉, 糙米, ...', { name: '产品名', price: 30 });
// → { meta, score: { total, grade, dims }, ingredients, warnings, highlights }
```

---

## 评分模型（五维，满分 110）

| 维度 | 满分 | 基础分 | 关注点 |
|------|------|--------|--------|
| 蛋白质量 | 40 | 20 | 肉源品质、鲜肉 vs 肉粉、器官肉、植物蛋白填充 |
| 碳水质量 | 25 | 15 | 谷物种类/数量/占比、升糖速度 |
| 添加剂安全 | 20 | 12 | 防腐剂、诱食剂、禁用成分 |
| 透明度 | 15 | 8 | 成分标注是否明确、模糊术语 |
| 功能性 | 10 | 3 | 牛磺酸、益生元、Omega-3、关节保健等 |

等级：A(≥80) / B(65-79) / C(50-64) / D(35-49) / F(<35)。完整规则见 PRODUCT_DOC §5。

---

## 项目结构

```
cw/
├── PRODUCT_DOC.md              完整产品文档（设计/架构/规则/踩坑）
├── README.md                   本文件
├── smoke-test.js               冒烟测试（node smoke-test.js）
│
├── data/
│   ├── ingredient_dict.json    核心知识库（重建 70 条，原 100 条待恢复）
│   └── unrecognized.log        未识别成分日志（引擎自动记录）
│
├── engine.js                   Node.js 评分引擎（独立模块）
├── ocr.js                      OCR 模块（Tesseract.js）
├── cli.js                      命令行工具
├── server.js                   本地静态服务器（托管 Demo，API 待实现）
├── build-mobile.js             生成自包含 mobile.html
├── mobile.html                 手机测试页（已生成）
│
├── demo/
│   ├── index.html              Web Demo 页面
│   └── engine.browser.js       浏览器版引擎（fetch 加载字典，注意路径为 ../data 与 ../engine.js）
│
└── package.json
```

---

## 已知局限

- **核心字典为重建版**：70 条而非原 100+ 条，法规字段待补全，新增成分请沿用 `learn-*.js` 流程并先人工核对。
- **后端 API 未封装**：`server.js` 当前仅托管静态文件，PRODUCT_DOC §7 设计的 `POST /analyze`、`POST /ocr`、`GET /ingredient/:id` 尚未实现。前端集成需调用引擎模块或后续补 API。
- **评分仅基于配料表透明度**：不宣称营养价值判断，看不出厂商虚标、喂养试验积累等（如"皇家悖论"，详见 PRODUCT_DOC §8）。
- **猫粮差异化未做**：当前按犬粮逻辑评分，牛磺酸一票否决、丙二醇 -25、谷物容忍度更低等猫粮特化规则待补。
- **OCR 为本地 Tesseract.js**：中文识别准确率有限，PRODUCT_DOC §3 建议生产环境换百度 OCR API（>95%）。

---

## 下一步

完整待办与优先级见 [PRODUCT_DOC.md §10](./PRODUCT_DOC.md)。核心项：

- P0 后端 API：封装 `/analyze` 接口（FastAPI 或 Node 均可）
- P0 字典补完：10+ 优质成分待收录
- P1 猫粮差异化评分
- P1 电商佣金闭环

---

## 数据来源

| 来源 | 说明 |
|------|------|
| AAFCO Official Publication 2025 | 美国饲料管理协会官方标准 |
| FEDIAF Nutritional Guidelines 2024 | 欧洲宠物食品行业协会营养指南 |
| GB/T 31217-2014 | 中国全价宠物食品国家标准 |
| FDA 21 CFR Part 507 | 美国宠物食品法规 |
| WSAVA Global Nutrition Guidelines | 世界小动物兽医协会全球营养指南 |
| 农业农村部公告第20号 | 《宠物饲料管理办法》 |
