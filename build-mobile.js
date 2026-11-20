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
  "window.PetFoodAnalyzer = PetFoodAnalyzer;",
  "var species='犬';",
  "var ocrBusy=false;",
  "function setSpecies(s){species=s;$('sp-dog').classList.toggle('active',s==='犬');$('sp-cat').classList.toggle('active',s==='猫');if($('search-panel')&&$('search-panel').style.display!=='none'&&typeof doSearch==='function')doSearch();}",
  "// ── 产品搜索（2026-10-04）：不粘配料表也能查 ──",
  "var SEARCH_ITEMS=[];",
  "function curSpecies(){return $('sp-cat').classList.contains('active')?'猫':'犬';}",
  "function setMode(m){",
  "  $('mt-paste').className='mode-tab'+(m==='paste'?' active':'');",
  "  $('mt-search').className='mode-tab'+(m==='search'?' active':'');",
  "  $('paste-panel').style.display=(m==='paste')?'':'none';",
  "  $('search-panel').style.display=(m==='search')?'':'none';",
  "  $('result').style.display='none';",
  "  if(m==='search'){doSearch();}",
  "}",
  "function onSearchInput(){clearTimeout(window.__searchTimer);window.__searchTimer=setTimeout(doSearch,180);}",
  "function doSearch(){",
  "  if(!PetFoodAnalyzer||!PetFoodAnalyzer.searchProducts){$('search-hint').textContent='搜索组件异常：请刷新页面重试';return;}",
  "  var opts={species:curSpecies(),sort:'score',limit:60};",
  "  var pr=($('f-price').value||'').split('-');",
  "  if(pr.length===2&&pr[0]!==''){opts.priceMin=parseInt(pr[0],10);opts.priceMax=parseInt(pr[1],10);}",
  "  var g=$('f-grade').value;if(g)opts.grade=g;",
  "  var r=PetFoodAnalyzer.searchProducts($('search-input').value,opts);",
  "  SEARCH_ITEMS=r.items;",
  "  renderSearch(r);",
  "}",
  "function shortPriceSrc(s){",
  "  if(!s)return '价:来源待补';",
  "  var m=s.match(/^(tmall|jd|taobao|pdd)[-\\/]/i);var plat={tmall:'天猫',jd:'京东',taobao:'淘宝',pdd:'拼多多'};",
  "  if(m){var d=s.match(/(\\d{4})-(\\d{2})-(\\d{2})/)||s.match(/(\\d{4})-(\\d{2})/);return '价:'+plat[m[1].toLowerCase()]+(d?('·'+d[2]+(d[3]?('-'+d[3]):'')):'');}",
  "  if(s.indexOf('历史录入')>=0){var y=s.match(/\\((\\d{4}-\\d{2})\\)/);return '价:'+(y?y[1]:'早期')+'录入';}",
  "  if(s.indexOf('待')===0)return '价:'+s.slice(0,12);",
  "  return '价:'+s.slice(0,14);",
  "}",
  "function renderSearch(r){",
  "  var box=$('search-results'),hint=$('search-hint');",
  "  if(!r.items.length){",
  "    box.innerHTML='<div class=\"sr-empty\">没找到匹配产品<br>试试只搜品牌名，如「皇家」「渴望」「麦富迪」</div>';",
  "    hint.innerHTML='当前筛选下无结果 · 可切换物种或放宽价位';",
  "    return;",
  "  }",
  "  var h='';",
  "  for(var i=0;i<r.items.length;i++){",
  "    var p=r.items[i];",
  "    h+='<div class=\"sr-item\" onclick=\"pickProduct('+i+')\">'",
  "      +'<div class=\"sr-name\">'+esc(p.name)+'</div>'",
  "      +'<div class=\"sr-meta\"><div class=\"sr-score grade-color-'+esc(p.grade)+'\">'+p.score+p.grade+'</div>'",
  "      +'<div class=\"sr-sub\">'+(p.price!=null?'¥'+p.price:'价格待补')+' · '+esc(p.species)+(p.price!=null?'<span class=\"sr-src\">'+esc(shortPriceSrc(p.priceSource))+'</span>':'')+'</div></div></div>';",
  "  }",
  "  box.innerHTML=h;",
  "  hint.innerHTML='找到 <b>'+r.total+'</b> 款'+(r.total>r.items.length?('（显示前 '+r.items.length+' 款）'):'')+(r.loose?' · 已放宽匹配':'')+(r.speciesNote?(' · '+esc(r.speciesNote)):'')+' · 点任意一条直接出报告';",
  "}",
  "function pickProduct(i){",
  "  var it=SEARCH_ITEMS[i];if(!it)return;",
  "  var full=(PetFoodAnalyzer.productLib||[]).filter(function(p){return p.name===it.name;})[0];",
  "  if(!full||!full.ingredients){toast('该产品暂无完整配料表');return;}",
  "  $('ing').value=full.ingredients;",
  "  $('name').value=full.name;",
  "  $('price').value=(full.price!=null?full.price:'');",
  "  setSpecies(full.species);",
  "  doAnalyze();",
  "}",
  "// ── 拍照识别（Tesseract.js CDN 懒加载）──",
  "var tesseractLoading=null;",
  "function loadTesseract(){",
  "  if(window.Tesseract)return Promise.resolve();",
  "  if(tesseractLoading)return tesseractLoading;",
  "  ocrStatus('正在下载 OCR 引擎（国内 CDN 偶尔慢，约 1-2 分钟）…',0.05);",
  "  tesseractLoading=new Promise(function(resolve,reject){",
  "    var done=false;",
  "    var finish=function(fn){if(done)return;done=true;fn();};",
  "    var timer=setTimeout(function(){finish(function(){reject(new Error('OCR 引擎下载超时（建议手动粘贴配料表文字，OCR 在国内网络不稳定）'));});},90000);",
  "    var s=document.createElement('script');",
  "    s.src='https://cdn.jsdelivr.net/npm/tesseract.js@5/dist/tesseract.min.js';",
  "    s.onload=function(){clearTimeout(timer);finish(function(){ocrStatus('OCR 引擎就绪，正在下载中文语言包（约2MB）…',0.15);resolve();});};",
  "    s.onerror=function(){clearTimeout(timer);finish(function(){reject(new Error('OCR 引擎加载失败（国内访问 jsdelivr CDN 不稳定，建议手动粘贴配料表）'));});};",
  "    document.head.appendChild(s);",
  "  });",
  "  return tesseractLoading;",
  "}",
  "function pickPhoto(){$('photo').click();}",
  "function ocrStatus(msg,pct){$('ocr-status').textContent=msg||'';var w=$('ocr-progress-wrap');if(pct==null){w.style.display='none';return;}w.style.display='block';$('ocr-progress').style.width=Math.round(pct*100)+'%';}",
  "async function onPhoto(ev){",
  "  var file=ev.target.files&&ev.target.files[0];ev.target.value='';if(!file)return;",
  "  if(file.size>15*1024*1024){toast('图片过大（>15MB）');return;}",
  "  $('ocr-preview').src=URL.createObjectURL(file);$('ocr-preview').style.display='block';$('preview-close').style.display='flex';",
  "  ocrBusy=true;",
  "  try{",
  "    ocrStatus('准备 OCR…',0);",
  "    await loadTesseract();",
  "    // 180s 兜底超时：语言包下载或识别卡住时不再死等",
  "    var timeoutId=setTimeout(function(){ocrStatus('⏳ 识别超时（OCR 国内网络不稳定），可手动粘贴配料表',null);ocrBusy=false;$('ocr-btn').disabled=false;},180000);",
  "    var result=await Tesseract.recognize(file,'chi_sim',{logger:function(m){if(m.status==='recognizing text')ocrStatus('识别中… '+Math.round(m.progress*100)+'%',m.progress);else if(m.status==='loading language traineddata')ocrStatus('下载中文语言包…'+Math.round(m.progress*100)+'%',m.progress*0.3);}});",
  "    clearTimeout(timeoutId);",
  "    var text=(result.data.text||'').trim();",
  "    if(!text){ocrStatus('❌ 未识别到文字，请换一张更清晰、光线充足的照片重试',null);toast('未识别到文字，请重试');return;}",
  "    $('ing').value=text;",
  "    // OCR 成功后立即调用引擎抓取产品名+价格，直接更新输入框（避免下次点分析前显示旧值）",
  "    try{var r0=PetFoodAnalyzer.analyze(text,{species:species});if(r0.meta){if(r0.meta.detectedName&&!$('name').value.trim()){$('name').value=r0.meta.detectedName;}if(r0.meta.detectedPrice!=null&&!$('price').value.trim()){$('price').value=r0.meta.detectedPrice;}}}catch(e){}",
  "    var conf=Math.round(result.data.confidence||0);",
  "    window.__fromOCR=true;",
  "    if(conf<75){ocrStatus('⚠️ 识别完成，但置信度只有 '+conf+'%（偏低）。照片容易把字认错，会产生大量「未识别成分」——建议改用微信「长按图片 → 提取文字」重新粘贴',null);toast('识别置信度偏低，建议改用微信提取文字');}",
  "    else{ocrStatus('✅ 识别完成（置信度 '+conf+'%），请核对文字后点分析',null);toast('识别完成，请核对文字');}",
  "    toast('识别完成，请核对文字');",
  "  }catch(e){ocrStatus('❌ '+(e.message||'识别失败，请手动粘贴配料表'),null);}",
  "  finally{ocrBusy=false;}",
  "}",
  "var DIM_LABELS={protein:'蛋白质量',carb:'碳水质量',additive:'添加剂安全',transparency:'透明度',functional:'功能性'};",
  "var DIM_ORDER=['protein','carb','additive','transparency','functional'];",
  "var EXAMPLE='鲜鸡肉62%, 鲜鸭肉8%, 鲜鸡肝8%, 马铃薯全粉7%, 鸡油4%, 三文鱼油2%, 牛磺酸, 果寡糖';",
  "function $(id){return document.getElementById(id);}",
  "function esc(s){return String(s==null?'':s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/\"/g,'&quot;').replace(/'/g,'&#39;');}",
  "function toast(msg,ok){var t=$('toast');t.textContent=msg;t.style.background=ok?'#3B8F4E':'';t.style.display='block';setTimeout(function(){t.style.display='none';},2500);}",
  "function fillExample(){$('ing').value=EXAMPLE;$('name').value='示例 · 鲜朗低温烘焙';$('price').value='33';}",
  "function clearPhoto(){$('photo').value='';$('ocr-preview').src='';$('ocr-preview').style.display='none';$('preview-close').style.display='none';$('ocr-status').textContent='';$('ocr-progress-wrap').style.display='none';}",
  "function clearAll(){clearPhoto();$('ing').value='';$('name').value='';$('price').value='';$('result').style.display='none';}",
  "var MINUS_EXPLAIN=[",
  "  [/未识别/,'成分库暂未收录这个名称，不代表有害，建议对照包装原文核对'],",
  "  [/BHA|BHT/,'IARC 2B 类合成抗氧化剂，安全性有争议，高端粮普遍改用天然防腐'],",
  "  [/动物水解物/,'水解蛋白是风味/诱食成分，标签应标「复合调味料」；属标注问题，不是安全问题'],",
  "  [/诱食剂|口味增强/,'靠风味物质刺激食欲，可能掩盖原料品质不足'],",
  "  [/肉骨粉|来源未标|不标来源/,'未写清具体动物种类，属「标注透明度」问题；不代表原料有害'],",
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
  "  if(r.meta&&r.meta.detectedName&&!name){$('name').value=r.meta.detectedName;}",
  "  if(r.meta&&isNaN(price)){if(r.meta.priceHint!=null&&(r.meta.priceSource==='text'||r.meta.priceSource==='library')){$('price').value=r.meta.priceHint;}}",
  "  render(r);",
  "}",
  "function render(r){",
  "  window.__lastResult=r;",
  "  try{if(window.__wbTrackAnalyze)window.__wbTrackAnalyze(r.meta&&r.meta.species, r.ingredients&&r.ingredients.matched);}catch(e){}",
  "  // 不适用输入（零食/处方粮）单独提示，不走「不像配料表」分支（2026-11-16 真浏览器修复）",
  "  if(r.error){",
  "    var eh='<div class=\"card\" style=\"background:#fff3e0;border:2px solid #ffb74d\"><div class=\"box-title\" style=\"color:#e65100\">🚫 '+esc(r.error)+'</div>';",
  "    eh+='<div class=\"advice-line\"><b>'+esc(r.report||'')+'</b></div>';",
  "    eh+='<div class=\"advice-line\" style=\"margin-top:8px\">如果你要查的是<strong>主粮</strong>（干粮 / 主食罐 / 主食冻干），请重新粘贴包装背面的「原料组成 / 配料」那一段。</div></div>';",
  "    var eres=$('result');eres.innerHTML=eh;eres.style.display='block';eres.scrollIntoView({behavior:'smooth',block:'start'});",
  "    return;",
  "  }",
  "  if(r.notIngredients){",
  "    var h='<div class=\"card\" style=\"background:#fff3e0;border:1px solid #ffe0b2\"><div class=\"box-title\" style=\"color:#e65100\">⚠️ 这段文字看起来不是配料表</div>';",
  "    h+='<div class=\"advice-line\">识别率过低（'+r.ingredients.matched+'/'+r.ingredients.total+'），可能是产品介绍或营销文案。';",
  "    h+='请粘贴包装背面的配料表，通常是「原料组成/配料」开头的列表。</div>';",
  "    h+='</div>';",
  "    var res=$('result');res.innerHTML=h;res.style.display='block';res.scrollIntoView({behavior:'smooth',block:'start'});return;",
  "  }",
  "  if(r.reliability==='unusable'){",
  "    var h2='';",
  "    h2+='<div class=\"card\" style=\"background:#fff3e0;border:2px solid #ffb74d\"><div class=\"box-title\" style=\"color:#e65100\">🚫 识别质量过低，本次不出评分</div>';",
  "    if(r.reliabilityNote)h2+='<div class=\"advice-line\"><b>'+esc(r.reliabilityNote)+'</b></div>';",
  "    h2+='<div class=\"advice-line\" style=\"margin-top:8px\"><b>最常见的原因</b>：拍照/截图识别出错 —— 错字会让成分查不到，例如「鲜鸭肉」被认成「鲜笛肉」；双栏排版的包装还会把左右两栏拼成一行。</div>';",
  "    h2+='<div class=\"advice-line\" style=\"margin-top:6px\">✅ <b>建议这样做</b>：在微信里<b>长按图片 → 提取文字</b>，把文字粘贴到输入框重新分析（准确率远高于本工具内置 OCR）；或手动粘贴完整配料表。</div>';",
  "    if(r.ingredients.unmatched.length>0){h2+='<div class=\"advice-line\" style=\"margin-top:8px;font-size:12px;color:#999\">疑似识别不清的词（'+esc(r.ingredients.unmatched.length)+' 个，仅供你对照包装核对）：</div><div class=\"chip-wrap\">'+r.ingredients.unmatched.slice(0,30).map(function(w){return '<span class=\"chip unknown\">'+esc(w)+'</span>';}).join('')+'</div>';}",
  "    h2+='</div>';",
  "    var res2=$('result');res2.innerHTML=h2;res2.style.display='block';res2.scrollIntoView({behavior:'smooth',block:'start'});return;",
  "  }",
  "  var dims=r.score.dims;",
  "  var dimList=DIM_ORDER.map(function(k){var v=dims[k];var pct=Math.round(v.score/v.max*100);return{key:k,label:DIM_LABELS[k],score:v.score,max:v.max,pct:pct,plus:(v.plus||[]).filter(Boolean),minus:(v.minus||[]).filter(Boolean),fillClass:pct>=80?'fill-green':pct>=50?'fill-yellow':'fill-red'};});",
  "  var h='';var FACE={A:'😄',B:'😊',C:'😐',D:'😟',F:'😢'};",
  "  h+='<div class=\"card score-header\"><div class=\"score-badge badge-'+r.score.grade+'\">'+r.score.grade+'级</div>';",
  "  h+='<div class=\"score-num grade-color-'+r.score.grade+'\">'+r.score.total+'<span class=\"unit\">/ 110 分</span> <span style=\"font-size:34px;vertical-align:middle\">'+(FACE[r.score.grade]||'😐')+'</span></div>';",
  "  h+='<div class=\"score-label\">'+(r.score.trafficLight?esc(r.score.trafficLight)+' '+esc(r.score.trafficLabel)+' · ':'')+esc(r.score.gradeLabel)+'</div>';",
  "  if(r.meta.product)h+='<div class=\"prod-name\">'+esc(r.meta.product)+'</div>';",
  "  h+='<div class=\"score-meta\">'+(r.meta.species==='猫'?'🐱 猫粮标准':'🐶 狗粮标准')+' · ';if(r.meta.priceHint)h+='💰 ¥'+esc(r.meta.priceHint)+'/斤 · ';h+='匹配 '+esc(r.ingredients.matched)+'/'+esc(r.ingredients.total)+' 成分</div>';",
  "  h+='<div class=\"source-line\">';",
  "  h+='📄 配料表来源：'+((r.meta.ingredientSource&&r.meta.ingredientSource.type==='library')?'品牌官网/官方资料采集':'你粘贴的文本')+' · 以包装实物为准';",
  "  if(r.meta.priceHint!=null){var _psd=r.meta.priceSource==='library'&&r.meta.priceSourceDetail?esc(r.meta.priceSourceDetail):(r.meta.priceSource==='text'?'从你粘贴的文本中识别':'你填写的价格');h+='<br>💰 价格来源：'+_psd+(_psd.indexOf('仅供参考')<0&&r.meta.priceSource!=='user'?' · 仅供参考，以电商实时售价为准':'');}",
  "  h+='</div>';",
  "  h+='<div class=\"report-bar\"><button class=\"btn btn-primary\" style=\"margin-top:0\" onclick=\"copyReport()\">📋 复制报告（可直接发微信）</button></div>';",
  "  h+='</div>';",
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
  "  if(r.speciesNotes&&r.speciesNotes.length>0){h+='<div class=\"card\" style=\"background:#e3f2fd;border:1px solid #90caf9;font-size:13px;color:#1565c0\">💡 '+r.speciesNotes.map(esc).join('<br>💡 ')+'</div>';}",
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
  "    if(r.alternatives[0]&&r.alternatives[0].note){h+='<div style=\"font-size:12px;color:#1565c0;background:#e8f1ff;padding:6px 10px;border-radius:6px;margin:4px 0 6px\">💡 '+esc(r.alternatives[0].note)+'</div>';}",
  "    r.alternatives.forEach(function(a){h+='<div style=\"display:flex;justify-content:space-between;align-items:center;padding:8px 0;border-bottom:1px dashed #e3ecff;font-size:13px\"><span style=\"font-weight:600;color:#333\">'+esc(a.name)+'</span><span style=\"color:#667;font-size:12px\">'+esc(a.grade)+'级 '+esc(a.score)+'分 · ¥'+esc(a.price)+'/斤 · <b style=\"color:#1565c0\">'+(a.diff>0?'高 '+esc(a.diff)+' 分':'分相近')+'</b></span></div>';});",
  "    h+='<div style=\"font-size:11px;color:#9ab;margin-top:6px\">替代产品来自交叉验证产品库，购买链接接入中</div></div>';",
  "  }",
  "  if(r.ingredients.unmatched.length>0){",
  "    if(window.__fromOCR&&r.ingredients.unmatched.length>=6){h+='<div class=\"card\" style=\"background:#fff8e1;border:1px solid #ffe082\"><div class=\"box-title\" style=\"color:#e65100\">📷 未识别成分偏多，很可能是照片认错字</div><div class=\"advice-line\">这些词在成分字典里查不到，通常不是新成分，而是照片把字认错了 —— 例如「鲜鸭肉」认成「鲜笛肉」、双栏包装还会把左右两栏拼成一行。</div><div class=\"advice-line\">✅ <b>更准的做法</b>：在微信里<b>长按图片 → 提取文字</b>，把文字粘贴到输入框重新分析。</div></div>';}",
  "    h+='<div class=\"card unmatched-box\">🔍 未识别成分 ('+esc(r.ingredients.unmatched.length)+')：'+r.ingredients.unmatched.map(esc).join('、')+'</div>';",
  "  }",
  "  if(r.ingredients.ignored&&r.ingredients.ignored.length>0){h+='<div class=\"card unmatched-box\">🗑️ 已自动忽略 '+esc(r.ingredients.ignored.length)+' 项非成分内容（营销描述/标题）</div>';}",
  "  if(r.ingredients.all&&r.ingredients.all.length>0){",
  "    h+='<div class=\"card\"><details><summary>📋 完整成分明细（'+r.ingredients.all.length+' 项 · 绿=安全 黄=留意 橙=风险 灰=未识别）</summary><div class=\"chip-wrap\">';",
  "    r.ingredients.all.forEach(function(i){if(i.ignored)return;var label=i.name+(i.pct!=null?' '+i.pct+'%':'');var cls=i.matched?i.risk:'unknown';h+='<span class=\"chip '+esc(cls)+'\">'+esc(label)+'</span>';});",
  "    h+='</div></details></div>';",
  "  }",
  "  if(r.meta.priceHint&&r.score.total<70){h+='<div class=\"card price-compare\">💡 <b>性价比提示</b>：这个价位可以买到配方更好的产品。</div>';}",
  "  if(r.disclaimer)h+='<div style=\"font-size:11px;color:#bbb;line-height:1.6;margin-top:10px;padding:0 4px\">'+esc(r.disclaimer)+'</div>';",
  "  var res=$('result');res.innerHTML=h;res.style.display='block';res.scrollIntoView({behavior:'smooth',block:'start'});",
  "}",
  "function reportText(){var r=window.__lastResult;if(!r)return '';return (PetFoodAnalyzer&&PetFoodAnalyzer.buildReportText)?PetFoodAnalyzer.buildReportText(r):'';}",
  "function copyText(text){if(navigator.clipboard&&navigator.clipboard.writeText&&window.isSecureContext){return navigator.clipboard.writeText(text);}return new Promise(function(resolve,reject){try{var ta=document.createElement('textarea');ta.value=text;ta.style.cssText='position:fixed;top:0;left:-9999px;opacity:0';var isIOS=/iPad|iPhone|iPod/.test(navigator.userAgent);if(isIOS){ta.contentEditable='true';ta.readOnly=false;}else{ta.setAttribute('readonly','');}document.body.appendChild(ta);ta.focus();ta.select();if(ta.setSelectionRange)ta.setSelectionRange(0,text.length);var ok=document.execCommand('copy');document.body.removeChild(ta);ok?resolve():reject(new Error('execCommand copy failed'));}catch(e){reject(e);}});}",
  "function copyReport(){var t=reportText();if(!t){toast('暂无报告，请先分析');return;}if(window.__lastResult&&window.__lastResult.reliability==='unusable'){toast('识别质量过低，请先修正配料表再复制报告');return;}copyText(t).then(function(){toast('✅ 已复制全部内容，去微信粘贴即可',true);}).catch(function(){showReportBox(t);});}",
  "function showReportBox(t){var m=$('report-modal');$('report-text').value=t;m.style.display='flex';var ta=$('report-text');ta.focus();ta.select();}",
  "function closeReportBox(){$('report-modal').style.display='none';}",
  "// ── 底部联系/反馈（2026-11-20）──",
  "var WX_ID='ShenZhen-GG663';",
  "function initWx(){try{var el=$('wx-text');if(el)el.textContent=WX_ID;var els=document.querySelectorAll('.wx-inline,.fbd-wx');for(var i=0;i<els.length;i++)els[i].textContent=WX_ID;}catch(e){}}",
  "initWx();",
  "function copyWx(){try{copyText(WX_ID).then(function(){toast('微信号已复制，去微信加我',true);}).catch(function(){toast('复制失败，微信号：'+WX_ID);});try{if(window.__wbTrackEvent)window.__wbTrackEvent('wx_copy');}catch(e){}}catch(e){}}",
  "function fbPick(btn){try{var bs=document.querySelectorAll('#fb-types button');for(var i=0;i<bs.length;i++)bs[i].classList.remove('active');btn.classList.add('active');}catch(e){}}",
  "function fbCut(s,n){try{var a=Array.from(s);return a.length>n?a.slice(0,n).join(''):s;}catch(e){return s.slice(0,n);}}",
  "function sendFeedback(){try{var now=Date.now();if(window.__fbLast&&now-window.__fbLast<60000){toast('刚收到一条，先别急，过一分钟再提');return;}var t=document.querySelector('#fb-types button.active');if(!t){toast('先选一个问题类型');return;}var c=fbCut(($('fb-content').value||'').trim(),300);var ct=fbCut(($('fb-contact').value||'').trim(),60);window.__fbLast=now;try{if(window.__wbTrackEvent)window.__wbTrackEvent('feedback',{type:t.getAttribute('data-t'),content:c,contact:ct});}catch(e){}if(!window.__fbDoneShown){window.__fbDoneShown=true;showFbDone();}else{toast('✅ 收到，谢谢！想更快得到回复，加微信 '+WX_ID,true);}var b=$('fb-submit');b.disabled=true;setTimeout(function(){try{$('fb-submit').disabled=false;}catch(e){}},60000);$('fb-content').value='';$('fb-contact').value='';}catch(e){}}",
  "function showFbDone(){try{$('fb-done-modal').style.display='flex';}catch(e){}}",
  "function closeFbDone(){try{$('fb-done-modal').style.display='none';}catch(e){}}"
].join('\n');

