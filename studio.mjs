// A local page that shows several versions of a drawing appear shape by shape, then the judge choosing one.
// Any version can then be redrawn with a change. Finished drawings are kept in a folder and can be opened again.
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { fileURLToPath } from 'node:url';
import { best, maxVersions } from './best.mjs';
import { openHistory } from './history.mjs';
import { kinds } from './kinds.mjs';
import { generate, pickKind } from './vector.mjs';

const model = 'qwen4:design';
const maxBody = 10_000;
const headers = {
  'Cache-Control': 'no-store',
  'X-Content-Type-Options': 'nosniff',
  'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; connect-src 'self'; frame-ancestors 'none'",
};

const filled = text => typeof text === 'string' && text.trim() !== '';

// Each route checks its input and returns the work to do, or nothing when the input is wrong.
const routesFor = history => ({
  '/draw': ({brief, versions, kind = 'simple'}) => {
    if (!filled(brief) || !['auto', 'simple', ...Object.keys(kinds)].includes(kind) || !Number.isInteger(versions) || versions < 1 || versions > maxVersions) return;
    const record = history.record(brief, versions);
    return async ({signal, onEvent}) => {
      const chosen = kind === 'auto' ? await pickKind(model, brief, {signal}) : kind;
      if (kind === 'auto') onEvent({kind: chosen}); // shown on the page, not saved: each drawing holds its own kind
      return best(model, brief, versions, {
        kind: chosen, signal, onEvent: event => { if (!signal.aborted) onEvent(record(event)); },
      });
    };
  },
  '/fix': ({id, number, change}) => {
    if (!filled(id) || !filled(change)) return;
    const drawing = history.version(id, number);
    if (!drawing) return;
    const {brief, scene, notes} = drawing;
    return async ({signal, onEvent}) => {
      const fixed = await generate(model, brief, {server: 'omlx', signal, onProgress: onEvent, revise: {scene, notes: [...notes, change]}});
      if (!signal.aborted) onEvent(history.addFix(id, number, change, fixed));
    };
  },
});

async function answer(route, request, response) {
  let body = '';
  for await (const chunk of request.setEncoding('utf8')) {
    body += chunk;
    if (body.length > maxBody) return response.writeHead(413, headers).end();
  }
  let work;
  try {
    work = route(JSON.parse(body));
  } catch {}
  if (!work) return response.writeHead(400, headers).end();
  const closed = new AbortController(); // closing the page or pressing Stop ends the work in oMLX
  response.on('close', () => closed.abort());
  response.writeHead(200, {...headers, 'Content-Type': 'application/x-ndjson'});
  const send = event => { if (!closed.signal.aborted) response.write(JSON.stringify(event) + '\n'); };
  try {
    await work({signal: closed.signal, onEvent: send});
  } catch (error) {
    send({failure: error.message});
  }
  response.end();
}

export function studio(port, folder = fileURLToPath(new URL('drawings', import.meta.url))) {
  const history = openHistory(folder);
  const routes = routesFor(history);
  const server = createServer(async (request, response) => {
    const {host, origin} = request.headers;
    // Other websites must not reach this server through the browser, by posting to it or by pointing a domain at 127.0.0.1.
    const own = [`127.0.0.1:${server.address().port}`, `localhost:${server.address().port}`].includes(host);
    if (!own || (request.method === 'POST' && origin !== `http://${host}`)) return response.writeHead(403, headers).end();
    if (request.method === 'GET' && request.url === '/') {
      const page = await readFile(new URL('studio.html', import.meta.url));
      return response.writeHead(200, {...headers, 'Content-Type': 'text/html; charset=utf-8'}).end(page);
    }
    const [, wanted] = request.url.match(/^\/history(?:\/([\w-]+))?$/) ?? [undefined, null];
    if (request.method === 'GET' && wanted !== null) {
      const found = wanted ? history.load(wanted) : history.list();
      return found ? response.writeHead(200, {...headers, 'Content-Type': 'application/json'}).end(JSON.stringify(found))
        : response.writeHead(404, headers).end();
    }
    if (request.method === 'POST' && Object.hasOwn(routes, request.url)) {
      return answer(routes[request.url], request, response).catch(() => response.destroy());
    }
    response.writeHead(404, headers).end();
  });
  return new Promise((resolve, reject) => {
    server.once('error', error => reject(error.code === 'EADDRINUSE'
      ? new Error(`Port ${port} is in use. Studio may already be running: open http://127.0.0.1:${port}.`) : error));
    server.listen(port, '127.0.0.1', () => resolve(server));
  });
}
