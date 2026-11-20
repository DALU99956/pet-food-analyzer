const { analyze } = require('./engine.js');

const CASES = {
  '仙粮 全阶段': '原料组成：鲜鸡肉30%、鲜鸭肉15%、马铃薯粉10%、木薯粉8%、紫薯颗粒6%、鸡油5.5%、小球藻粉4%、冻干鸡肉松3%、牛肉松3%、啤酒酵母粉3%、花椰菜2.5%、南瓜2.5%、深海鱼油2%、金银花0.5%。添加剂组成：卵磷脂1%（来自蛋黄）、乳酸钙1%、L-精氨酸、L-赖氨酸、DL-蛋氨酸、L-苏氨酸、L-色氨酸、蛋氨酸铁络合物、蛋氨酸铜络合物、蛋氨酸锌络合物、蛋氨酸锰络合物、酵母硒、维生素A、维生素B1、维生素D2、天然维生素E、益生元0.1%（果寡糖、甘露寡糖）、硫酸软骨素0.06%、复合益生菌200亿CFU/kg（酵母菌、枯草芽孢杆菌、嗜酸乳杆菌）。产品成分分析保证值：粗蛋白质≥24%、粗脂肪≥13%、粗灰分≤10%、粗纤维≤5%、水分≤10%、钙≥1.2%、赖氨酸≥1.0%、总磷≥0.9%、水溶性氯化物≥0.45%',
  '61%动物性原料款': '原料组成：鲜鸡肉20%、冻牛肉10%、冻三文鱼10%、鲜鸡心7%、鲜鸡肝6.5%、鸡蛋4%、鱼油2%、蛋黄粉1%、碘虾粉0.5%、果寡糖0.1%、甘露寡糖0.1%、后生元0.7%、南瓜2.5%、梨粉0.5%、菠菜粉0.2%、苹果粉0.1%、蔓越莓、枸杞子、山楂、西蓝花干、菊花粉、DL-蛋氨酸、牛磺酸、L-赖氨酸、维生素A乙酸酯、维生素D3、天然维生素E、硝酸硫胺、核黄素、盐酸吡哆醇、L-抗坏血酸-2-多磷酸酯、dl-α-生育酚乙酸酯、D-泛酸钙、D-生物素、叶酸、烟酸、氯化胆碱、氯化钠、磷酸氢钙、硫酸锌、甘氨酸铜络合物、甘氨酸铁络合物、蛋氨酸锌络合物、甘氨酸锰、碘酸钙、啤酒酵母0.1%、大米、魔芋粉、玉米、小麦、甘薯颗粒、南瓜粉、番茄粉、蛋白铜络合物、硫酸软骨素、β-1,3-D-葡聚糖、迷迭香提取物、天然类胡萝卜素'
};

for (const [name, text] of Object.entries(CASES)) {
  const r = analyze(text, { species: '犬' });
  console.log('\n===== ' + name + ' => ' + r.score.total + ' ' + r.score.grade);
  console.log('matched', r.ingredients.matched + '/' + r.ingredients.total, '| redLines', JSON.stringify((r.redLines || []).map(x => x.rule)));
  const d = r.score.dims;
  for (const k of ['protein', 'carb', 'additive', 'transparency', 'functional']) {
    const v = d[k];
    console.log(' ' + k, v.score + '/' + v.max, '| +', JSON.stringify((v.plus || []).filter(Boolean)), '| -', JSON.stringify((v.minus || []).filter(Boolean)));
  }
  console.log(' highlights', JSON.stringify((r.highlights || []).slice(0, 6).map(x => x.name)));
  console.log(' warnings', JSON.stringify((r.warnings || []).slice(0, 6).map(x => x.name + ':' + x.reason)));
  console.log(' unmatched', JSON.stringify(r.ingredients.unmatched));
  if (r.guarantees) console.log(' guarantees', r.guarantees.items.map(i => i.name + i.op + i.value + '%=' + i.status).join(' '));
}
