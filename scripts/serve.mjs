import fs from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import qrcode from 'qrcode-terminal';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const distDir = path.join(rootDir, 'dist');
const certsDir = path.join(rootDir, 'certs');

const args = process.argv.slice(2);
const useHttps = args.includes('--https');
const autoOpen = args.includes('--open');
const portIdx = args.indexOf('--port');
const port = portIdx >= 0 ? Number(args[portIdx + 1]) || (useHttps ? 8443 : 4173) : useHttps ? 8443 : 4173;

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.wasm': 'application/wasm',
  '.onnx': 'application/octet-stream',
  '.wav': 'audio/wav',
};

function getLanIPv4() {
  const nets = os.networkInterfaces();
  const candidates = [];
  for (const [name, addrs] of Object.entries(nets)) {
    if (!addrs) continue;
    for (const addr of addrs) {
      if (addr.family === 'IPv4' && !addr.internal) {
        // 优先排开虚拟网卡
        const lower = name.toLowerCase();
        const isVirtual = /virtual|vmware|vbox|hyper-v|wsl|docker|tap|tun|veth/.test(lower);
        candidates.push({ ip: addr.address, isVirtual, name });
      }
    }
  }
  candidates.sort((a, b) => Number(a.isVirtual) - Number(b.isVirtual));
  return candidates[0]?.ip || '127.0.0.1';
}

function findOpenSsl() {
  const exe = process.platform === 'win32' ? 'openssl.exe' : 'openssl';
  const dirs = (process.env.PATH ?? '').split(path.delimiter).filter(path.isAbsolute);
  const candidates = dirs.map(dir => path.join(dir, exe));
  if (process.env.VOCALSCOPE_OPENSSL) candidates.unshift(process.env.VOCALSCOPE_OPENSSL);
  // Git for Windows 常只将 cmd 目录加入 PATH。
  for (const dir of dirs) {
    if (fs.existsSync(path.join(dir, 'git.exe'))) candidates.push(path.resolve(dir, '../usr/bin', exe));
  }
  return candidates.find(file => path.isAbsolute(file) && fs.statSync(file, {throwIfNoEntry:false})?.isFile());
}

function ensureSelfSignedCert(lanIp) {
  fs.mkdirSync(certsDir, { recursive: true });
  const keyPath = path.join(certsDir, 'lan.key');
  const certPath = path.join(certsDir, 'lan.crt');
  const ipMarker = path.join(certsDir, 'lan.ip');

  const existingIp = fs.existsSync(ipMarker) ? fs.readFileSync(ipMarker, 'utf8').trim() : '';
  if (fs.existsSync(keyPath) && fs.existsSync(certPath) && existingIp === lanIp) {
    return { keyPath, certPath };
  }

  const openssl = findOpenSsl();
  if (!openssl) {
    console.error('[serve] 未找到 OpenSSL，请将 OpenSSL 加入 PATH 或设置 VOCALSCOPE_OPENSSL 绝对路径。');
    process.exit(1);
  }

  const extPath = path.join(certsDir, 'san.cnf');
  const cnf = [
    '[req]',
    'default_bits = 2048',
    'prompt = no',
    'default_md = sha256',
    'distinguished_name = dn',
    'x509_extensions = v3_ext',
    '',
    '[dn]',
    'CN = VocalKite Local LAN',
    '',
    '[v3_ext]',
    'subjectAltName = @alt_names',
    'basicConstraints = critical, CA:FALSE',
    'keyUsage = critical, digitalSignature, keyEncipherment',
    'extendedKeyUsage = serverAuth',
    '',
    '[alt_names]',
    `IP.1 = ${lanIp}`,
    'IP.2 = 127.0.0.1',
    'DNS.1 = localhost',
    '',
  ].join('\n');
  fs.writeFileSync(extPath, cnf, 'utf8');

  execFileSync(
    openssl,
    [
      'req',
      '-x509',
      '-nodes',
      '-days',
      '365',
      '-newkey',
      'rsa:2048',
      '-keyout',
      keyPath,
      '-out',
      certPath,
      '-config',
      extPath,
    ],
    { stdio: 'pipe' }
  );
  fs.writeFileSync(ipMarker, lanIp, 'utf8');
  console.log(`[serve] 已生成局域网 HTTPS 证书（覆盖 ${lanIp} / localhost，有效期 365 天）`);
  return { keyPath, certPath };
}

