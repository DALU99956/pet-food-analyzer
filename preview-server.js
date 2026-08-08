// 预览专用 server — 带 no-cache 头，防止 IDE 预览 webview 缓存旧版
const http = require('http'), fs = require('fs'), path = require('path');
const ROOT = __dirname;
http.createServer((req, res) => {
  let u = req.url.split('?')[0];
  if (u === '/') u = '/mobile.html';
  const f = path.join(ROOT, u);
  fs.readFile(f, (e, d) => {
    if (e) { res.writeHead(404, { 'Content-Type': 'text/plain' }); res.end('404 ' + u); return; }
    const m = {
      '.html': 'text/html;charset=utf-8',
      '.js': 'application/javascript;charset=utf-8',
      '.json': 'application/json;charset=utf-8',
      '.css': 'text/css'
    }[path.extname(f)] || 'application/octet-stream';
    res.writeHead(200, {
      'Content-Type': m,
      'Cache-Control': 'no-cache, no-store, must-revalidate',
      'Pragma': 'no-cache',
      'Expires': '0'
    });
    res.end(d);
  });
}).listen(3002, () => console.log('preview server on http://localhost:3002/'));
