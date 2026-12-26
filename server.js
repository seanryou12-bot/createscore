// 내 컴퓨터에서 createscore를 열고, 저장한 악보를 scores 폴더에 바로 쓰는 작은 서버
'use strict';
const http = require('http');
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const Model = require('./js/model.js');

const PORT = Number(process.env.PORT) || 8123;
const ROOT = __dirname;
const SCORES = process.env.SCORES_DIR || path.join(ROOT, 'scores');
const URL_HOME = `http://localhost:${PORT}/`;
const HOSTS = [`localhost:${PORT}`, `127.0.0.1:${PORT}`];
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css' };

// ───── 저장 ─────
const safeName = (title) => {
  let name = title.replace(/[\\/:*?"<>|\u0000-\u001f]/g, '').trim().slice(0, 80).replace(/[. ]+$/, '') || '악보';
  if (/^(con|prn|aux|nul|com\d|lpt\d)$/i.test(name)) name += '_';
  return name;
};
const jsonPath = (base) => path.join(SCORES, `${base}.score.json`);
const pdfPath = (base) => path.join(SCORES, `${base}.pdf`);

/** 곡 번호(id)가 같은 파일의 이름. 없으면 null */
function findById(id) {
  for (const file of fs.readdirSync(SCORES)) {
    if (!file.endsWith('.score.json')) continue;
    try {
      if (JSON.parse(fs.readFileSync(path.join(SCORES, file), 'utf8')).id === id) return file.slice(0, -'.score.json'.length);
    } catch (e) { /* 깨진 파일은 건너뛴다 */ }
  }
  return null;
}

function freeName(wanted) {
  let base = wanted;
  for (let n = 2; fs.existsSync(jsonPath(base)) || fs.existsSync(pdfPath(base)); n++) base = `${wanted} (${n})`;
  return base;
}

const stamp = () => {
  const d = new Date();
  const two = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())} ${two(d.getHours())}-${two(d.getMinutes())}-${two(d.getSeconds())}-${String(d.getMilliseconds()).padStart(3, '0')}`;
};

/** 같은 곡이면 그 파일을 업데이트, 새 곡이면 새 파일. 제목을 바꿨으면 파일 이름도 바꾼다 */
function saveScore(data) {
  const score = Model.sanitize(data);
  fs.mkdirSync(SCORES, { recursive: true });
  const wanted = safeName(score.title);
  const old = findById(score.id);
  let base = old;
  const sameTitle = old && (old === wanted || (old.startsWith(`${wanted} (`) && /^ \(\d+\)$/.test(old.slice(wanted.length))));
  if (!old) base = freeName(wanted);
  else if (!sameTitle) {
    base = old.toLowerCase() === wanted.toLowerCase() ? wanted : freeName(wanted);
    fs.renameSync(jsonPath(old), jsonPath(base));
    if (fs.existsSync(pdfPath(old))) fs.renameSync(pdfPath(old), pdfPath(base));
  }
  const text = JSON.stringify(score, null, 1);
  const before = fs.existsSync(jsonPath(base)) ? fs.readFileSync(jsonPath(base), 'utf8') : null;
  if (before !== text) {
    fs.writeFileSync(jsonPath(base), text);
    const history = path.join(SCORES, 'history', base);
    fs.mkdirSync(history, { recursive: true });
    fs.writeFileSync(path.join(history, `${stamp()}.score.json`), text);
  }
  return { name: `${base}.score.json`, created: !old };
}

function savePdf(id, bytes) {
  const base = findById(id);
  if (!base) throw new Error('악보를 먼저 저장해야 합니다.');
  fs.writeFileSync(pdfPath(base), bytes);
  return { name: `${base}.pdf` };
}

// ───── HTTP ─────
function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > 50e6) { reject(new Error('파일이 너무 큽니다.')); req.destroy(); return; }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

function send(res, status, type, body) {
  res.writeHead(status, { 'Content-Type': `${type}; charset=utf-8`, 'Cache-Control': 'no-store' });
  res.end(body);
}
const json = (res, status, data) => send(res, status, 'application/json', JSON.stringify(data));

async function handle(req, res) {
  // 다른 웹사이트가 이 서버를 이용하지 못하게 주소를 확인한다
  if (!HOSTS.includes(req.headers.host)) return json(res, 403, { error: 'forbidden' });
  const url = new URL(req.url, URL_HOME);

  if (req.method === 'GET' && url.pathname === '/api/ping') return json(res, 200, { app: 'createscore' });
  if (req.method === 'POST') {
    if (!HOSTS.some((host) => req.headers.origin === `http://${host}`)) return json(res, 403, { error: 'forbidden' });
    const body = await readBody(req);
    if (url.pathname === '/api/save') return json(res, 200, saveScore(JSON.parse(body.toString('utf8'))));
    if (url.pathname === '/api/pdf') return json(res, 200, savePdf(url.searchParams.get('id'), body));
    return json(res, 404, { error: 'not found' });
  }

  if (url.pathname === '/favicon.ico') return send(res, 204, 'text/plain', '');
  const name = url.pathname === '/' ? 'index.html' : decodeURIComponent(url.pathname.slice(1));
  if (!/^(index\.html|style\.css|(js|vendor)\/[\w.-]+\.js)$/.test(name)) return send(res, 404, 'text/plain', 'not found');
  return fs.readFile(path.join(ROOT, name), (error, data) => {
    if (error) send(res, 404, 'text/plain', 'not found');
    else send(res, 200, TYPES[path.extname(name)], data);
  });
}

function openBrowser() {
  if (process.env.NO_OPEN || process.platform !== 'win32') return;
  // Chrome이 없으면 기본 브라우저로 연다
  spawn('cmd', ['/c', `start "" chrome ${URL_HOME} || start "" ${URL_HOME}`], { stdio: 'ignore', windowsVerbatimArguments: true });
}

const server = http.createServer((req, res) => {
  handle(req, res).catch((e) => {
    console.error(e.message);
    const busy = ['EBUSY', 'EPERM', 'EACCES'].includes(e.code);
    json(res, 500, { error: busy ? '파일이 다른 프로그램에서 열려 있습니다. 닫고 다시 저장하세요.' : e.message });
  });
});

server.on('error', (e) => {
  if (e.code !== 'EADDRINUSE') throw e;
  console.log('이미 실행 중입니다. 브라우저만 엽니다.');
  openBrowser();
});

server.listen(PORT, '127.0.0.1', () => {
  console.log(`createscore 실행 중: ${URL_HOME}`);
  console.log(`저장 폴더: ${SCORES}`);
  console.log('이 창을 닫으면 저장할 수 없습니다.');
  openBrowser();
});
