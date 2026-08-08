// 成分自学习脚本 — 把已查证的常规成分追加到字典，清理 log
// 关键成分（新型蛋白源/争议添加剂）不在此入库，需用户确认
const fs = require('fs'), path = require('path');
const dictPath = path.join(__dirname, 'data', 'ingredient_dict.json');
const logPath = path.join(__dirname, 'data', 'unrecognized.log');
const dict = JSON.parse(fs.readFileSync(dictPath, 'utf8'));

// 找最大 ING 编号
let maxNum = 0;
const existingNames = new Set();
for (const ing of dict.ingredients) {
  const n = parseInt(ing.id.replace('ING', ''));
  if (n > maxNum) maxNum = n;
  existingNames.add(ing.name);
}

// 已查证的常规成分（直接入库）
// 注意: category 必须使用字典规范的 9 大分类之一：
//   protein_animal / protein_plant / carbohydrate / fat_oil / preservative /
//   additive_color / additive_thickener / vitamin_mineral / other
// 描述性文字一律使用「」引号，禁止 ASCII 双引号（会破坏 JSON，见 PRODUCT_DOC 坑3）
const toLearn = [
  {
    name: '螺旋藻粉',
    name_en: 'Spirulina',
    aliases: ['螺旋藻'],
    category: 'other',
    risk_level: 'safe',
    advantage: '富含藻蓝蛋白/β-胡萝卜素/维生素，增强免疫，改善皮肤毛发，调节肠道菌群',
    disadvantage: '碘含量较高，甲状腺功能亢进猫不适合；可能使尿液碱化，泌尿问题猫需谨慎',
    score_impact: 2
  },
  {
    name: '车前子壳',
    name_en: 'Psyllium Husk',
    aliases: ['车前子壳粉', '洋车前子壳'],
    category: 'other',
    risk_level: 'safe',
    advantage: '富含膳食纤维，促进肠道蠕动缓解便秘；包裹毛发随便便排出（化毛），降低毛球病风险',
    disadvantage: '过量可能影响其他营养吸收；肠胃敏感猫需观察反应',
    score_impact: 2
  },
  // ── 2026-08-07 P0 补录：高端粮常见成分 ──
  {
    name: '冻干生骨肉',
    name_en: 'Freeze-dried Raw Meat',
    aliases: ['冻干生骨肉粒', '冻干肉', '冻干鸡肉', '冻干牛肉'],
    category: 'protein_animal',
    risk_level: 'safe',
    description: '低温冻干工艺的生肉块/粒，营养保留完整。',
    advantage: '接近生鲜营养，适口性极佳，无高温加工损耗',
    disadvantage: '成本高；冻干工艺无法完全杀灭致病菌，品控依赖厂商',
    score_impact: 2
  },
  {
    name: '鸡水解粉',
    name_en: 'Hydrolyzed Chicken Protein',
    aliases: ['鸡肉水解物', '水解鸡肉粉', '水解鸡肝粉'],
    category: 'additive_color',
    risk_level: 'caution',
    description: '鸡肉经酶解的小分子蛋白，主要用作天然诱食剂。',
    advantage: '来源明确的水解物，比模糊标注的「动物水解物」透明；低敏配方也可利用其小分子特性',
    disadvantage: '本质是诱食剂，靠风味提升进食量，营养价值有限',
    score_impact: 0
  },
  {
    name: '黑米',
    name_en: 'Black Rice',
    aliases: ['黑糙米', '紫米'],
    category: 'carbohydrate',
    risk_level: 'safe',
    description: '带麸皮的黑色糙米，低升糖谷物。',
    advantage: '升糖指数低于白米/玉米，含花青素与膳食纤维',
    disadvantage: '仍属谷物碳水，占比过高会稀释动物蛋白',
    score_impact: 1
  },
  {
    name: '鱼油',
    name_en: 'Fish Oil',
    aliases: ['深海鱼油', '鳀鱼油', '沙丁鱼油'],
    category: 'fat_oil',
    risk_level: 'safe',
    description: '鱼类提取的油脂，富含 EPA/DHA。',
    advantage: 'Omega-3（EPA/DHA）直接来源，美毛、抗炎、支持心脑发育',
    disadvantage: '易氧化酸败，需配合天然抗氧化体系保存',
    score_impact: 2
  },
  {
    name: '蛋黄粉',
    name_en: 'Egg Yolk Powder',
    aliases: ['蛋黄', '鸡蛋黄粉', '全蛋粉'],
    category: 'protein_animal',
    risk_level: 'safe',
    description: '蛋黄干燥制粉，优质蛋白与卵磷脂来源。',
    advantage: '生物价最高的蛋白之一，卵磷脂护肤美毛，天然胆碱来源',
    disadvantage: '禽蛋过敏个体需留意',
    score_impact: 1
  },
  {
    name: '豌豆',
    name_en: 'Peas',
    aliases: ['青豌豆', '整粒豌豆'],
    category: 'carbohydrate',
    risk_level: 'caution',
    description: '整粒豌豆，无谷粮常用碳水兼植物蛋白来源。',
    advantage: '无谷配方中优于玉米/小麦，膳食纤维与植物蛋白兼具',
    disadvantage: 'FDA 曾调查豆类占比过高与犬扩张型心肌病（DCM）的关联，大量排位靠前需谨慎',
    score_impact: 0
  },
  {
    name: '木薯粉',
    name_en: 'Tapioca',
    aliases: ['木薯淀粉', '木薯'],
    category: 'carbohydrate',
    risk_level: 'caution',
    description: '木薯块根提取的淀粉，无谷粮常用粘合碳水。',
    advantage: '无谷、低敏，膨化粮成型必需品',
    disadvantage: '几乎纯淀粉，营养密度低，升糖快',
    score_impact: 0
  },
  {
    name: '南瓜',
    name_en: 'Pumpkin',
    aliases: ['南瓜粉', '南瓜干'],
    category: 'other',
    risk_level: 'safe',
    description: '南瓜果肉，温和的膳食纤维来源。',
    advantage: '可溶性纤维调节肠胃（便秘/软便双向调节），β-胡萝卜素丰富',
    disadvantage: '占比过高会稀释主营养',
    score_impact: 1
  },
  {
    name: '蓝莓',
    name_en: 'Blueberry',
    aliases: ['蓝莓干', '蓝莓粉'],
    category: 'other',
    risk_level: 'safe',
    description: '富含花青素的浆果。',
    advantage: '天然抗氧化剂，支持泌尿与认知健康',
    disadvantage: '实际添加量通常很小，更多是营销亮点',
    score_impact: 1
  },
  {
    name: '鹰嘴豆',
    name_en: 'Chickpea',
    aliases: ['鹰嘴豆粉', '鸡豆'],
    category: 'carbohydrate',
    risk_level: 'safe',
    description: '高蛋白豆类，无谷粮碳水来源。',
    advantage: '蛋白与纤维含量高于普通谷物，升糖较慢',
    disadvantage: '与豌豆同属豆类，DCM 争议同样适用，占比不宜过高',
    score_impact: 1
  },
  {
    name: '胡萝卜',
    name_en: 'Carrot',
    aliases: ['胡萝卜干', '胡萝卜粉'],
    category: 'other',
    risk_level: 'safe',
    description: '常见蔬菜成分，β-胡萝卜素来源。',
    advantage: 'β-胡萝卜素（VA 前体）与膳食纤维，低热量',
    disadvantage: '占比过高意义不大',
    score_impact: 1
  },
  {
    name: '姜黄',
    name_en: 'Turmeric',
    aliases: ['姜黄粉', '姜黄素'],
    category: 'other',
    risk_level: 'safe',
    description: '姜黄根茎粉，含姜黄素。',
    advantage: '姜黄素具抗炎潜力，常用于关节保健配方',
    disadvantage: '生物利用率低，需配合油脂/胡椒素才易吸收',
    score_impact: 1
  },
  // ── 2026-08-07 补录：真实配料表高频未识别成分（草本/果蔬/新型油脂）──
  {
    name: '鲜带骨鸡腿肉',
    name_en: 'Fresh Chicken Thigh with Bone',
    aliases: ['带骨鸡腿肉', '带骨鸡肉', '鲜带骨鸡肉', '带骨鸡腿'],
    category: 'protein_animal',
    risk_level: 'safe',
    description: '带骨鲜鸡腿肉，生骨肉配方常用。',
    advantage: '鲜肉+天然骨源钙磷，生骨肉/BARF 配方核心原料',
    disadvantage: '骨骼占比高时灰分偏高，需关注钙磷平衡',
    score_impact: 2
  },
  {
    name: '紫薯',
    name_en: 'Purple Sweet Potato',
    aliases: ['紫薯块', '紫薯粉', '紫甘薯'],
    category: 'carbohydrate',
    risk_level: 'safe',
    description: '紫色甘薯，低升糖碳水兼花青素来源。',
    advantage: '升糖低于玉米/小麦，含花青素与膳食纤维',
    disadvantage: '仍属碳水，占比过高稀释动物蛋白',
    score_impact: 1
  },
  {
    name: '裂壶藻油',
    name_en: 'Schizochytrium Oil',
    aliases: ['藻油', 'DHA藻油', '裂殖壶藻油', '裂壶藻'],
    category: 'fat_oil',
    risk_level: 'safe',
    description: '裂壶藻发酵提取的油脂，DHA 直接来源。',
    advantage: '植物性 DHA（Omega-3），支持幼宠脑眼发育，无鱼油腥味',
    disadvantage: '成本高；易氧化需配合抗氧化体系',
    score_impact: 2
  },
  {
    name: '蔓越莓',
    name_en: 'Cranberry',
    aliases: ['蔓越莓干', '蔓越橘', '莫越莓', '越橘'],
    category: 'other',
    risk_level: 'safe',
    description: '富含原花青素的浆果。',
    advantage: '原花青素抑制细菌黏附尿道，支持泌尿健康（对猫尤其有意义）',
    disadvantage: '实际添加量通常较小',
    score_impact: 1
  },
  {
    name: '沙棘',
    name_en: 'Sea Buckthorn',
    aliases: ['沙棘果', '沙棘粉'],
    category: 'other',
    risk_level: 'safe',
    description: '沙棘果实，维生素 C 与类胡萝卜素丰富。',
    advantage: '天然维生素/抗氧化来源',
    disadvantage: '酸度高，过量可能刺激肠胃',
    score_impact: 1
  },
  {
    name: '纤维素',
    name_en: 'Cellulose',
    aliases: ['膳食纤维', '纤维素粉', '粉末纤维素'],
    category: 'other',
    risk_level: 'caution',
    description: '不溶性纤维填充物。',
    advantage: '增加饱腹感、促进肠道蠕动，控重配方有用',
    disadvantage: '无营养价值，占比过高是廉价填充信号',
    score_impact: 0
  },
  {
    name: '山药',
    name_en: 'Chinese Yam',
    aliases: ['山药粉', '淮山'],
    category: 'other',
    risk_level: 'safe',
    description: '药食同源薯蓣，传统健脾食材。',
    advantage: '黏蛋白与淀粉酶，温和护肠胃',
    disadvantage: '功效剂量缺乏宠物临床验证',
    score_impact: 1
  },
  {
    name: '白术',
    name_en: 'Atractylodes',
    aliases: ['白术粉'],
    category: 'other',
    risk_level: 'safe',
    description: '传统草本，宠物粮中作肠胃调理添加。',
    advantage: '传统健脾草本，功能性配方亮点',
    disadvantage: '宠物剂量与长期安全性研究有限',
    score_impact: 0
  },
  {
    name: '黄芪',
    name_en: 'Astragalus',
    aliases: ['黄芪粉', '黄芪多糖'],
    category: 'other',
    risk_level: 'safe',
    description: '传统补气草本，含黄芪多糖。',
    advantage: '黄芪多糖有一定免疫调节研究支持',
    disadvantage: '宠物临床证据有限',
    score_impact: 0
  },
  {
    name: '茯苓',
    name_en: 'Poria',
    aliases: ['茯苓粉'],
    category: 'other',
    risk_level: 'safe',
    description: '传统药食同源菌核。',
    advantage: '温和，传统利湿健脾',
    disadvantage: '宠物临床证据有限',
    score_impact: 0
  },
  {
    name: '马齿苋',
    name_en: 'Purslane',
    aliases: ['马齿苋粉'],
    category: 'other',
    risk_level: 'safe',
    description: '野菜类草本，含 Omega-3 与黏多糖。',
    advantage: '天然植物性 Omega-3 与抗炎成分',
    disadvantage: '草酸含量偏高，泌尿敏感个体需留意',
    score_impact: 0
  },
  {
    name: '乌梅',
    name_en: 'Dark Plum',
    aliases: ['乌梅粉'],
    category: 'other',
    risk_level: 'safe',
    description: '梅果实熏制品，传统收敛食材。',
    advantage: '含有机酸，传统用于肠道调理',
    disadvantage: '酸度高，用量应极小',
    score_impact: 0
  },
  // ── 2026-08-07 补录：网易严选冻干三拼真实配料表（learn-batch 流水线产出，已人工核对）──
  {
    name: '豆粕',
    name_en: 'Soybean Meal',
    aliases: ['大豆粕', '豆饼'],
    category: 'protein_plant',
    risk_level: 'caution',
    description: '大豆榨油后的粕类副产品，廉价植物蛋白。',
    advantage: '蛋白含量高，价格低廉',
    disadvantage: '植物蛋白吸收率低，常作填充物拉高标称蛋白；豆类占比高与 DCM 争议相关',
    score_impact: -1
  },
  {
    name: '牛肉骨粉',
    name_en: 'Beef Bone Meal',
    aliases: ['牛骨粉'],
    category: 'protein_animal',
    risk_level: 'caution',
    description: '牛骨及组织加工粉，来源明确（牛）。',
    advantage: '来源标注明确的骨源蛋白',
    disadvantage: '骨骼占比不透明时灰分偏高，钙磷比例需关注',
    score_impact: -1
  },
  {
    name: '红豆',
    name_en: 'Red Bean',
    aliases: ['赤小豆', '红小豆'],
    category: 'carbohydrate',
    risk_level: 'safe',
    description: '豆类碳水，无谷粮常用。',
    advantage: '植物蛋白与纤维兼具，升糖低于谷物',
    disadvantage: '豆类占比过高与 DCM 争议相关',
    score_impact: 0
  },
  {
    name: '啤酒酵母粉',
    name_en: "Brewer's Yeast",
    aliases: ['啤酒酵母', '酵母粉', '酵母'],
    category: 'other',
    risk_level: 'safe',
    description: '啤酒酿造副产酵母，天然 B 族维生素来源。',
    advantage: '富含 B 族维生素与蛋白，适口性佳',
    disadvantage: '个别犬猫对其过敏；含嘌呤',
    score_impact: 1
  },
  {
    name: '西蓝花粉',
    name_en: 'Broccoli Powder',
    aliases: ['西兰花粉', '西蓝花'],
    category: 'other',
    risk_level: 'safe',
    description: '西兰花干燥制粉，蔬菜营养来源。',
    advantage: '维生素与膳食纤维，天然抗氧化',
    disadvantage: '添加量通常较小，象征性成分',
    score_impact: 1
  },
  {
    name: '甘蓝粉',
    name_en: 'Kale Powder',
    aliases: ['羽衣甘蓝粉', '甘蓝'],
    category: 'other',
    risk_level: 'safe',
    description: '甘蓝/羽衣甘蓝干燥制粉。',
    advantage: '维生素 K/C 与叶绿素，superfood 卖点',
    disadvantage: '实际添加量小，营销意义大于营养意义',
    score_impact: 1
  },
  {
    name: '草莓粉',
    name_en: 'Strawberry Powder',
    aliases: ['草莓干'],
    category: 'other',
    risk_level: 'safe',
    description: '草莓干燥制粉，风味与维生素来源。',
    advantage: '天然风味改善适口性',
    disadvantage: '添加量小，象征性成分',
    score_impact: 0
  },
  {
    name: '山楂粉',
    name_en: 'Hawthorn Powder',
    aliases: ['山楂'],
    category: 'other',
    risk_level: 'safe',
    description: '山楂干燥制粉，传统消食食材。',
    advantage: '有机酸助消化，传统开胃',
    disadvantage: '酸度高，用量应小',
    score_impact: 0
  },
  {
    name: '苹果粉',
    name_en: 'Apple Powder',
    aliases: ['苹果干'],
    category: 'other',
    risk_level: 'safe',
    description: '苹果干燥制粉，果胶与风味来源。',
    advantage: '果胶纤维温和护肠，天然甜味',
    disadvantage: '含糖，添加量小',
    score_impact: 1
  },
  {
    name: '乳钙',
    name_en: 'Milk Calcium',
    aliases: ['乳矿物盐', '牛奶钙'],
    category: 'vitamin_mineral',
    risk_level: 'safe',
    description: '乳制品提取的钙补充剂。',
    advantage: '高吸收率钙源，配比磷使用',
    disadvantage: '需与磷/VD 平衡，过量有结石风险',
    score_impact: 1
  },
  {
    name: '奶酪粉',
    name_en: 'Cheese Powder',
    aliases: ['芝士粉', '奶酪'],
    category: 'other',
    risk_level: 'safe',
    description: '奶酪干燥制粉，风味与蛋白来源。',
    advantage: '乳蛋白与风味，适口性佳',
    disadvantage: '乳制品过敏个体需留意；含盐/脂肪',
    score_impact: 0
  },
  {
    name: '鸡肉肉松',
    name_en: 'Chicken Floss',
    aliases: ['鸡肉松'],
    category: 'protein_animal',
    risk_level: 'safe',
    description: '鸡肉脱水打松的零食状成分。',
    advantage: '纯肉蛋白来源，适口性好',
    disadvantage: '加工形态水分低，需关注盐/糖添加',
    score_impact: 1
  },
  {
    name: '鸡肉鳕鱼粒',
    name_en: 'Chicken & Cod Bites',
    aliases: ['鸡肉鳕鱼'],
    category: 'protein_animal',
    risk_level: 'safe',
    description: '鸡肉与鳕鱼混合的冻干/脱水粒。',
    advantage: '双源动物蛋白（禽+鱼）',
    disadvantage: '混合成分，比例不透明',
    score_impact: 1
  },
  // ── 2026-08-07 补录：9 款畅销产品配料表（疯狂小狗/网易严选/力狼/诚实一口/皇家/领先/伯纳天纯）──
  {
    name: '雪梨',
    name_en: 'Asian Pear',
    aliases: ['阳梨', '阳梨干', '梨', '鸭梨'],
    category: 'other',
    risk_level: 'safe',
    description: '梨果肉，润肺生津。',
    advantage: '水分高，天然润燥',
    disadvantage: '糖分偏高，过量影响血糖',
    score_impact: 0
  },
  {
    name: '苜蓿',
    name_en: 'Alfalfa',
    aliases: ['苜蓿草', '苜蓿草颗粒', '紫花苜蓿'],
    category: 'other',
    risk_level: 'safe',
    description: '苜蓿干草草本，纤维来源。',
    advantage: '天然纤维与维生素 K',
    disadvantage: '豆科植物，与 DCM 争议相关（豆类总量）',
    score_impact: 0
  },
  {
    name: '金银花',
    name_en: 'Honeysuckle',
    aliases: ['金银花提取物'],
    category: 'other',
    risk_level: 'safe',
    description: '金银花干燥，传统清热草本。',
    advantage: '传统清热，草本功能性',
    disadvantage: '宠物临床证据有限',
    score_impact: 0
  },
  {
    name: '番茄',
    name_en: 'Tomato',
    aliases: ['西红柿', '番茄粉'],
    category: 'other',
    risk_level: 'safe',
    description: '番茄果肉，茄红素来源。',
    advantage: '茄红素与维生素 C，天然抗氧化',
    disadvantage: '酸性，过量可能刺激肠胃',
    score_impact: 0
  },
  {
    name: '菊花',
    name_en: 'Chrysanthemum',
    aliases: ['菊花粉', '杭菊'],
    category: 'other',
    risk_level: 'safe',
    description: '菊花干燥，清热草本。',
    advantage: '传统清热明目',
    disadvantage: '宠物临床证据有限',
    score_impact: 0
  },
  {
    name: '万寿菊',
    name_en: 'Marigold',
    aliases: ['万寿菊粉', '万寿菊提取物'],
    category: 'other',
    risk_level: 'safe',
    description: '万寿菊干燥，含叶黄素。',
    advantage: '叶黄素来源，眼健康（猫尤其有意义）',
    disadvantage: '添加量小',
    score_impact: 1
  },
  {
    name: '桑葚',
    name_en: 'Mulberry',
    aliases: ['桑葚干', '桑果'],
    category: 'other',
    risk_level: 'safe',
    description: '桑树果实干燥。',
    advantage: '花青素与膳食纤维',
    disadvantage: '添加量小',
    score_impact: 0
  },
  {
    name: '芋头',
    name_en: 'Taro',
    aliases: ['芋头粉', '香芋'],
    category: 'carbohydrate',
    risk_level: 'safe',
    description: '芋头块茎，无谷粮常用碳水。',
    advantage: '低脂碳水，升糖适中',
    disadvantage: '含草酸钙，过量可能结石',
    score_impact: 0
  },
  {
    name: '鲜鹅肉',
    name_en: 'Fresh Goose Meat',
    aliases: ['鲜鹅', '鹅肉'],
    category: 'protein_animal',
    risk_level: 'safe',
    description: '鲜鹅肉，禽类蛋白。',
    advantage: '鲜禽蛋白，高营养密度',
    disadvantage: '脂肪含量较高',
    score_impact: 2
  },
  {
    name: '鲜乌鸡',
    name_en: 'Fresh Silkie Chicken',
    aliases: ['乌鸡肉', '乌鸡'],
    category: 'protein_animal',
    risk_level: 'safe',
    description: '乌鸡鲜肉，高蛋白低脂。',
    advantage: '低脂鲜禽蛋白，黑毛含黑色素',
    disadvantage: '稀有原料，价格高',
    score_impact: 2
  },
  {
    name: '冻鹌鹑',
    name_en: 'Frozen Quail',
    aliases: ['鹌鹑', '鹌鹑肉'],
    category: 'protein_animal',
    risk_level: 'safe',
    description: '鹌鹑肉禽类蛋白。',
    advantage: '低脂高蛋白稀有禽类，适口性佳',
    disadvantage: '稀有，价格高',
    score_impact: 2
  },
  {
    name: '谷朊粉',
    name_en: 'Wheat Gluten',
    aliases: ['面筋粉', '小麦面筋'],
    category: 'protein_plant',
    risk_level: 'caution',
    description: '小麦蛋白提取物，纯植物蛋白。',
    advantage: '高蛋白拉高标称值',
    disadvantage: '廉价植物蛋白填充；豆类+谷物叠加与 DCM 争议相关',
    score_impact: -1
  },
  {
    name: '喷雾干燥血浆蛋白粉',
    name_en: 'Spray-Dried Plasma Protein',
    aliases: ['血浆蛋白粉', '喷雾干燥鸭血浆蛋白粉', '喷雾干燥鸡血浆蛋白粉', '动物血浆蛋白'],
    category: 'protein_animal',
    risk_level: 'safe',
    description: '动物血液分离喷雾干燥的血浆蛋白。',
    advantage: '高吸收率动物蛋白，含免疫球蛋白',
    disadvantage: '来源动物不明确时透明度降低',
    score_impact: 1
  },
  {
    name: '卵磷脂',
    name_en: 'Lecithin',
    aliases: ['大豆卵磷脂', '蛋黄卵磷脂', '磷脂'],
    category: 'other',
    risk_level: 'safe',
    description: '磷脂类乳化剂/健毛添加剂。',
    advantage: '支持脑/神经系统与皮肤健康',
    disadvantage: '罕见过敏源',
    score_impact: 1
  },
  {
    name: 'L-肉碱',
    name_en: 'L-Carnitine',
    aliases: ['左旋肉碱', '肉碱'],
    category: 'vitamin_mineral',
    risk_level: 'safe',
    description: '氨基酸衍生物，促进脂肪代谢。',
    advantage: '支持心肌功能与体重管理',
    disadvantage: '健康犬不需额外补充',
    score_impact: 1
  },
  {
    name: '葡萄糖胺盐酸盐',
    name_en: 'Glucosamine HCl',
    aliases: ['葡萄糖胺', '氨糖', '盐酸氨基葡萄糖'],
    category: 'other',
    risk_level: 'safe',
    description: '氨基糖，关节软骨营养。',
    advantage: '关节保健主流成分，配合软骨素效果更佳',
    disadvantage: '来源（甲壳类）过敏需留意',
    score_impact: 1
  },
  {
    name: '迷迭香',
    name_en: 'Rosemary',
    aliases: ['迷迭香提取物'],
    category: 'other',
    risk_level: 'safe',
    description: '迷迭香草本，天然抗氧化剂。',
    advantage: '天然防腐/抗氧化替代 BHA/BHT',
    disadvantage: '宠物用量需控制',
    score_impact: 1
  },
  {
    name: '甘草',
    name_en: 'Licorice',
    aliases: ['甘草粉', '甘草提取物'],
    category: 'other',
    risk_level: 'safe',
    description: '甘草根干燥，传统草本。',
    advantage: '传统护胃润喉',
    disadvantage: '含甘草酸，长期大量可能影响电解质',
    score_impact: 0
  },
  {
    name: '全干蛋粉',
    name_en: 'Dried Whole Egg',
    aliases: ['全蛋粉', '蛋粉'],
    category: 'protein_animal',
    risk_level: 'safe',
    description: '全蛋干燥，蛋黄+蛋白全营养。',
    advantage: '高吸收率蛋白与卵磷脂',
    disadvantage: '罕见蛋类过敏',
    score_impact: 1
  },
  // ── 2026-08-07 补录：9 款畅销产品第二轮（益生菌/禽类/油类/谷物粉/益生元）──
  {
    name: '小麦粉',
    name_en: 'Wheat Flour',
    aliases: ['全小麦粉', '小麦面粉'],
    category: 'carbohydrate',
    risk_level: 'caution',
    description: '小麦研磨粉，碳水来源。',
    advantage: '碳水与植物蛋白拉高标称值',
    disadvantage: '含麸质，敏感个体不耐受',
    score_impact: 0
  },
  {
    name: '冻干鸡肉',
    name_en: 'Freeze-Dried Chicken',
    aliases: ['冻干鸡肉碎', '冻干鸭肉', '冻干鸭胸肉', 'BARF冻干', '冻干鸭'],
    category: 'protein_animal',
    risk_level: 'safe',
    description: '冷冻干燥的鸡肉/鸭肉，保鲜营养与风味。',
    advantage: '低温锁鲜，高蛋白，高吸收',
    disadvantage: '稀有原料，价格高',
    score_impact: 2
  },
  {
    name: '冻干鸡肝',
    name_en: 'Freeze-Dried Chicken Liver',
    aliases: ['冻干鸡肝', '冻干鸭肝'],
    category: 'protein_animal',
    risk_level: 'safe',
    description: '冻干鸡/鸭肝，高营养密度。',
    advantage: '天然维生素 A、铁、牛磺酸',
    disadvantage: '维 A 含量高，过量需控制',
    score_impact: 2
  },
  {
    name: '冻干南极磷虾',
    name_en: 'Freeze-Dried Antarctic Krill',
    aliases: ['南极磷虾粉', '冻干磷虾'],
    category: 'protein_animal',
    risk_level: 'safe',
    description: '南极磷虾冷冻干燥，高 Omega-3。',
    advantage: '天然虾青素+Omega-3，适口性极佳',
    disadvantage: '甲壳类过敏个体不耐受',
    score_impact: 1
  },
  {
    name: '大豆油',
    name_en: 'Soybean Oil',
    aliases: ['豆油', '大豆植物油'],
    category: 'fat_oil',
    risk_level: 'safe',
    description: '大豆提取食用油，脂肪来源。',
    advantage: '脂肪与必需脂肪酸',
    disadvantage: '豆类原料，与 DCM 争议相关',
    score_impact: 0
  },
  {
    name: '鸡肝粉',
    name_en: 'Chicken Liver Powder',
    aliases: ['肝脏粉'],
    category: 'protein_animal',
    risk_level: 'safe',
    description: '鸡肝干燥制粉，高营养。',
    advantage: '天然维生素 A、铁、牛磺酸',
    disadvantage: '维 A 含量高',
    score_impact: 2
  },
  {
    name: '火鸡肉粉',
    name_en: 'Turkey Meal',
    aliases: ['火鸡肉', '火鸡', '火鸡粉'],
    category: 'protein_animal',
    risk_level: 'safe',
    description: '火鸡肉粉，低敏禽肉蛋白。',
    advantage: '禽类低敏蛋白，鸡肉过敏替代',
    disadvantage: '稀有原料',
    score_impact: 1
  },
  {
    name: '金枪鱼',
    name_en: 'Tuna',
    aliases: ['吞拿鱼', '金枪鱼粉'],
    category: 'protein_animal',
    risk_level: 'safe',
    description: '金枪鱼鱼/鱼粉，海洋蛋白。',
    advantage: '高蛋白海洋鱼，适口性佳',
    disadvantage: '汞残留风险（大型鱼）',
    score_impact: 1
  },
  {
    name: '植物分离蛋白',
    name_en: 'Plant Protein Isolate',
    aliases: ['植物蛋白粉', 'L.I.P.高易消化蛋白', '高易消化蛋白'],
    category: 'protein_plant',
    risk_level: 'caution',
    description: '植物源高纯度蛋白提取物（豆/豌豆/小麦等）。',
    advantage: '高蛋白含量，部分厂家专利工艺',
    disadvantage: '植物蛋白吸收率低于动物蛋白；豆类与 DCM 争议相关',
    score_impact: 0
  },
  {
    name: '植物乳杆菌',
    name_en: 'Lactobacillus Plantarum',
    aliases: [],
    category: 'other',
    risk_level: 'safe',
    description: '植物乳杆菌，肠道益生菌。',
    advantage: '肠道菌群调节，免疫支持',
    disadvantage: '罕见菌株不耐受',
    score_impact: 1
  },
  {
    name: '凝结芽孢杆菌',
    name_en: 'Bacillus Coagulans',
    aliases: [],
    category: 'other',
    risk_level: 'safe',
    description: '凝结芽孢杆菌，肠道益生菌。',
    advantage: '耐高温益生菌，肠道调节',
    disadvantage: '罕见菌株不耐受',
    score_impact: 1
  },
  {
    name: '地衣芽孢杆菌',
    name_en: 'Bacillus Licheniformis',
    aliases: [],
    category: 'other',
    risk_level: 'safe',
    description: '地衣芽孢杆菌，益生菌。',
    advantage: '肠道调节，与其他益生菌协同',
    disadvantage: '罕见菌株不耐受',
    score_impact: 1
  },
  {
    name: '罗伊氏乳杆菌',
    name_en: 'Lactobacillus Reuteri',
    aliases: [],
    category: 'other',
    risk_level: 'safe',
    description: '罗伊氏乳杆菌，专利益生菌。',
    advantage: '口腔与肠道菌群调节',
    disadvantage: '罕见菌株不耐受',
    score_impact: 1
  },
  {
    name: '乳酸肠球菌',
    name_en: 'Enterococcus Lactis',
    aliases: ['干乳酸肠球菌发酵产品'],
    category: 'other',
    risk_level: 'safe',
    description: '乳酸肠球菌发酵产品，益生菌。',
    advantage: '发酵工艺菌，肠道调节',
    disadvantage: '肠球菌类偶有争议（极少）',
    score_impact: 1
  },
  {
    name: '屎肠球菌',
    name_en: 'Enterococcus Faecium',
    aliases: ['干屎肠球菌发酵产品'],
    category: 'other',
    risk_level: 'safe',
    description: '屎肠球菌发酵产品，益生菌。',
    advantage: '宠物粮经典益生菌，肠道调节',
    disadvantage: '肠球菌类偶有争议（极少）',
    score_impact: 1
  },
  {
    name: '黑曲霉',
    name_en: 'Aspergillus Niger',
    aliases: ['干黑曲霉发酵产品', '黑曲霉发酵物'],
    category: 'other',
    risk_level: 'safe',
    description: '黑曲霉发酵产物，含酶类。',
    advantage: '天然酶类（蛋白酶/植酸酶），助消化',
    disadvantage: '罕见过敏',
    score_impact: 1
  },
  {
    name: '米麴霉',
    name_en: 'Aspergillus Oryzae',
    aliases: ['干米麴菌发酵产品', '米曲霉'],
    category: 'other',
    risk_level: 'safe',
    description: '米麴霉发酵产物，含酶类。',
    advantage: '天然酶类，助消化',
    disadvantage: '罕见过敏',
    score_impact: 1
  },
  {
    name: '车前子',
    name_en: 'Psyllium',
    aliases: ['洋车前子壳', '洋车前子壳及籽', '车前子壳'],
    category: 'other',
    risk_level: 'safe',
    description: '车前子壳纤维，传统止泻/通便。',
    advantage: '天然水溶性纤维，调节肠道',
    disadvantage: '需配合大量饮水',
    score_impact: 1
  },
  {
    name: '菊苣',
    name_en: 'Chicory',
    aliases: ['菊苣根粉', '干菊苣根粉', '菊粉'],
    category: 'other',
    risk_level: 'safe',
    description: '菊苣根，菊粉（益生元）来源。',
    advantage: '菊粉益生元，肠道益生菌能量',
    disadvantage: '过量可能胀气',
    score_impact: 1
  },
  {
    name: '胡萝卜粉',
    name_en: 'Carrot Powder',
    aliases: [],
    category: 'other',
    risk_level: 'safe',
    description: '胡萝卜干燥制粉，β-胡萝卜素来源。',
    advantage: '维生素 A 前体，肠道健康',
    disadvantage: '添加量小',
    score_impact: 1
  },
  // ── 2026-08-07 补录：9 款畅销产品第三轮（蔬菜/添加成分）──
  {
    name: '青萝卜',
    name_en: 'Green Radish',
    aliases: ['白萝卜', '萝卜'],
    category: 'other',
    risk_level: 'safe',
    description: '萝卜块茎，纤维来源。',
    advantage: '维生素 C 与膳食纤维',
    disadvantage: '含硫化合物，过量可能胀气',
    score_impact: 0
  },
  {
    name: '芹菜',
    name_en: 'Celery',
    aliases: ['芹菜粉'],
    category: 'other',
    risk_level: 'safe',
    description: '芹菜茎叶，纤维与维生素。',
    advantage: '低热量，含抗氧化物',
    disadvantage: '添加量小',
    score_impact: 0
  },
  {
    name: '白菜',
    name_en: 'Napa Cabbage',
    aliases: ['大白菜'],
    category: 'other',
    risk_level: 'safe',
    description: '白菜叶菜，纤维来源。',
    advantage: '低热量，维生素 C 与 K',
    disadvantage: '添加量小',
    score_impact: 0
  },
  {
    name: '黄瓜',
    name_en: 'Cucumber',
    aliases: ['黄瓜粉'],
    category: 'other',
    risk_level: 'safe',
    description: '黄瓜果蔬，水分来源。',
    advantage: '高水分、低热量',
    disadvantage: '添加量小',
    score_impact: 0
  },
  {
    name: '秋葵',
    name_en: 'Okra',
    aliases: ['秋葵粉', '黄秋葵'],
    category: 'other',
    risk_level: 'safe',
    description: '秋葵嫩果，纤维与多糖。',
    advantage: '可溶性膳食纤维，护肠',
    disadvantage: '添加量小',
    score_impact: 1
  },
  {
    name: '香蕉',
    name_en: 'Banana',
    aliases: ['香蕉粉'],
    category: 'other',
    risk_level: 'safe',
    description: '香蕉果肉，钾与糖来源。',
    advantage: '高钾，天然糖与纤维',
    disadvantage: '糖分偏高',
    score_impact: 0
  },
  {
    name: '青豆',
    name_en: 'Green Peas',
    aliases: ['豌豆', '青豌豆'],
    category: 'carbohydrate',
    risk_level: 'safe',
    description: '未成熟豌豆，碳水+蛋白来源。',
    advantage: '升糖低，蛋白纤维兼具',
    disadvantage: '添加量小',
    score_impact: 0
  },
  {
    name: '松软干酪',
    name_en: 'Cottage Cheese',
    aliases: ['奶酪', '白干酪'],
    category: 'other',
    risk_level: 'safe',
    description: '松软干酪，乳蛋白来源。',
    advantage: '高乳蛋白与钙，适口性佳',
    disadvantage: '乳制品过敏个体不耐受',
    score_impact: 0
  },
  {
    name: '多聚磷酸铵',
    name_en: 'Ammonium Polyphosphate',
    aliases: [],
    category: 'additive_color',
    risk_level: 'caution',
    description: '多聚磷酸铵，磷源添加剂。',
    advantage: '磷补充',
    disadvantage: '过量磷导致钙磷失衡/肾负担',
    score_impact: -1
  },
  {
    name: '矿物质',
    name_en: 'Mineral Premix',
    aliases: ['矿物元素', '矿物质预混料'],
    category: 'vitamin_mineral',
    risk_level: 'caution',
    description: '矿物质预混料（铁/铜/锰/锌/碘/硒等）。',
    advantage: '必需微量元素补充',
    disadvantage: '未明确具体种类，透明度低',
    score_impact: 0
  },
  {
    name: 'DL-蛋氨酸',
    name_en: 'DL-Methionine',
    aliases: ['蛋氨酸'],
    category: 'vitamin_mineral',
    risk_level: 'safe',
    description: '必需氨基酸添加剂（家禽料常用）。',
    advantage: '必需氨基酸平衡',
    disadvantage: '过量酸度过高',
    score_impact: 1
  },
  {
    name: 'L-赖氨酸',
    name_en: 'L-Lysine',
    aliases: ['赖氨酸'],
    category: 'vitamin_mineral',
    risk_level: 'safe',
    description: '必需氨基酸添加剂。',
    advantage: '必需氨基酸平衡（犬粮第一限制）',
    disadvantage: '过量不耐受',
    score_impact: 1
  },
  {
    name: '氯化胆碱',
    name_en: 'Choline Chloride',
    aliases: ['胆碱'],
    category: 'vitamin_mineral',
    risk_level: 'safe',
    description: '胆碱补充剂。',
    advantage: '必需 B 族维生素，参与脂代谢',
    disadvantage: '罕见过量反应',
    score_impact: 1
  },
  {
    name: '免疫多糖',
    name_en: 'Immunopolysaccharide',
    aliases: ['β-葡聚糖', '免疫多聚糖'],
    category: 'other',
    risk_level: 'safe',
    description: '免疫支持多糖（β-葡聚糖/果聚糖等）。',
    advantage: '免疫调节，支持免疫系统',
    disadvantage: '效果依赖剂量与来源',
    score_impact: 1
  },
  {
    name: '宠物饲料复合调味料',
    name_en: 'Pet Food Compound Flavoring',
    aliases: ['复合调味料', '饲料调味料'],
    category: 'additive_color',
    risk_level: 'caution',
    description: '复合调味料（适口性增强）。',
    advantage: '提升适口性',
    disadvantage: '诱导进食可能掩盖原料品质问题',
    score_impact: -1
  }
];

