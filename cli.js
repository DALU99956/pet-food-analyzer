#!/usr/bin/env node
// 宠粮分析 CLI — 支持文字和图片两种输入
//
//   文字: node cli.js --name "品牌" --price 30 "鲜鸡肉20%, ..."
//   图片: node cli.js --image ./配料表.jpg
//   混合: node cli.js --name "品牌" --price 30 --image ./photo.jpg
//   管道: echo "鸡肉粉20%, ..." | node cli.js

const { analyze } = require('./engine');

async function main() {
  const args = process.argv.slice(2);
  let name = null, price = null, imagePath = null, text = null;

  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--name' && args[i+1])       { name = args[++i]; }
    else if (args[i] === '--price' && args[i+1])  { price = parseFloat(args[++i]); }
    else if (args[i] === '--image' && args[i+1])  { imagePath = args[++i]; }
    else if (!text && !args[i].startsWith('--'))   { text = args[i]; }
  }

  // ── 图片路径 ──
  if (imagePath) {
    const fs = require('fs');
    if (!fs.existsSync(imagePath)) {
      console.error(`❌ 文件不存在: ${imagePath}`);
      process.exit(1);
    }
    console.log(`📷 识别图片: ${imagePath}`);
    const { recognize } = require('./ocr');
    const ocrResult = await recognize(imagePath);
    console.log(`📝 识别文字:\n${ocrResult.text.trim()}\n`);
    console.log('─'.repeat(60));
    console.log('🔍 分析结果:\n');
    output(analyze(ocrResult.text.trim(), { name, price }));
    return;
  }

  // ── 文字路径 ──
  if (!text) {
    // 尝试从 stdin 读
    const chunks = [];
    process.stdin.on('data', d => chunks.push(d));
    process.stdin.on('end', () => {
      text = Buffer.concat(chunks).toString('utf8').trim();
      if (!text) { usage(); process.exit(1); }
      output(analyze(text, { name, price }));
    });
    if (!process.stdin.isTTY) return;
    usage();
    process.exit(1);
  }

  output(analyze(text, { name, price }));
}

function usage() {
  console.error('用法:');
  console.error('  node cli.js --name "品牌" --price 30 "鲜鸡肉20%, 鸡肉粉, ..."');
  console.error('  node cli.js --image ./配料表.jpg');
  console.error('  node cli.js --name "品牌" --price 30 --image ./photo.jpg');
  console.error('  echo "配料表..." | node cli.js');
}

function output(r) {
  const { meta, score, ingredients } = r;
  const emoji = { A:'🟢', B:'🟡', C:'🟠', D:'🔴', F:'⛔' }[score.grade] || '';

  console.log(`${emoji} ${meta.product || '未命名'} — ${score.total}分 [${score.grade}级]`);
  console.log(score.gradeLabel);
  if (meta.priceHint) console.log(`💰 参考价: ¥${meta.priceHint}/斤`);
  console.log(`📊 匹配: ${ingredients.matched}/${ingredients.total} 成分`);
  console.log();

  const labels = { protein:'蛋白质量', carb:'碳水质量', additive:'添加剂安全', transparency:'透明度', functional:'功能性' };
  for (const [k, v] of Object.entries(score.dims)) {
    if (k === '_total') continue;
    const bar = '█'.repeat(Math.max(0, Math.round(v.score/v.max*10))) + '░'.repeat(Math.max(0, 10-Math.round(v.score/v.max*10)));
    console.log(`  ${(labels[k]||k).padEnd(12)} ${String(v.score).padStart(2)}/${v.max} ${bar}`);
  }
  console.log();

  const allPlus = Object.values(score.dims).filter(v => v && v.plus).flatMap(v => v.plus.filter(Boolean));
  const allMinus = Object.values(score.dims).filter(v => v && v.minus).flatMap(v => v.minus.filter(Boolean));
  if (allPlus.length)  console.log('✅ ' + allPlus.slice(0, 5).join('\n   '));
  if (allMinus.length) console.log('⚠️  ' + allMinus.slice(0, 5).join('\n   '));
  if (ingredients.unmatched.length > 0)
    console.log(`\n🔍 未识别 (${ingredients.unmatched.length}): ${ingredients.unmatched.join(', ')}`);
}

main().catch(e => { console.error('❌', e.message); process.exit(1); });
