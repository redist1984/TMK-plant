/*\n * Локальный сервер приложения.\n *\n * Нужен потому, что приложению требуется http (service worker не ставится с file://),\n * а однопоточный python -m http.server не выдерживает параллельную загрузку\n * десятков ресурсов — браузер получает ERR_CONNECTION_REFUSED.\n *\n * Запуск:  node tools/dev-server.js  [порт]\n */
const http = require('http');
const fs = require('fs');
const path = require('path');

const ROOT = __dirname + '/..';
const PORT = Number(process.argv[2] || 8770);

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.pdf': 'application/pdf',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.ico': 'image/x-icon',
};

http
  .createServer((req, res) => {
    let rel = decodeURIComponent(req.url.split('?')[0]);
    if (rel === '/') rel = '/index.html';
    const file = path.join(ROOT, rel);
    // не выпускаем за пределы каталога
    if (!file.startsWith(path.resolve(ROOT))) {
      res.writeHead(403).end('forbidden');
      return;
    }
    fs.readFile(file, (e, buf) => {
      if (e) {
        res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }).end('404 ' + rel);
        return;
      }
      res.writeHead(200, {
        'Content-Type': MIME[path.extname(file).toLowerCase()] || 'application/octet-stream',
        'Cache-Control': 'no-store',
      });
      res.end(buf);
    });
  })
  .listen(PORT, '127.0.0.1', () => console.log('сервер приложения: http://127.0.0.1:' + PORT + '/'));
