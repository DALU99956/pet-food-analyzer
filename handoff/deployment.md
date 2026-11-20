# 部署与运行（handoff）

## 本地运行

```bash
# 环境：Windows / macOS / Linux；Node.js ≥18（内置 fetch 被采集工具链使用）
npm install              # 仅 tesseract.js + puppeteer-core（后者只测试用）
npm start                # node server.js → http://localhost:3000
# 页面：http://localhost:3000/demo  （301 重定向到 /demo/，尾斜杠必须保留——相对路径 404 坑）
# API  ：POST http://localhost:3000/analyze
```

## 环境变量

〔确认〕全项目仅一个：

| 键名 | 默认 | 说明 |
|---|---|---|
| `PORT` | 3000 | server.js 监听端口 |

- 无 `.env` 文件；无任何密钥类环境变量〔确认：全项目扫描无 API key/token/password〕
- Windows 代理注意：系统设置了 HTTP_PROXY 时，访问本地端口（如调试端口 9222）需设 `NO_PROXY=*`

## API 端点（server.js）

```
GET  /health              健康检查
POST /analyze             { text, name?, price?, species? }
POST /analyze/batch       { cases: [...] }
POST /ocr                 { image: "data:image/...;base64,..." }   # tesseract 本地识别
GET  /ingredient/:id      ING 编号或中文名
GET  /dict/stats          字典统计
GET  /products            产品库
GET  /demo                Web Demo（301 → /demo/）
```

## 部署形态

### ① H5 单文件（最简）

```bash
node build-mobile.js      # 生成 mobile.html（demo/index.html 功能必须改模板，不能直接改产物）
cp mobile.html dist/index.html   # 当前线上即此文件
# dist/ 为纯静态，任意静态托管即可
```

### ② 微信小程序

```bash
node port-to-miniprogram.js   # ⚠️ 每次改 engine.js 或字典后必须重跑（预计算分数注入 + 一致性校验）
# 微信开发者工具导入 miniprogram/ 目录
# appid 当前为占位 touristappid → 替换真实 AppID
# 上线阻塞：ICP 备案（个人主体也强制）+ 用户隐私保护指引 + 类目「工具-信息查询」
```

### ③ 当前线上

- H5 已发布于 WorkBuddy 应用托管（地址见运营方；2026-10-23 发布，发布前 9 项产物校验 + 线上真浏览器 4 场景验证通过）

## 常见故障

| 症状 | 原因 | 处理 |
|---|---|---|
| 改了字典但分数没变 | server require 缓存 | 重启 `node server.js` |
| 小程序分数与 H5 不一致 | 没重跑 port-to-miniprogram.js，预存分漂移 | 重跑移植脚本（有校验会报错） |
| OCR 报「玂traineddata」乱码错 | tesseract.js v7 在 Windows 下 chi_sim+eng 组合 bug | 保持单语 chi_sim（代码已固定） |
| /demo 下相对路径 404 | 访问 /demo 缺尾斜杠 | server 已加 301；若自建代理需保留 |
| 采集器 EBUSY | 用 curl/execSync 跑采集 | 用 Node 内置 fetch（collect-web.js 已内置） |
| PowerShell 浏览器测试"全过" | 管道吞退出码 | 结果落盘再读（项目惯例） |
| 中文文件乱码 | 用 bash heredoc 写中文 | 用编辑器/Write 工具写文件 |
| 小程序预览器点按钮无反应 | 预览器缺 wx API | 已修（lib/wx-safe.js 包装）；真机无此问题 |

## 测试命令清单

```bash
npm test              # 冒烟 29
npm run test:edge     # 边界 38
npm run test:stress   # 误伤 20
npm start & npm run test:api   # API 14
node test-mp-flow.js; node verify-mp.js; node stress-mp.js   # 小程序 77+22+169
npm run test:all      # 全量
```
