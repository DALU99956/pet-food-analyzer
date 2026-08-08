// OCR 模块 — 支持本地图片识别（文件路径或 Buffer）
// 默认使用 Tesseract.js（离线），可替换为云端 OCR
//
// 注意: 语言固定为 chi_sim 单语言。tesseract.js v7 在 Windows 下组合语言
// chi_sim+eng 会触发核心加载乱码报错（玂traineddata），故只加载中文包；
// 配料表以中文为主，少量英文成分名 chi_sim 亦可识别。

const Tesseract = require('tesseract.js');
const LANG = 'chi_sim';

function logger(m) {
  if (m.status === 'recognizing text') {
    process.stderr.write(`\r  OCR: ${Math.round(m.progress * 100)}%`);
  }
}

async function recognize(imagePath) {
  const start = Date.now();
  const { data } = await Tesseract.recognize(imagePath, LANG, { logger });
  const elapsed = ((Date.now() - start) / 1000).toFixed(1);
  process.stderr.write(`\r  OCR 完成 (${elapsed}s, 置信度: ${Math.round(data.confidence)}%)\n`);
  return { text: data.text, confidence: data.confidence, elapsed: parseFloat(elapsed) };
}

// Buffer 版本（供 server.js POST /ocr 使用；静默，不写进度到 stderr）
async function recognizeBuffer(buf) {
  const start = Date.now();
  const { data } = await Tesseract.recognize(buf, LANG);
  const elapsed = ((Date.now() - start) / 1000).toFixed(1);
  return { text: data.text, confidence: data.confidence, elapsed: parseFloat(elapsed) };
}

module.exports = { recognize, recognizeBuffer };