const css = `
*,*::before,*::after{box-sizing:border-box;margin:0;padding:0}
body{font-family:-apple-system,BlinkMacSystemFont,"PingFang SC","Microsoft YaHei",sans-serif;background:#FFF7EC;color:#4A3B32;line-height:1.6;font-size:14px}
.header{background:#FF8A5C;color:#fff;padding:24px 16px 44px;text-align:center;position:relative;overflow:hidden}
.header::after{content:"🐾";position:absolute;right:-6px;bottom:-14px;font-size:64px;opacity:.18;transform:rotate(-18deg)}
.header .title{font-size:20px;font-weight:600}.header .subtitle{font-size:12px;opacity:.9;margin-top:4px}
.container{max-width:480px;margin:0 auto;padding:12px}
.card{background:#fff;border-radius:20px;padding:14px;margin-bottom:12px;border:0.5px solid #F0E4D6}
.input-card{padding:12px}
.ing-text{width:100%;min-height:100px;padding:12px;border:2px dashed #F0C9A8;border-radius:14px;font-size:14px;line-height:1.6;font-family:inherit;resize:vertical;background:#FFFCF7}
.ing-text:focus{outline:none;border-color:#FF8A5C}
.price-row{display:flex;gap:8px;margin-top:10px}
.name-input{flex:2;padding:10px;border:1px solid #F0E4D6;border-radius:10px;font-size:13px;background:#FFFCF7}
.price-input{flex:1;padding:10px;border:1px solid #F0E4D6;border-radius:10px;font-size:13px;background:#FFFCF7}
.actions-row{display:flex;gap:8px;margin-top:10px}
.btn{border:none;border-radius:14px;font-size:14px;padding:10px 0;cursor:pointer;font-weight:500}
.btn-outline{flex:1;background:#fff;color:#B08D70;border:1px solid #F0E4D6}
.btn-outline:hover{background:#FFF3E8}
.btn-primary{width:100%;margin-top:8px;background:#FF8A5C;color:#fff;font-size:16px;font-weight:600;padding:12px 0;border-radius:14px}
.btn-primary:hover{background:#F0764A}
.report-bar{display:flex;gap:8px;margin-top:14px;padding-top:12px;border-top:1px dashed #F0E4D6}
.report-bar .btn{flex:1}
#report-modal{position:fixed;inset:0;background:rgba(60,45,35,.55);display:none;align-items:center;justify-content:center;z-index:99;padding:16px}
#report-modal .rm-box{background:#fff;border-radius:16px;width:100%;max-width:560px;max-height:82vh;display:flex;flex-direction:column;overflow:hidden}
#report-modal .rm-head{padding:12px 16px;font-weight:600;color:#5C4636;border-bottom:1px solid #F0E4D6;display:flex;justify-content:space-between;align-items:center}
#report-modal .rm-head .x{cursor:pointer;color:#B08D70;font-size:18px;line-height:1}
#report-modal textarea{flex:1;border:0;padding:14px 16px;font-size:13px;line-height:1.75;resize:none;outline:none;font-family:inherit;background:#FFFDFA;color:#3D342B;min-height:320px}
#report-modal .rm-foot{padding:10px 16px;border-top:1px solid #F0E4D6}
.score-header{text-align:center;padding:20px 14px}
.score-badge{display:inline-block;padding:6px 18px;border-radius:20px;font-size:15px;font-weight:700}
.badge-A{background:#EAF6E5;color:#4E8A3A}.badge-B{background:#FFF3D6;color:#D8910B}.badge-C{background:#FFEBDD;color:#E6731E}.badge-D{background:#FDE4E4;color:#C6403B}.badge-F{background:#FDE4E4;color:#B3261E}
.score-num{font-size:48px;font-weight:800;line-height:1.1;margin-top:6px}
.score-num .unit{font-size:18px}
.grade-color-A{color:#4E8A3A}.grade-color-B{color:#D8910B}.grade-color-C{color:#E6731E}.grade-color-D{color:#C6403B}.grade-color-F{color:#B3261E}
.score-label{font-size:13px;color:#B08D70;margin-top:4px}
.prod-name{font-size:15px;font-weight:600;margin-top:8px}
.score-meta{font-size:12px;color:#B08D70;margin-top:4px}
.source-line{font-size:11px;color:#9a8c80;margin-top:6px;line-height:1.7;border-top:1px dashed #F0E4D6;padding-top:6px}
.sr-src{display:block;font-size:10px;color:#b3a294;font-weight:400;margin-top:2px}
.dim-card{padding:12px 14px}
.dim-header{display:flex;justify-content:space-between;align-items:center;margin-bottom:6px}
.dim-name{font-size:14px;font-weight:600}.dim-score{font-size:14px;font-weight:700;color:#E86A33}
.dim-bar{height:8px;background:#FFF0E0;border-radius:6px;overflow:hidden;margin-bottom:7px}
.dim-fill{height:100%;border-radius:6px;transition:width .5s ease}
.fill-green{background:#7EC96A}.fill-yellow{background:#FFB74D}.fill-red{background:#FF7A6E}
.dim-items{font-size:12px;color:#7A6A5D}
.dim-item{margin-bottom:3px;line-height:1.5}
.dim-item.good{color:#4E8A3A}.dim-item.bad{color:#C6403B}
.warn-box{background:#FFF8EC}.highlight-box{background:#F3FAEF}.unmatched-box{background:#FBF6F0;font-size:12px;color:#B08D70}.price-compare{background:#E8F4FD;font-size:13px}
.box-title{font-size:14px;font-weight:700;margin-bottom:5px}
.warn-title{color:#D8910B}.highlight-title{color:#4E8A3A}
.box-line{font-size:13px;line-height:1.6;margin-bottom:3px;color:#6A5A4D}
/* ── 底部联系/反馈区（2026-11-20）── */
.fb-card{background:#FFF8EC;margin-top:12px}
.fb-card summary{font-size:14px;font-weight:700;cursor:pointer;color:#5C4A3D}
.fb-hint{font-size:13px;line-height:1.7;color:#5C4A3D;margin-top:10px}
.wx-row{display:flex;align-items:center;gap:8px;margin-top:8px}
.wx-chip{flex:1;min-width:0;background:#fff;border:1px dashed #F0C9A8;border-radius:12px;padding:9px 12px;font-size:13px;color:#4A3B32;font-weight:600;text-align:center;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.wx-copy{flex:0 0 auto;border:1px solid #FF8A5C;background:#fff;color:#E86A33;border-radius:12px;padding:9px 14px;font-size:13px;font-weight:600;cursor:pointer;font-family:inherit}
.fb-div{border-top:1px dashed #F0E4D6;margin-top:14px;padding-top:12px}
.fb-label{font-size:12px;color:#B08D70;margin-bottom:6px}
.fb-type{display:flex;flex-wrap:wrap;gap:6px}
.fb-type button{padding:7px 12px;border:1px solid #F0E4D6;border-radius:14px;background:#fff;color:#B08D70;font-size:13px;cursor:pointer;font-family:inherit}
.fb-type button.active{background:#FF8A5C;border-color:#FF8A5C;color:#fff;font-weight:600}
.fb-text{width:100%;min-height:72px;margin-top:8px;padding:10px;border:1px solid #F0E4D6;border-radius:12px;font-size:13px;line-height:1.6;font-family:inherit;resize:vertical;background:#FFFCF7}
.fb-contact{width:100%;margin-top:8px;padding:10px;border:1px solid #F0E4D6;border-radius:12px;font-size:13px;background:#FFFCF7;font-family:inherit}
.fb-text:focus,.fb-contact:focus{outline:none;border-color:#FF8A5C}
.fb-submit{width:100%;margin-top:10px}
.fb-note{font-size:11px;color:#C4B6A8;line-height:1.6;margin-top:8px}
/* ── 反馈成功弹层（2026-11-20）── */
#fb-done-modal{position:fixed;inset:0;background:rgba(60,45,35,.55);display:none;align-items:center;justify-content:center;z-index:99;padding:16px}
#fb-done-modal .fbd-box{background:#fff;border-radius:16px;width:100%;max-width:400px;padding:20px 16px;text-align:center}
#fb-done-modal .fbd-title{font-size:16px;font-weight:700;color:#5C4636}
#fb-done-modal .fbd-text{font-size:13px;line-height:1.7;color:#8A6D4D;margin-top:8px}
#fb-done-modal .wx-row{margin-top:12px}
#fb-done-modal .fbd-wx{flex:1;min-width:0;background:#FFFCF7;border:1px dashed #F0C9A8;border-radius:12px;padding:9px 12px;font-size:13px;color:#4A3B32;font-weight:600;text-align:center;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
#fb-done-modal .fbd-skip{margin-top:12px;font-size:12px;color:#C4B6A8;cursor:pointer;background:none;border:none;font-family:inherit;text-decoration:underline}
.footer{text-align:center;padding:16px 0 24px;font-size:11px;color:#C4B6A8}
.ocr-area{margin-top:10px;border:2px dashed #F0C9A8;border-radius:14px;padding:10px;text-align:center;background:#FFFCF7}
.ocr-btn{display:inline-block;padding:9px 20px;background:#fff;border:1px solid #FF8A5C;color:#E86A33;border-radius:14px;font-size:14px;font-weight:600;cursor:pointer}
.ocr-preview{max-width:100%;max-height:200px;border-radius:14px;margin-top:8px;display:none}
.preview-wrap{position:relative;display:inline-block;max-width:100%}
.preview-close{position:absolute;top:2px;right:2px;width:26px;height:26px;border-radius:50%;border:none;background:rgba(0,0,0,.55);color:#fff;font-size:15px;line-height:1;cursor:pointer;display:none;align-items:center;justify-content:center}
.ocr-progress-wrap{height:6px;background:#FFF0E0;border-radius:3px;overflow:hidden;margin-top:8px;display:none}
.ocr-progress{height:100%;background:#FF8A5C;width:0%;transition:width .3s}
.ocr-status{font-size:12px;color:#B08D70;margin-top:4px}
.species-row{display:flex;gap:8px;margin-bottom:10px}
/* ── 产品搜索（2026-10-04）── */
.mode-tabs{display:flex;gap:8px;margin-bottom:10px}
.mode-tab{flex:1;padding:10px 0;border:1px solid #F0E4D6;border-radius:14px;background:#fff;color:#B08D70;font-size:14px;font-weight:500;cursor:pointer}
.mode-tab.active{background:#FF8A5C;border-color:#FF8A5C;color:#fff;font-weight:600}
.search-row{display:flex;align-items:center;gap:8px;background:#FFFCF7;border:2px solid #F0C9A8;border-radius:14px;padding:6px 6px 6px 14px}
.search-row:focus-within{border-color:#FF8A5C;box-shadow:0 0 0 3px rgba(255,138,92,.12)}
.search-input{flex:1;min-width:0;border:none;outline:none;background:transparent;font-size:14px;padding:8px 0;font-family:inherit;color:#4A3B2F}
.search-btn{flex:0 0 auto;border:none;background:#FF8A5C;color:#fff;font-size:14px;font-weight:700;padding:10px 20px;border-radius:10px;font-family:inherit;cursor:pointer}
.search-btn:active{background:#E86A33}
.search-filters{display:flex;gap:6px;margin-top:8px;flex-wrap:wrap}
.search-filters select{flex:1;min-width:86px;padding:8px 6px;border:1px solid #F0E4D6;border-radius:10px;font-size:12px;background:#FFFCF7;color:#5C4A3D}
.search-hint{font-size:12px;color:#B08D70;margin-top:8px}
.search-hint b{color:#E86A33}
.search-results{margin-top:10px;max-height:440px;overflow-y:auto}
.sr-item{display:flex;justify-content:space-between;align-items:center;gap:10px;padding:10px 12px;border:1px solid #F0E4D6;border-radius:14px;margin-bottom:8px;background:#fff;cursor:pointer}
.sr-item:active{background:#FFF3E8;border-color:#FF8A5C}
.sr-name{font-size:13px;font-weight:500;flex:1;line-height:1.4}
.sr-meta{text-align:right;white-space:nowrap}
.sr-score{font-size:16px;font-weight:700}
.sr-sub{font-size:11px;color:#B08D70;margin-top:1px}
.sr-empty{text-align:center;color:#B08D70;font-size:13px;padding:24px 8px;line-height:1.8}
.species-btn{flex:1;padding:9px 0;border:1px solid #F0E4D6;border-radius:14px;background:#fff;color:#B08D70;font-size:14px;cursor:pointer;font-weight:500}
.species-btn.active{background:#FF8A5C;border-color:#FF8A5C;color:#fff;font-weight:600}
.chip-wrap{display:flex;flex-wrap:wrap;gap:6px;margin-top:8px}
.chip{font-size:12px;padding:3px 10px;border-radius:14px;line-height:1.5}
.chip.safe{background:#EAF6E5;color:#4E8A3A}
.chip.caution{background:#FFF3D6;color:#D8910B}
.chip.warning{background:#FFEBDD;color:#E6731E}
.chip.banned{background:#FDE4E4;color:#B3261E}
.chip.unknown{background:#FBF6F0;color:#B08D70;border:1px dashed #EADDD0}
.advice-box{background:#FFF3E8}
.advice-line{font-size:13px;line-height:1.7;color:#5C4A3D;margin-bottom:4px}
#result{display:none}
#toast{position:fixed;top:16px;left:50%;transform:translateX(-50%);background:#E24B4A;color:#fff;padding:8px 16px;border-radius:10px;font-size:13px;z-index:100;display:none}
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
  <div class="subtitle">粘贴配料表，秒懂你家毛孩子的口粮 🐶🐱</div>
</div>
<div class="container">
  <div class="card input-card">
    <div class="mode-tabs">
      <button class="mode-tab active" id="mt-paste" onclick="setMode('paste')">📝 粘配料表</button>
      <button class="mode-tab" id="mt-search" onclick="setMode('search')">🔎 搜产品</button>
    </div>
    <div class="species-row">
      <button class="species-btn active" id="sp-dog" onclick="setSpecies('犬')">🐶 狗粮</button>
      <button class="species-btn" id="sp-cat" onclick="setSpecies('猫')">🐱 猫粮</button>
    </div>
    <div id="paste-panel">
    <textarea class="ing-text" id="ing" oninput="window.__fromOCR=false" placeholder="在这里粘贴配料表，例如：&#10;鲜鸡肉20%, 鸡肉粉, 糙米15%, 玉米15%, 红薯干10%, 鸡油4%, 牛磺酸, 果寡糖...&#10;（支持逗号、顿号或换行分隔）"></textarea>
    <div class="ocr-area">
      <button class="ocr-btn" id="ocr-btn" onclick="pickPhoto()">📷 拍照 / 上传配料表</button>
      <input type="file" id="photo" accept="image/*" style="display:none" onchange="onPhoto(event)">
      <div class="preview-wrap" id="preview-wrap">
        <img class="ocr-preview" id="ocr-preview" alt="配料表预览">
        <button class="preview-close" id="preview-close" onclick="clearPhoto()" title="删除图片">✕</button>
      </div>
      <div class="ocr-progress-wrap" id="ocr-progress-wrap"><div class="ocr-progress" id="ocr-progress"></div></div>
      <div class="ocr-status" id="ocr-status"></div>
      <div class="ocr-hint"><b>更准的做法</b>：在微信里<b>长按图片 → 提取文字</b>，复制后粘贴到下面的输入框（iPhone 相册长按文字也可以）。<br>照片识别对「双栏排版 / 彩色底纹」包装最容易出错，会认出错字。</div>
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
    <div id="search-panel" style="display:none">
      <div class="search-row">
        <input class="search-input" id="search-input" placeholder="搜品牌或产品名，如：皇家 / 渴望 / 麦富迪" oninput="onSearchInput()" onkeydown="if(event.key==='Enter'){event.preventDefault();doSearch();}">
        <button class="search-btn" id="search-btn" type="button" onclick="doSearch()" aria-label="搜索">搜索</button>
      </div>
      <div class="search-filters">
        <select id="f-price" onchange="doSearch()">
          <option value="">全部价位</option>
          <option value="0-10">¥10 以下</option>
          <option value="10-30">¥10-30</option>
          <option value="30-60">¥30-60</option>
          <option value="60-99999">¥60 以上</option>
        </select>
        <select id="f-grade" onchange="doSearch()">
          <option value="">全部等级</option>
          <option value="A">A 级（高分优选）</option>
          <option value="B">B 级</option>
          <option value="C">C 级</option>
          <option value="D">D 级（偏低）</option>
          <option value="F">F 级（不建议）</option>
        </select>
      </div>
      <div class="search-hint" id="search-hint">输入品牌名或产品名开始搜索</div>
      <div class="search-results" id="search-results"></div>
    </div>
  </div>
  <div id="result"></div>
  <details class="card fb-card" id="fb-card">
    <summary>💬 看不懂结果？问我，或者提个意见</summary>
    <div class="fb-hint">报告有看不明白的地方，把结果截给我微信，我一条条给你拆。</div>
    <div class="wx-row">
      <span class="wx-chip" id="wx-text"></span>
      <button class="wx-copy" type="button" onclick="copyWx()">复制</button>
    </div>
    <div class="fb-div">
      <div class="fb-label">这个工具哪里不对劲？（选一个）</div>
      <div class="fb-type" id="fb-types">
        <button type="button" data-t="看不懂结果" onclick="fbPick(this)">看不懂结果</button>
        <button type="button" data-t="分数不准" onclick="fbPick(this)">分数不准</button>
        <button type="button" data-t="查不到成分" onclick="fbPick(this)">查不到成分</button>
        <button type="button" data-t="功能建议" onclick="fbPick(this)">功能建议</button>
      </div>
      <textarea class="fb-text" id="fb-content" maxlength="300" placeholder="具体说说：哪一步没看懂、哪个成分查不到…（选填，写了更好改）"></textarea>
      <input class="fb-contact" id="fb-contact" maxlength="60" placeholder="你的微信号（选填，方便我回复你）">
      <button class="btn btn-primary fb-submit" id="fb-submit" type="button" onclick="sendFeedback()">提交反馈</button>
      <div class="fb-note">匿名提交，不采集你粘贴的配料表 · 想更快得到回复，加微信 <span class="wx-inline"></span></div>
    </div>
  </details>
  <div class="footer">评分基于配料表透明度，仅供参考 · 不替代兽医专业建议 · 测试页</div>
</div>
<div id="toast"></div>
<div id="report-modal">
  <div class="rm-box">
    <div class="rm-head"><span>📋 报告全文（长按全选复制）</span><span class="x" onclick="closeReportBox()">✕</span></div>
    <textarea id="report-text" readonly></textarea>
    <div class="rm-foot"><button class="btn btn-primary" style="margin-top:0" onclick="copyReport()">再试一次自动复制</button></div>
  </div>
</div>
<div id="fb-done-modal" onclick="if(event.target===this)closeFbDone()">
  <div class="fbd-box">
    <div class="fbd-title">✅ 已收到，谢谢！</div>
    <div class="fbd-text">想让我直接回复你、或者把看不懂的截图发我来问，加我微信（备注「狗粮」）：</div>
    <div class="wx-row">
      <span class="fbd-wx"></span>
      <button class="wx-copy" type="button" onclick="copyWx()">复制</button>
    </div>
    <button class="fbd-skip" type="button" onclick="closeFbDone()">不用了，谢谢</button>
  </div>
</div>
<script>window.__DICT__ = ${dictJson};</script>
<script>${engine}</script>
<script>${appJs}</script>
<script>
// 匿名使用统计（旁挂观测，与 demo/index.html 同步维护；沙箱 iframe 上报，Origin:null 放行）
(function(){
  try{
    if(location.protocol==='file:')return;
    if(/^(localhost|127\\.0\\.0\\.1)$/.test(location.hostname))return;
    var EP='https://mp-api.app.workbuddy.host';
    var PK='wbpk_3K8Uw8Wn3Z4kJ1QaVFbCnZ_yyZHMViY09b7oI3Bcz3sqeuz9nb23eM6';
    var frame=null, readyFlag=false, pending=[];
    function evtSrc(){
      try{var m=(location.search||'').match(/[?&]src=([^&]+)/);return m?decodeURIComponent(m[1]).slice(0,40):'direct';}catch(e){return 'direct';}
    }
    function ensureFrame(){
      if(frame)return frame;
      frame=document.createElement('iframe');
      frame.setAttribute('sandbox','allow-scripts');
      frame.style.display='none';
      frame.setAttribute('aria-hidden','true');
      frame.setAttribute('title','analytics');
      frame.srcdoc="<script>addEventListener('message',function(e){try{var d=e.data||{};if(d.__wb!==1)return;var fb=d.event==='feedback';var url='"+EP+"/.cloud/database/rest/'+(fb?'feedback':'events');var b=fb?{type:d.type,content:d.content||null,contact:d.contact||null,source:d.source}:{event:d.event,source:d.source,species:d.species||null,matched:typeof d.matched==='number'?d.matched:null};fetch(url,{method:'POST',keepalive:true,credentials:'omit',headers:{'x-wb-webapp-access-key':'"+PK+"','Content-Type':'application/json','Prefer':'return=minimal'},body:JSON.stringify(b)}).catch(function(){});}catch(err){}});try{parent.postMessage({__wbReady:1},'*');}catch(rdy){}<\\/script>";
      (document.body||document.documentElement).appendChild(frame);
      setTimeout(function(){try{if(!readyFlag){flushPending();}}catch(e){}},2000); // 兜底：握手异常也不丢事件（在 ensureFrame 内排定，frame 必已存在）
      return frame;
    }
    function evtSend(name,extra){
      try{
        var f=ensureFrame();
        var b={event:name,source:evtSrc()};
        if(extra)for(var k in extra){if(extra[k]!=null)b[k]=extra[k];}
        b.__wb=1;
        if(readyFlag){try{f.contentWindow.postMessage(b,'*');}catch(e){}}
        else{pending.push(b);} // 等 iframe 就绪握手后冲刷（防 load 瞬时 postMessage 竞态丢失）
      }catch(e){}
    }
    function flushPending(){
      if(!frame)return; // 空值保护：兜底触发时 iframe 尚未创建则不置位、不丢失排队
      readyFlag=true;
      while(pending.length){var b=pending.shift();try{frame.contentWindow.postMessage(b,'*');}catch(e){}}
    }
    addEventListener('message',function(e){try{if(e&&e.data&&e.data.__wbReady===1){flushPending();}}catch(err){}});
    if(document.readyState==='complete'){evtSend('view');}
    else{addEventListener('load',function(){try{evtSend('view');}catch(e){}});}
    window.__wbTrackAnalyze=function(sp,m){
      try{evtSend('analyze',{species:(sp==='犬'||sp==='猫')?sp:null,matched:(typeof m==='number'?m:null)});}catch(e){}
    };
    window.__wbTrackEvent=function(name,extra){
      try{evtSend(name,extra);}catch(e){}
    };
  }catch(e){}
})();
</script>
</body>
</html>`;

fs.writeFileSync(path.join(root, 'mobile.html'), html, 'utf8');
console.log('生成 mobile.html:', fs.statSync(path.join(root, 'mobile.html')).size, '字节');
