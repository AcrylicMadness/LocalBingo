import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
import { InputError, Store } from './store.mjs';

const publicDirectory = fileURLToPath(new URL('./public/', import.meta.url));
const files = new Map([
  ['/', ['index.html', 'text/html; charset=utf-8']],
  ['/admin', ['admin.html', 'text/html; charset=utf-8']],
  ['/admin/', ['admin.html', 'text/html; charset=utf-8']],
  ['/styles.css', ['styles.css', 'text/css; charset=utf-8']],
  ['/game.mjs', ['game.mjs', 'text/javascript; charset=utf-8']],
  ['/game-core.mjs', ['game-core.mjs', 'text/javascript; charset=utf-8']],
  ['/admin.mjs', ['admin.mjs', 'text/javascript; charset=utf-8']],
  ['/favicon.svg', ['favicon.svg', 'image/svg+xml']]
]);

function sendJSON(response, status, value) {
  response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  response.end(JSON.stringify(value));
}

async function readJSON(request) {
  if (!request.headers['content-type']?.startsWith('application/json')) {
    throw new InputError('Use application/json for changes.', 415);
  }
  let size = 0;
  const chunks = [];
  for await (const chunk of request) {
    size += chunk.length;
    if (size > 256 * 1024) throw new InputError('This request is too large.', 413);
    chunks.push(chunk);
  }
  try { return JSON.parse(Buffer.concat(chunks).toString('utf8')); }
  catch { throw new InputError('The request does not contain valid JSON.'); }
}

export function makeServer({ dataDirectory = process.env.DATA_DIR || fileURLToPath(new URL('./data/', import.meta.url)) } = {}) {
  const store = new Store(dataDirectory);
  const server = createServer(async (request, response) => {
    response.setHeader('Cache-Control', 'no-store');
    response.setHeader('X-Content-Type-Options', 'nosniff');
    response.setHeader('Referrer-Policy', 'same-origin');
    response.setHeader('Content-Security-Policy', "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'");
    try {
      const url = new URL(request.url, 'http://localhost');
      const path = url.pathname;
      if (request.method === 'GET' && path === '/api/game') return sendJSON(response, 200, store.game());
      if (request.method === 'GET' && path === '/api/sets') return sendJSON(response, 200, store.catalog());
      if (request.method === 'GET' && path === '/health') return sendJSON(response, 200, { status: 'ok' });
      if (['POST', 'PATCH', 'DELETE'].includes(request.method)) {
        // JSON-only changes and same-origin checks prevent other websites from changing LAN sets.
        if (request.headers['sec-fetch-site'] === 'cross-site') throw new InputError('Open the control panel on this server to make changes.', 403);
        const origin = request.headers.origin;
        if (origin && new URL(origin).host !== request.headers.host) throw new InputError('Changes must come from this server.', 403);
        const input = await readJSON(request);
        let result;
        const match = path.match(/^\/api\/sets\/([a-zA-Z0-9-]+)$/);
        if (request.method === 'POST' && path === '/api/sets') result = store.mutate('create', null, input);
        else if (request.method === 'POST' && path === '/api/active') result = store.mutate('activate', input?.setId, input);
        else if (request.method === 'PATCH' && match) result = store.mutate('update', match[1], input);
        else if (request.method === 'DELETE' && match) result = store.mutate('delete', match[1], input);
        else throw new InputError('This page or endpoint does not exist.', 404);
        return sendJSON(response, request.method === 'POST' && path === '/api/sets' ? 201 : 200, result);
      }
      const file = files.get(path);
      if (file && ['GET', 'HEAD'].includes(request.method)) {
        const content = await readFile(resolve(publicDirectory, file[0]));
        response.writeHead(200, { 'Content-Type': file[1] });
        return response.end(request.method === 'HEAD' ? undefined : content);
      }
      sendJSON(response, 404, { error: 'This page or endpoint does not exist.' });
    } catch (error) {
      if (!(error instanceof InputError)) console.error(error);
      if (!response.headersSent) sendJSON(response, error instanceof InputError ? error.status : 500,
        { error: error instanceof InputError ? error.message : 'The server could not save this change. Try again.' });
      else response.end();
    }
  });
  server.requestTimeout = 15000;
  server.headersTimeout = 10000;
  return server;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const port = Number(process.env.PORT || 8090);
  const host = process.env.HOST || '0.0.0.0';
  const server = makeServer();
  server.listen(port, host, () => console.log(`Local Bingo listening on http://${host}:${port}`));
  for (const signal of ['SIGINT', 'SIGTERM']) {
    process.on(signal, () => { server.close(() => process.exit(0)); server.closeIdleConnections(); });
  }
}
