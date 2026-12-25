// A local page that shows several versions of a drawing appear shape by shape, then the judge choosing one.
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { best, maxVersions } from './best.mjs';

const model = 'qwen4:design';
const maxBody = 10_000;
const headers = {
  'Cache-Control': 'no-store',
  'X-Content-Type-Options': 'nosniff',
  'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; connect-src 'self'; frame-ancestors 'none'",
};

async function draw(request, response) {
  let body = '';
  for await (const chunk of request.setEncoding('utf8')) {
    body += chunk;
    if (body.length > maxBody) return response.writeHead(413, headers).end();
  }
  let brief, versions;
  try {
    ({brief, versions} = JSON.parse(body));
  } catch {}
  if (typeof brief !== 'string' || !brief.trim() || !Number.isInteger(versions) || versions < 1 || versions > maxVersions) {
    return response.writeHead(400, headers).end();
  }
  const closed = new AbortController(); // closing the page or pressing Stop ends the work in oMLX
  response.on('close', () => closed.abort());
  response.writeHead(200, {...headers, 'Content-Type': 'application/x-ndjson'});
  const send = event => { if (!closed.signal.aborted) response.write(JSON.stringify(event) + '\n'); };
  try {
    await best(model, brief, versions, {signal: closed.signal, onEvent: send});
  } catch (error) {
    send({failure: error.message});
  }
  response.end();
}

export function studio(port) {
  const server = createServer(async (request, response) => {
    const {host, origin} = request.headers;
    // Other websites must not reach this server through the browser, by posting to it or by pointing a domain at 127.0.0.1.
    const own = [`127.0.0.1:${server.address().port}`, `localhost:${server.address().port}`].includes(host);
    if (!own || (request.method === 'POST' && origin !== `http://${host}`)) return response.writeHead(403, headers).end();
    if (request.method === 'GET' && request.url === '/') {
      const page = await readFile(new URL('studio.html', import.meta.url));
      return response.writeHead(200, {...headers, 'Content-Type': 'text/html; charset=utf-8'}).end(page);
    }
    if (request.method === 'POST' && request.url === '/draw') return draw(request, response).catch(() => response.destroy());
    response.writeHead(404, headers).end();
  });
  return new Promise((resolve, reject) => {
    server.once('error', error => reject(error.code === 'EADDRINUSE'
      ? new Error(`Port ${port} is in use. Studio may already be running: open http://127.0.0.1:${port}.`) : error));
    server.listen(port, '127.0.0.1', () => resolve(server));
  });
}
