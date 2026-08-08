// 构建 mobile.html — 自包含手机测试页面
// 字典+引擎全部内联进单个 HTML，无需服务器，双击或传手机即开
// 用法: node build-mobile.js  → 生成 mobile.html
//
// 原理: engine.js 是同构 UMD 模块——浏览器环境下自动暴露 window.PetFoodEngineFactory，
//       本脚本只需内联字典 + 引擎源码，再调用工厂注入字典即可，无需任何字符串替换。
const fs = require('fs');
const path = require('path');

const root = __dirname;
const dictJson = fs.readFileSync(path.join(root, 'data/ingredient_dict.json'), 'utf8')
  .replace(/<\//g, '<\\/'); // 防 </script> 注入

// 防 </script>（引擎源码内含模板字符串中的 HTML 片段时兜底）
const engine = fs.readFileSync(path.join(root, 'engine.js'), 'utf8')
  .replace(/<\//g, '<\\/');

const appJs = [
  "var PetFoodAnalyzer = window.PetFoodEngineFactory(window.__DICT__);",
  "var species='犬';",
  "var ocrBusy=false;",
  "function setSpecies(s){species=s;$('sp-dog').classList.toggle('active',s==='犬');$('sp-cat').classList.toggle('active',s==='猫');}",
  "// ── 拍照识别（Tesseract.js CDN 懒加载）──",
  "var tesseractLoading=null;",
  "function loadTesseract(){if(window.Tesseract)return Promise.resolve();if(tesseractLoading)return tesseractLoading;tesseractLoading=new Promise(function(resolve,reject){var s=document.createElement('script');s.src='https://cdn.jsdelivr.net/npm/tesseract.js@5/dist/tesseract.min.js';s.onload=resolve;s.onerror=function(){reject(new Error('OCR 组件加载失败（需联网）'));};document.head.appendChild(s);});return tesseractLoading;}",
  "function pickPhoto(){$('photo').click();}",
  "function ocrStatus(msg,pct){$('ocr-status').textContent=msg||'';var w=$('ocr-progress-wrap');if(pct==null){w.style.display='none';return;}w.style.display='block';$('ocr-progress').style.width=Math.round(pct*100)+'%';}",
  "async function onPhoto(ev){",
  "  var file=ev.target.files&&ev.target.files[0];ev.target.value='';if(!file)return;",
  "  if(file.size>15*1024*1024){toast('图片过大（>15MB）');return;}",
  "  $('ocr-preview').src=URL.createObjectURL(file);$('ocr-preview').style.display='block';",
  "  ocrBusy=true;",
  "  try{",
  "    ocrStatus('正在加载 OCR 组件（首次需下载约 30MB 中文语言包）…',0);",
  "    await loadTesseract();",
  "    var result=await Tesseract.recognize(file,'chi_sim',{logger:function(m){if(m.status==='recognizing text')ocrStatus('识别中… '+Math.round(m.progress*100)+'%',m.progress);}});",
  "    var text=(result.data.text||'').trim();",
  "    if(!text){ocrStatus('❌ 未识别到文字，请换一张更清晰、光线充足的照片重试',null);toast('未识别到文字，请重试');return;}",
  "    $('ing').value=text;",
  "    ocrStatus('✅ 识别完成（置信度 '+Math.round(result.data.confidence)+'%），请核对文字后点分析',null);",
  "    toast('识别完成，请核对文字');",
  "  }catch(e){ocrStatus('❌ '+(e.message||'识别失败，请手动粘贴配料表'),null);}",
  "  finally{ocrBusy=false;}",
  "}",
  "var DIM_LABELS={protein:'蛋白质量',carb:'碳水质量',additive:'添加剂安全',transparency:'透明度',functional:'功能性'};",
  "var DIM_ORDER=['protein','carb','additive','transparency','functional'];",
  "var EXAMPLE='鲜鸡肉62%, 鲜鸭肉8%, 鲜鸡肝8%, 马铃薯全粉7%, 鸡油4%, 三文鱼油2%, 牛磺酸, 果寡糖';",
  "function $(id){return document.getElementById(id);}",
  "function esc(s){return String(s==null?'':s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/\"/g,'&quot;').replace(/'/g,'&#39;');}",
  "function toast(msg){var t=$('toast');t.textContent=msg;t.style.display='block';setTimeout(function(){t.style.display='none';},2500);}",
  "function fillExample(){$('ing').value=EXAMPLE;$('name').value='示例 · 鲜朗低温烘焙';$('price').value='33';}",
  "function clearAll(){$('ing').value='';$('name').value='';$('price').value='';$('result').style.display='none';}",
  "var MINUS_EXPLAIN=[",
  "  [/未识别/,'成分库暂未收录这个名称，不代表有害，建议对照包装原文核对'],",
  "  [/BHA|BHT/,'IARC 2B 类合成抗氧化剂，安全性有争议，高端粮普遍改用天然防腐'],",
  "  [/诱食剂|口味增强/,'靠风味物质刺激食欲，可能掩盖原料品质不足'],",
  "  [/肉骨粉|来源未标|不标来源/,'不标动物来源意味着原料批次混杂、品质不可控'],",
  "  [/植物蛋白填充/,'用廉价植物蛋白拉高标称蛋白，吸收率远低于动物蛋白'],",
  "  [/玉米|小麦|谷物/,'谷物碳水营养密度低，长期大量易肥胖'],",
  "  [/碳水占比/,'碳水偏高说明肉含量被稀释'],",
  "  [/蔗糖/,'纯热量无营养，宠物粮无添加必要'],",
  "  [/卡拉胶/,'可能刺激肠道黏膜，敏感个体建议避开'],",
  "  [/乙氧基喹啉/,'欧盟已禁用防腐剂，安全性存在争议'],",
  "  [/亚硝酸钠|禁用成分/,'法规禁用成分，一票否决级别'],",
  "  [/丙二醇/,'FDA 禁止用于猫粮；犬粮中允许使用但长期安全性有争议'],",
  "  [/未标加工方式/,'标签规定要求标注加工方式与动物种类（如「鲜鸡肉」而非「鸡肉」），未标注属于标签违规'],",
  "  [/低于国标/,'保证值未达到对应阶段国标最低要求，营养价值不达标'],",
  "  [/牛磺酸/,'猫无法自体合成牛磺酸，缺乏可致心肌病和视力退化']",
  "];",
  "function explainMinus(m){for(var i=0;i<MINUS_EXPLAIN.length;i++){if(MINUS_EXPLAIN[i][0].test(m))return MINUS_EXPLAIN[i][1];}return null;}",
  "function buildAdvice(r){",
  "  var tips=[];var g=r.score.grade;",
  "  if(g==='A')tips.push('👍 配方整体优秀，成分透明度高，可以作为主粮放心候选。');",
  "  else if(g==='B')tips.push('🙂 配方良好，个别成分有优化空间，可以结合价格和自家宠物适应情况考虑。');",
  "  else if(g==='C')tips.push('🤔 配方一般，存在多处扣分项。正在喂也不用恐慌，下次换粮时建议对比同价位高分产品。');",
  "  else if(g==='D')tips.push('😟 配方较差，不建议长期单一饲喂，可逐步过渡换粮（7 天换粮法）。');",
  "  else tips.push('⛔ 配方存在严重问题（禁用成分或必需营养缺失），不建议购买/继续饲喂。');",
  "  var minus=[];DIM_ORDER.forEach(function(k){((r.score.dims[k]||{}).minus||[]).forEach(function(m){minus.push(m);});});",
  "  minus.slice(0,4).forEach(function(m){var ex=explainMinus(m);tips.push('• '+m+(ex?' —— '+ex:''));});",
  "  var un=r.ingredients.unmatched||[];",
  "  if(un.length>=5)tips.push('有 '+un.length+' 项成分未被成分库收录（多为新名词或写法差异），不参与评分，结果可能略有偏差。');",
  "  if(r.coverageNote)tips.push('⚠️ '+r.coverageNote+'。');",
  "  return tips;",
  "}",
  "function doAnalyze(){",
  "  if(ocrBusy){toast('正在识别配料表文字，请稍候…');return;}",
  "  var text=$('ing').value.trim();if(!text){toast('请先粘贴配料表');return;}",
  "  var name=$('name').value.trim()||null;var price=parseFloat($('price').value);",
  "  var r=PetFoodAnalyzer.analyze(text,{name:name,price:isNaN(price)?null:price,species:species});",
  "  render(r);",
  "}",
  "function render(r){",
  "  if(r.notIngredients){",
  "    var h='<div class=\"card\" style=\"background:#fff3e0;border:1px solid #ffe0b2\"><div class=\"box-title\" style=\"color:#e65100\">⚠️ 这段文字看起来不是配料表</div>';",
  "    h+='<div class=\"advice-line\">识别率过低（'+r.ingredients.matched+'/'+r.ingredients.total+'），可能是产品介绍或营销文案。';",
  "    h+='请粘贴包装背面的配料表，通常是「原料组成/配料」开头的列表。</div>';",
  "    h+='</div>';",
  "    var res=$('result');res.innerHTML=h;res.style.display='block';res.scrollIntoView({behavior:'smooth',block:'start'});return;",
  "  }",
  "  var dims=r.score.dims;",
  "  var dimList=DIM_ORDER.map(function(k){var v=dims[k];var pct=Math.round(v.score/v.max*100);return{key:k,label:DIM_LABELS[k],score:v.score,max:v.max,pct:pct,plus:(v.plus||[]).filter(Boolean),minus:(v.minus||[]).filter(Boolean),fillClass:pct>=80?'fill-green':pct>=50?'fill-yellow':'fill-red'};});",
  "  var h='';",
  "  h+='<div class=\"card score-header\"><div class=\"score-badge badge-'+r.score.grade+'\">'+r.score.grade+'级</div>';",
  "  h+='<div class=\"score-num grade-color-'+r.score.grade+'\">'+r.score.total+'<span class=\"unit\">分</span></div>';",
  "  h+='<div class=\"score-label\">'+(r.score.trafficLight?esc(r.score.trafficLight)+' '+esc(r.score.trafficLabel)+' · ':'')+esc(r.score.gradeLabel)+'</div>';",
  "  if(r.meta.product)h+='<div class=\"prod-name\">'+esc(r.meta.product)+'</div>';",
  "  h+='<div class=\"score-meta\">'+(r.meta.species==='猫'?'🐱 猫粮标准':'🐶 狗粮标准')+' · ';if(r.meta.priceHint)h+='💰 ¥'+esc(r.meta.priceHint)+'/斤 · ';h+='匹配 '+esc(r.ingredients.matched)+'/'+esc(r.ingredients.total)+' 成分</div></div>';",
  "  if(r.redLines&&r.redLines.length>0){",
  "    h+='<div class=\"card\" style=\"background:#fce4ec;border:2px solid #ef9a9a\"><div class=\"box-title\" style=\"color:#b71c1c\">🚨 命中红线（'+esc(r.redLines.length)+' 条）</div>';",
  "    r.redLines.forEach(function(rl){h+='<div style=\"font-size:13px;line-height:1.7;color:#b71c1c;margin-bottom:4px\">⛔ <b>'+esc(rl.rule)+'</b>：'+esc(rl.detail)+'</div>';});",
  "    h+='</div>';",
  "  }",
  "  if(r.guarantees){",
  "    var g=r.guarantees;",
  "    h+='<div class=\"card\" style=\"background:#f1f8e9\"><div class=\"box-title\" style=\"color:#558b2f\">📊 营养保证值对照国标（'+esc(g.standardRef)+'·'+esc(g.stageLabel)+'）</div>';",
  "    h+='<table style=\"width:100%;border-collapse:collapse;font-size:12px;margin-top:6px\"><tr><th style=\"padding:5px 8px;text-align:left;color:#999\">指标</th><th style=\"padding:5px 8px;text-align:left;color:#999\">标注值</th><th style=\"padding:5px 8px;text-align:left;color:#999\">国标</th><th style=\"padding:5px 8px;text-align:left;color:#999\">判定</th></tr>';",
  "    g.items.forEach(function(it){var st=it.status==='pass'?'<span style=\"color:#2E7D32;font-weight:600\">✓ 达标</span>':it.status==='fail'?'<span style=\"color:#c62828;font-weight:600\">✗ 未达标</span>':'<span style=\"color:#999\">仅展示</span>';h+='<tr><td style=\"padding:5px 8px;border-top:1px solid #e8f0e0\">'+esc(it.name)+'</td><td style=\"padding:5px 8px;border-top:1px solid #e8f0e0\">'+esc(it.op)+esc(it.value)+'%</td><td style=\"padding:5px 8px;border-top:1px solid #e8f0e0\">'+esc(it.standard||'—')+'</td><td style=\"padding:5px 8px;border-top:1px solid #e8f0e0\">'+st+'</td></tr>';});",
  "    h+='</table>';",
  "    if(g.stageAssumed)h+='<div style=\"font-size:11px;color:#999;margin-top:6px\">未标注适用阶段，按'+esc(g.stageLabel)+'标准判定；幼宠/孕哺期要求更高</div>';",
  "    h+='</div>';",
  "  }",
  "  if(r.compliance&&r.compliance.length>0){",
  "    var issues=r.compliance.filter(function(c){return c.status==='issue';});",
  "    if(issues.length>0){h+='<div class=\"card\" style=\"background:#fff8e1;border:1px solid #ffecb3\"><div class=\"box-title\" style=\"color:#f57f17\">📋 标签合规提示（'+esc(issues.length)+' 项）</div>';issues.forEach(function(c){h+='<div style=\"font-size:12px;line-height:1.6;color:#795548;margin-bottom:3px\">▸ <b>'+esc(c.rule)+'</b>：'+esc(c.detail)+'</div>';});h+='</div>';}",
  "  }",
  "  if(r.speciesNotes&&r.speciesNotes.length>0){h+='<div class=\"card\" style=\"background:#fce4ec;font-size:13px;color:#b71c1c\">⛔ '+r.speciesNotes.map(esc).join('<br>⛔ ')+'</div>';}",
  "  h+='<div class=\"card advice-box\"><div class=\"box-title\" style=\"color:#1565c0\">💬 解读与建议</div>';buildAdvice(r).forEach(function(t){h+='<div class=\"advice-line\">'+t+'</div>';});h+='</div>';",
  "  dimList.forEach(function(d){",
  "    h+='<div class=\"card dim-card\"><div class=\"dim-header\"><span class=\"dim-name\">'+d.label+'</span><span class=\"dim-score\">'+d.score+'/'+d.max+'</span></div>';",
  "    h+='<div class=\"dim-bar\"><div class=\"dim-fill '+d.fillClass+'\" style=\"width:'+d.pct+'%\"></div></div><div class=\"dim-items\">';",
  "    d.plus.forEach(function(p){h+='<div class=\"dim-item good\">✓ '+p+'</div>';});",
  "    d.minus.forEach(function(m){h+='<div class=\"dim-item bad\">✗ '+m+'</div>';});",
  "    h+='</div></div>';",
  "  });",
  "  if(r.warnings.length>0){h+='<div class=\"card warn-box\"><div class=\"box-title warn-title\">⚠️ 需留意的成分</div>';r.warnings.forEach(function(w){h+='<div class=\"box-line\"><b>· '+esc(w.name)+'</b>：'+esc(w.reason)+'</div>';});h+='</div>';}",
  "  if(r.highlights.length>0){h+='<div class=\"card highlight-box\"><div class=\"box-title highlight-title\">✅ 优质成分</div>';r.highlights.forEach(function(x){h+='<div class=\"box-line\"><b>· '+esc(x.name)+'</b>：'+esc(x.note)+'</div>';});h+='</div>';}",
  "  if(r.alternatives&&r.alternatives.length>0){",
  "    h+='<div class=\"card\" style=\"background:#f0f7ff;border:1px solid #d6e4ff\"><div class=\"box-title\" style=\"color:#1565c0\">🔄 同价位更优替代（'+esc(r.alternatives.length)+' 款）</div>';",
  "    r.alternatives.forEach(function(a){h+='<div style=\"display:flex;justify-content:space-between;align-items:center;padding:8px 0;border-bottom:1px dashed #e3ecff;font-size:13px\"><span style=\"font-weight:600;color:#333\">'+esc(a.name)+'</span><span style=\"color:#667;font-size:12px\">'+esc(a.grade)+'级 '+esc(a.score)+'分 · ¥'+esc(a.price)+'/斤 · <b style=\"color:#1565c0\">高 '+esc(a.diff)+' 分</b></span></div>';});",
  "    h+='<div style=\"font-size:11px;color:#9ab;margin-top:6px\">替代产品来自交叉验证产品库，购买链接接入中</div></div>';",
  "  }",
  "  if(r.ingredients.unmatched.length>0){h+='<div class=\"card unmatched-box\">🔍 未识别成分 ('+esc(r.ingredients.unmatched.length)+')：'+r.ingredients.unmatched.map(esc).join('、')+'</div>';}",
  "  if(r.ingredients.ignored&&r.ingredients.ignored.length>0){h+='<div class=\"card unmatched-box\">🗑️ 已自动忽略 '+esc(r.ingredients.ignored.length)+' 项非成分内容（营销描述/标题）</div>';}",
  "  if(r.ingredients.all&&r.ingredients.all.length>0){",
  "    h+='<div class=\"card\"><details><summary>📋 完整成分明细（'+r.ingredients.all.length+' 项 · 绿=安全 黄=留意 橙=风险 灰=未识别）</summary><div class=\"chip-wrap\">';",
  "    r.ingredients.all.forEach(function(i){if(i.ignored)return;var label=i.name+(i.pct!=null?' '+i.pct+'%':'');var cls=i.matched?i.risk:'unknown';h+='<span class=\"chip '+esc(cls)+'\">'+esc(label)+'</span>';});",
  "    h+='</div></details></div>';",
  "  }",
  "  if(r.meta.priceHint&&r.score.total<70){h+='<div class=\"card price-compare\">💡 <b>性价比提示</b>：这个价位可以买到配方更好的产品。</div>';}",
  "  if(r.disclaimer)h+='<div style=\"font-size:11px;color:#bbb;line-height:1.6;margin-top:10px;padding:0 4px\">'+esc(r.disclaimer)+'</div>';",
  "  var res=$('result');res.innerHTML=h;res.style.display='block';res.scrollIntoView({behavior:'smooth',block:'start'});",
  "}"
].join('\n');

const css = `
*,*::before,*::after{box-sizing:border-box;margin:0;padding:0}
body{font-family:-apple-system,BlinkMacSystemFont,"PingFang SC","Microsoft YaHei",sans-serif;background:#f5f5f5;color:#333;line-height:1.6;font-size:14px}
.header{background:linear-gradient(135deg,#4CAF50,#2E7D32);color:#fff;padding:24px 16px 20px;text-align:center}
.header .title{font-size:20px;font-weight:600}.header .subtitle{font-size:12px;opacity:.85;margin-top:4px}
.container{max-width:480px;margin:0 auto;padding:12px}
.card{background:#fff;border-radius:10px;padding:14px;margin-bottom:10px;box-shadow:0 2px 8px rgba(0,0,0,.05)}
.input-card{padding:12px}
.ing-text{width:100%;min-height:100px;padding:12px;border:2px dashed #ddd;border-radius:8px;font-size:14px;line-height:1.6;font-family:inherit;resize:vertical}
.ing-text:focus{outline:none;border-color:#4CAF50}
.price-row{display:flex;gap:8px;margin-top:10px}
.name-input{flex:2;padding:10px;border:1px solid #e5e5e5;border-radius:6px;font-size:13px}
.price-input{flex:1;padding:10px;border:1px solid #e5e5e5;border-radius:6px;font-size:13px}
.actions-row{display:flex;gap:8px;margin-top:10px}
.btn{border:none;border-radius:8px;font-size:14px;padding:10px 0;cursor:pointer;font-weight:500}
.btn-outline{flex:1;background:#fff;color:#888;border:1px solid #e5e5e5}
.btn-outline:hover{background:#f5f5f5}
.btn-primary{width:100%;margin-top:8px;background:#4CAF50;color:#fff;font-size:16px;font-weight:600;padding:12px 0}
.btn-primary:hover{background:#43A047}
.score-header{text-align:center;padding:20px 14px}
.score-badge{display:inline-block;padding:6px 18px;border-radius:20px;font-size:15px;font-weight:700}
.badge-A{background:#e8f5e9;color:#2E7D32}.badge-B{background:#fff8e1;color:#f57f17}.badge-C{background:#fff3e0;color:#e65100}.badge-D{background:#fce4ec;color:#c62828}.badge-F{background:#fce4ec;color:#b71c1c}
.score-num{font-size:48px;font-weight:800;line-height:1.1;margin-top:6px}
.score-num .unit{font-size:18px}
.grade-color-A{color:#2E7D32}.grade-color-B{color:#f57f17}.grade-color-C{color:#e65100}.grade-color-D{color:#c62828}.grade-color-F{color:#b71c1c}
.score-label{font-size:13px;color:#888;margin-top:4px}
.prod-name{font-size:15px;font-weight:600;margin-top:8px}
.score-meta{font-size:12px;color:#999;margin-top:4px}
.dim-card{padding:12px 14px}
.dim-header{display:flex;justify-content:space-between;align-items:center;margin-bottom:6px}
.dim-name{font-size:14px;font-weight:600}.dim-score{font-size:14px;font-weight:700;color:#4CAF50}
.dim-bar{height:7px;background:#eee;border-radius:4px;overflow:hidden;margin-bottom:7px}
.dim-fill{height:100%;border-radius:4px;transition:width .5s ease}
.fill-green{background:#4CAF50}.fill-yellow{background:#ff9800}.fill-red{background:#e53935}
.dim-items{font-size:12px;color:#666}
.dim-item{margin-bottom:3px;line-height:1.5}
.dim-item.good{color:#2E7D32}.dim-item.bad{color:#c62828}
.warn-box{background:#fff8e1}.highlight-box{background:#e8f5e9}.unmatched-box{background:#f5f5f5;font-size:12px;color:#888}.price-compare{background:#e3f2fd;font-size:13px}
.box-title{font-size:14px;font-weight:700;margin-bottom:5px}
.warn-title{color:#e65100}.highlight-title{color:#2E7D32}
.box-line{font-size:13px;line-height:1.6;margin-bottom:3px;color:#555}
.footer{text-align:center;padding:16px 0 24px;font-size:11px;color:#bbb}
.ocr-area{margin-top:10px;border:2px dashed #c8e6c9;border-radius:8px;padding:10px;text-align:center;background:#fbfefb}
.ocr-btn{display:inline-block;padding:9px 20px;background:#fff;border:1px solid #4CAF50;color:#2E7D32;border-radius:8px;font-size:14px;font-weight:600;cursor:pointer}
.ocr-preview{max-width:100%;max-height:200px;border-radius:8px;margin-top:8px;display:none}
.ocr-progress-wrap{height:6px;background:#eee;border-radius:3px;overflow:hidden;margin-top:8px;display:none}
.ocr-progress{height:100%;background:#4CAF50;width:0%;transition:width .3s}
.ocr-status{font-size:12px;color:#666;margin-top:4px}
.species-row{display:flex;gap:8px;margin-bottom:10px}
.species-btn{flex:1;padding:9px 0;border:1px solid #e5e5e5;border-radius:8px;background:#fff;color:#888;font-size:14px;cursor:pointer;font-weight:500}
.species-btn.active{background:#e8f5e9;border-color:#4CAF50;color:#2E7D32;font-weight:600}
.chip-wrap{display:flex;flex-wrap:wrap;gap:6px;margin-top:8px}
.chip{font-size:12px;padding:3px 10px;border-radius:12px;line-height:1.5}
.chip.safe{background:#e8f5e9;color:#2E7D32}
.chip.caution{background:#fff8e1;color:#f57f17}
.chip.warning{background:#fff3e0;color:#e65100}
.chip.banned{background:#fce4ec;color:#b71c1c}
.chip.unknown{background:#f5f5f5;color:#999;border:1px dashed #ddd}
.advice-box{background:#f3f7ff}
.advice-line{font-size:13px;line-height:1.7;color:#445;margin-bottom:4px}
#result{display:none}
#toast{position:fixed;top:16px;left:50%;transform:translateX(-50%);background:#e53935;color:#fff;padding:8px 16px;border-radius:6px;font-size:13px;z-index:99;display:none}
`;

const html = `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width,initial-scale=1.0,maximum-scale=1.0,user-scalable=no">
<title>🐾 宠粮成分分析（测试页）</title>
<style>${css}</style>
</head>
<body>
<div class="header">
  <div class="title">🐾 宠粮成分分析</div>
  <div class="subtitle">粘贴配料表，秒懂你的狗粮/猫粮品质</div>
</div>
<div class="container">
  <div class="card input-card">
    <div class="species-row">
      <button class="species-btn active" id="sp-dog" onclick="setSpecies('犬')">🐶 狗粮</button>
      <button class="species-btn" id="sp-cat" onclick="setSpecies('猫')">🐱 猫粮</button>
    </div>
    <textarea class="ing-text" id="ing" placeholder="在这里粘贴配料表，例如：&#10;鲜鸡肉20%, 鸡肉粉, 糙米15%, 玉米15%, 红薯干10%, 鸡油4%, 牛磺酸, 果寡糖...&#10;（支持逗号、顿号或换行分隔）"></textarea>
    <div class="ocr-area">
      <button class="ocr-btn" id="ocr-btn" onclick="pickPhoto()">📷 拍照 / 上传配料表</button>
      <input type="file" id="photo" accept="image/*" style="display:none" onchange="onPhoto(event)">
      <img class="ocr-preview" id="ocr-preview" alt="配料表预览">
      <div class="ocr-progress-wrap" id="ocr-progress-wrap"><div class="ocr-progress" id="ocr-progress"></div></div>
      <div class="ocr-status" id="ocr-status"></div>
    </div>
    <div class="price-row">
      <input class="name-input" id="name" placeholder="产品名称（选填）">
      <input class="price-input" id="price" placeholder="价格/斤" type="number">
    </div>
    <div class="actions-row">
      <button class="btn btn-outline" onclick="fillExample()">填示例</button>
      <button class="btn btn-outline" onclick="clearAll()">清空</button>
    </div>
    <button class="btn btn-primary" id="analyze-btn" onclick="doAnalyze()">🔍 分析</button>
  </div>
  <div id="result"></div>
  <div class="footer">评分基于配料表透明度，仅供参考 · 不替代兽医专业建议 · 测试页</div>
</div>
<div id="toast"></div>
<script>window.__DICT__ = ${dictJson};</script>
<script>${engine}</script>
<script>${appJs}</script>
</body>
</html>`;

fs.writeFileSync(path.join(root, 'mobile.html'), html, 'utf8');
console.log('生成 mobile.html:', fs.statSync(path.join(root, 'mobile.html')).size, '字节');
