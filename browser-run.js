// 自包含浏览器测试 runner：起 server → 跑 real-browser-test → 结果落盘 → 杀 server
const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');
const ROOT = __dirname;
const LOG = path.join(ROOT, '.browser-final.txt');

function run() {
  fs.writeFileSync(LOG, 'START\n', 'utf8');
  const server = spawn('node', ['server.js'], { cwd: ROOT, stdio: 'ignore' });
  const wait = (ms) => new Promise(r => setTimeout(r, ms));
  (async () => {
    await wait(3500);
    const test = spawn('node', ['real-browser-test.js'], { cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    test.stdout.on('data', d => out += d.toString());
    test.stderr.on('data', d => out += d.toString());
    test.on('close', (code) => {
      try { server.kill(); } catch (e) {}
      fs.appendFileSync(LOG, out + '\nEXITCODE=' + code + '\n', 'utf8');
      process.exit(code || 0);
    });
  })();
}

run();