const learned = [];
for (const item of toLearn) {
  // 防重复：字典中已存在的成分跳过（重建版字典已含 ING151/152）
  if (existingNames.has(item.name)) {
    console.log('⏭️ 已存在，跳过:', item.name);
    continue;
  }
  maxNum++;
  const id = 'ING' + String(maxNum).padStart(3, '0');
  dict.ingredients.push({ id, ...item, learned: true });
  learned.push({ id, name: item.name });
}

// 版本号 +1
const v = dict.meta.version.split('.').map(Number);
v[1] = (v[1] || 0) + 1;
dict.meta.version = v.join('.');
fs.writeFileSync(dictPath, JSON.stringify(dict, null, 2) + '\n', 'utf8');

// 清理 log：移除已学习的成分，保留待确认的（如鲜鸵鸟肉）
const learnedNames = new Set(toLearn.map(i => i.name));
let logContent = '';
try { logContent = fs.readFileSync(logPath, 'utf8'); } catch (e) {}
const lines = logContent.split('\n').filter(Boolean);
const newLines = [];
for (const line of lines) {
  const idx = line.indexOf('|');
  if (idx < 0) continue;
  const prefix = line.substring(0, idx + 1);
  const names = line.substring(idx + 1).split(',').map(s => s.trim()).filter(Boolean);
  const remaining = names.filter(n => !learnedNames.has(n));
  if (remaining.length > 0) newLines.push(prefix + ' ' + remaining.join(', '));
}
fs.writeFileSync(logPath, newLines.length > 0 ? newLines.join('\n') + '\n' : '', 'utf8');

console.log('✅ 已学习', learned.length, '个成分:');
for (const l of learned) console.log('  ' + l.id + ' ' + l.name);
console.log('新版本:', dict.meta.version, '| 成分总数:', dict.ingredients.length);
console.log('log 剩余（待确认）:', newLines.length > 0 ? newLines.join('; ') : '空');