export function staticHandler(directory) {
  const root = fs.realpathSync(directory);
  function inside(file) {
    const rel = path.relative(root, file);
    return !path.isAbsolute(rel) && rel !== '..' && !rel.startsWith('..' + path.sep);
  }
  return (req, res) => {
    const fail = code => res.writeHead(code).end(http.STATUS_CODES[code]);
    let urlPath;
    try {
      urlPath = decodeURIComponent((req.url || '/').split('?')[0]);
    } catch {
      return fail(400);
    }
    if (!urlPath.startsWith('/') || /[\\:\x00-\x1f\x7f]/.test(urlPath)) return fail(400);
    if (urlPath === '/healthz') {
      res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' }).end('ok');
      return;
    }

    let file = path.resolve(root, '.' + urlPath);
    if (!inside(file)) return fail(403);
    try {
      const stat = fs.statSync(file, {throwIfNoEntry:false});
      if (!stat || stat.isDirectory()) {
        if (path.extname(urlPath)) return fail(404);
        file = path.join(root, 'index.html');
      } else if (!stat.isFile()) return fail(403);
      file = fs.realpathSync(file);
      if (!inside(file)) return fail(403);
    } catch (err) {
      return fail(err.code === 'ENOENT' ? 404 : 403);
    }
    const ext = path.extname(file).toLowerCase();
    const stream = fs.createReadStream(file);
    stream.on('error', err => {
      if (res.headersSent) res.destroy();
      else fail(err.code === 'ENOENT' ? 404 : 500);
    });
    res.on('close', () => stream.destroy());
    stream.once('open', () => {
      res.writeHead(200, {
        'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
        'Cache-Control': ext === '.html' || file.endsWith('sw.js') ? 'no-cache' : 'public, max-age=3600',
      });
      stream.pipe(res);
    });
  };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (!fs.existsSync(path.join(distDir, 'index.html'))) {
    console.error('[serve] 未检测到 dist/index.html，请先执行 npm run build');
    process.exit(1);
  }
  const requestHandler = staticHandler(distDir);
  const lanIp = getLanIPv4();
  let server;

  if (useHttps) {
    const { keyPath, certPath } = ensureSelfSignedCert(lanIp);
    server = https.createServer(
      {
        key: fs.readFileSync(keyPath),
        cert: fs.readFileSync(certPath),
      },
      requestHandler
    );
  } else {
    server = http.createServer(requestHandler);
  }

  const proto = useHttps ? 'https' : 'http';
  server.listen(port, '0.0.0.0', () => {
    const localUrl = `${proto}://localhost:${port}/`;
    const lanUrl = `${proto}://${lanIp}:${port}/`;
    console.log('');
    console.log('======================================================');
    console.log('  声鸢 VocalKite 本地服务已启动');
    console.log(`  PC 本机访问:   ${localUrl}`);
    if (useHttps) {
      console.log(`  安卓局域网访问: ${lanUrl}`);
      console.log('  提示: 手机首次打开会提示自签名证书，点击「高级 → 继续前往」');
      console.log('        进入后可点浏览器菜单「添加到主屏幕」离线使用！');
      console.log('');
      qrcode.generate(lanUrl, { small: true });
    } else {
      console.log('  提示: 如需安卓手机局域网麦克风访问，请使用 npm run serve:lan');
    }
    console.log('======================================================');
    console.log('');

    if (autoOpen && process.platform === 'win32') {
      try {
        const child = spawn('cmd.exe', ['/c', 'start', '', localUrl], {
          detached: true,
          stdio: 'ignore',
          windowsHide: true,
        });
        child.unref();
      } catch {
        // 自动打开失败时用户仍可手动点击终端打印的地址
      }
    }
  });
}
