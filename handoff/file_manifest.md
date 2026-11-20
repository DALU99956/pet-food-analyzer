# 关键文件清单（handoff）

> 「交接」= 建议进交接包；「运营」= 对顾问理解产品有帮助但非必需；「内部」= 敏感/私密，暂不交接
> 敏感信息说明：全项目扫描**未发现** API key / 密码 / token / 用户隐私数据（〔确认〕2026-11-15）。价格与官网 URL 为公开商业信息。

## 核心（必须交接）

| 文件 | 作用 | 敏感 | 交接 |
|---|---|---|---|
| `engine.js`（2286 行） | 核心评分引擎 v2.4，同构 UMD；内嵌 339 款产品库与国标常量 | 否 | ✅ |
| `data/ingredient_dict.json` | 字典 v1.23.9：369 成分 + 28 规则组 + 99 品牌 | 否 | ✅ |
| `server.js` | REST API（7 端点，node:http 手写） | 否 | ✅ |
| `ingredient-knowledge-base.md` | 判定规则书（⚠️ §2 口径过旧） | 规则体系属项目核心方法论，**对外交接建议标注"商业敏感"** | ⚠️ 标注后交接 |
| `cli.js` | 命令行入口 | 否 | ✅ |
| `package.json` / `package-lock.json` | 依赖与脚本 | 否 | ✅ |
| `ocr.js` | Tesseract OCR（chi_sim 单语，原因见代码注释） | 否 | ✅ |
| `chi_sim.traineddata` / `eng.traineddata` | OCR 语言包 | 否 | ✅ |
| `build-mobile.js` | H5 单文件生成器（mobile.html 的唯一模板源） | 否 | ✅ |
| `demo/index.html` + `demo/engine.browser.js` | Web Demo（浏览器端无 eval 方案） | 否 | ✅ |
| `port-to-miniprogram.js` | 小程序移植管线（UMD 改造 + 预计算注入 + 一致性校验） | 否 | ✅ |
| `miniprogram/` 全部 | 小程序（单页 + lib/engine·dict·analysis·advice·wx-safe） | 否 | ✅ |
| `data/corpus/` | 测试语料 | 否 | ✅ |
| `smoke-test.js` / `edge-test.js` / `stress-test.js` | 引擎三件套测试 | 否 | ✅ |
| `test-mp-flow.js` / `verify-mp.js` / `stress-mp.js` | 小程序三件套测试 | 否 | ✅ |

## 数据与采集（建议交接）

| 文件 | 作用 | 敏感 | 交接 |
|---|---|---|---|
| `data/collected-*.json`（27 个） | 品牌官网采集原始数据 | 公开信息 | ✅ |
| `data/products.json` | 早期 9 款交叉验证批次元数据 | 否 | ✅ |
| `data/pending-ingredients.json` / `learn-history.json` | 字典学习队列/历史 | 否 | ✅ |
| `collect-web.js` / `site-probe.js` / `id-scan.js` / `merge-collected.js` | 采集工具链 | 否 | ✅ |
| `audit-dict.js` / `learn-batch.js` / `learn-ingredients.js` / `evolve.js` / `update-rulegroups.js` | 字典运营工具 | 否 | ✅ |
| `data/unrecognized.log` / `sites-candidates.txt` / `ec-todo.json` | 运行日志/待办 | 否 | 运行状态，可选 |
| `data/ingredient_dict.json.bak-unmatched` | 字典备份 | 否 | ❌ 备份不入包 |

## 文档（运营资产）

| 文件 | 作用 | 交接 |
|---|---|---|
| `README.md` / `PRODUCT_DOC.md` / `PRODUCT_LIB_LIST.md` | 项目/产品文档 | ✅ |
| `handoff/compliance-checklist.md` | 合规检查清单（工具定性/品牌方抗辩点/利益关联声明建议，2026-11-15 P1 新增） | ✅ |
| `handoff/p0-fix-diff.patch` | 2026-11-15 三处 P0 修复的逐行 diff（41 行变更） | ✅ |
| `成分分析报告模板.md` / `买狗粮前先看这5行_速查清单.md` | 报告模板与用户侧清单 | ✅ |
| `小程序功能对等清单.md` / `小程序上线操作手册.md` | 小程序验收/上线手册 | ✅ |
| `宠物成分分析_14天验证执行清单.md` / `接下来7天_执行清单.md` / `需求验证_三轨执行包.md` / `B_C轨执行方案` / `验证文案_*.md` / `狗友高频问题应答卡.md` | 需求验证与内容运营方案（含推广话术） | 内部运营策略，⚠️ 视顾问范围决定 |
| `内容包_v4_冷启动版.md`（v2/v3 为废弃备份） | 内容脚本 | 同上 |
| `拍摄脚本_无包装版.md` / `xhs-images*/`（45 张 PNG） | 小红书图卡资产 | 同上 |
| `Day3/Day4_*.md` / `价格待补清单_61款.md` | 验证执行/数据债清单 | 同上 |

## 临时/历史（不交接）

- `patch-*.js`（9 个）、`diag-*.js`（6 个）、`gen-day3.js`、`day3-live-run.js`、`gen-price-todo.js`、`learn-ostrich.js`、`jd-scrape.js`、`browser-run.js`、`_browser-run.js`、`preview-server.js`、`start-server.bat`——一次性补丁/诊断脚本〔推断〕
- `snap-login.yaml` / `snap3.yaml`——浏览器自动化快照（若含账号操作路径，**内部**，暂不交接）
- `.tmp/`、`.playwright-cli/`、`.browser-test/`、`xhs-login.png`（登录截图，**建议删除或内部保存**）、`pw-test.txt`、`ec-err.txt`
- `index.html` / `mobile.html` / `dist/index.html`——生成物，由源码再生
- `.wbapp_*.genie`——WorkBuddy 应用卡文件

## 环境文件

- 无 `.env`（〔确认〕）；无需交接任何密钥
