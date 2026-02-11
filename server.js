const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');

const PORT = process.env.PORT || 3000;

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.avif': 'image/avif',
  '.webp': 'image/webp',
};

function getMimeType(filePath) {
  const ext = path.extname(filePath).toLowerCase();
  return MIME_TYPES[ext] || 'application/octet-stream';
}

function parseBody(req) {
  return new Promise((resolve, reject) => {
    let body = '';
    req.on('data', (chunk) => { body += chunk; });
    req.on('end', () => {
      try {
        resolve(body ? JSON.parse(body) : {});
      } catch (_e) {
        resolve({});
      }
    });
    req.on('error', reject);
  });
}

function parseQuery(urlStr) {
  const url = new URL(urlStr, 'http://localhost');
  const query = {};
  url.searchParams.forEach((value, key) => { query[key] = value; });
  return query;
}

async function handleApiRequest(req, res, apiPath) {
  const cleanPath = apiPath.split('?')[0];
  const handlerFile = path.join(__dirname, 'api', cleanPath + '.js');

  if (!fs.existsSync(handlerFile)) {
    res.writeHead(404, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: 'API route not found' }));
    return;
  }

  try {
    // Clear require cache so changes are picked up during dev
    delete require.cache[require.resolve(handlerFile)];
    const handler = require(handlerFile);

    const body = await parseBody(req);
    const query = parseQuery(req.url);

    req.body = body;
    req.query = query;
    req.cookies = {};

    // Parse cookies from header
    const cookieHeader = req.headers.cookie || '';
    cookieHeader.split(';').forEach((cookie) => {
      const [name, ...rest] = cookie.split('=');
      if (name) req.cookies[name.trim()] = rest.join('=').trim();
    });

    // Add json helper to res
    const originalEnd = res.end.bind(res);
    res.json = (data) => {
      if (!res.headersSent) {
        res.setHeader('Content-Type', 'application/json');
      }
      originalEnd(JSON.stringify(data));
    };

    // Add status().json() pattern that Vercel serverless functions use
    res.status = (code) => {
      res.statusCode = code;
      return {
        json: (data) => {
          if (!res.headersSent) {
            res.writeHead(code, { 'Content-Type': 'application/json' });
          }
          originalEnd(JSON.stringify(data));
        },
        end: (data) => {
          if (!res.headersSent) {
            res.writeHead(code);
          }
          originalEnd(data);
        }
      };
    };

    await handler(req, res);
  } catch (err) {
    console.error('API handler error:', err);
    if (!res.headersSent) {
      res.writeHead(500, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'Internal server error' }));
    }
  }
}

function serveStaticFile(req, res, urlPath) {
  let filePath = path.join(__dirname, urlPath === '/' ? 'index.html' : urlPath);

  // If no extension, try index.html in directory or .html suffix
  if (!path.extname(filePath)) {
    const indexPath = path.join(filePath, 'index.html');
    if (fs.existsSync(indexPath)) {
      filePath = indexPath;
    } else if (fs.existsSync(filePath + '.html')) {
      filePath = filePath + '.html';
    }
  }

  // Decode URI for filenames with special characters (Vietnamese, spaces, etc.)
  try {
    filePath = decodeURIComponent(filePath);
  } catch (_e) {
    // ignore decode errors
  }

  if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
    res.writeHead(404, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end('<h1>404 - Not Found</h1>');
    return;
  }

  const mimeType = getMimeType(filePath);
  const stream = fs.createReadStream(filePath);
  res.writeHead(200, { 'Content-Type': mimeType });
  stream.pipe(res);
  stream.on('error', () => {
    if (!res.headersSent) {
      res.writeHead(500);
    }
    res.end('Internal server error');
  });
}

const server = http.createServer(async (req, res) => {
  // CORS headers for local development
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');

  if (req.method === 'OPTIONS') {
    res.writeHead(204);
    res.end();
    return;
  }

  const urlPath = new URL(req.url, 'http://localhost').pathname;

  if (urlPath.startsWith('/api/')) {
    const apiPath = urlPath.replace('/api/', '');
    await handleApiRequest(req, res, apiPath);
  } else {
    serveStaticFile(req, res, urlPath);
  }
});

server.listen(PORT, () => {
  console.log('Dev server running at http://localhost:' + PORT);
});
