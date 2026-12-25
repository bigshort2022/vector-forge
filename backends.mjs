// One function per local server. Each takes {model, messages, schema, request, signal}
// and returns {text, usage}. Neither server ever receives a brief before its model is checked.

// The model answered, but not with a usable design. Any other error is a setup or server failure.
export class DesignError extends Error {
  constructor(message, {usage, text}) {
    super(message);
    Object.assign(this, {usage, text});
  }
}

async function call(server, url, timeout, {signal, ...options}) {
  const signals = [AbortSignal.timeout(timeout), ...(signal ? [signal] : [])];
  try {
    return await fetch(url, {redirect: 'error', signal: AbortSignal.any(signals), ...options});
  } catch (error) {
    if (error.cause?.code === 'ECONNREFUSED') throw new Error(`Start ${server} on ${new URL(url).host}.`);
    throw error;
  }
}

async function ollamaCall(route, data) {
  const response = await call('Ollama', `http://127.0.0.1:11434/api/${route}`, 120_000, {
    method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify(data),
  });
  if (!response.ok) throw new Error(`Ollama ${route} returned HTTP ${response.status}. Check ollama list and the server.`);
  return response.json();
}

async function ollama({model, messages, schema, request}) {
  const localOnly = 'Choose an installed local GGUF model, not a cloud model.';
  if (/cloud/i.test(model)) throw new Error(localOnly);
  // Check metadata before releasing the brief, including for renamed cloud models.
  const info = await ollamaCall('show', {model});
  if (info.details?.format !== 'gguf' || info.remote_model || info.remote_host) throw new Error(localOnly);
  const result = await ollamaCall('chat', {
    model, messages, stream: false, format: schema, options: {temperature: 0.3, num_predict: 3000, ...request},
  });
  const answer = {text: result.message?.content, usage: {completion_tokens: result.eval_count}};
  const incomplete = 'Ollama returned an incomplete design. Try a simpler brief.';
  if (!result.done) throw new Error(incomplete);
  if (result.done_reason === 'length') throw new DesignError(incomplete, answer);
  return answer;
}

const omlxTimeout = 600_000;
// Node's fetch gives up by itself after 5 minutes without headers or body data.
const stalls = ['UND_ERR_HEADERS_TIMEOUT', 'UND_ERR_BODY_TIMEOUT'];

function reasonIn(body) {
  const reason = body?.error?.message || body?.error || body?.detail;
  return reason && (typeof reason === 'string' ? reason : JSON.stringify(reason));
}

// Reads a streamed answer into the same form as a complete one.
async function collect(response, onDelta) {
  const message = {content: '', reasoning_content: ''};
  let rest = '', finish_reason, usage;
  for await (const text of response.body.pipeThrough(new TextDecoderStream())) {
    const lines = (rest + text).split('\n');
    rest = lines.pop();
    let changed = false;
    for (const line of lines) {
      if (!line.startsWith('data: ') || line.startsWith('data: [DONE]')) continue;
      const chunk = JSON.parse(line.slice(6));
      if (chunk.error) return chunk;
      usage = chunk.usage ?? usage;
      const choice = chunk.choices?.[0];
      finish_reason = choice?.finish_reason ?? finish_reason;
      for (const key of Object.keys(message)) {
        if (!choice?.delta?.[key]) continue;
        message[key] += choice.delta[key];
        changed = true;
      }
    }
    if (changed) onDelta(message);
  }
  if (!finish_reason) throw new TypeError('The stream ended early.');
  return {choices: [{message, finish_reason}], usage};
}

// With onDelta, body.stream must be true; it receives the message so far.
export async function omlxCall(route, body, {signal, onDelta} = {}) {
  const key = process.env.OMLX_API_KEY?.trim();
  if (!key) throw new Error('Set OMLX_API_KEY to the oMLX server key.');
  if (/[^\x21-\x7e]/.test(key)) throw new Error('OMLX_API_KEY contains invalid characters.');
  try {
    const response = await call('oMLX', `http://127.0.0.1:8000/v1/${route}`, omlxTimeout, {
      method: body ? 'POST' : 'GET',
      headers: {Authorization: `Bearer ${key}`, ...(body && {'Content-Type': 'application/json'})},
      body: body && JSON.stringify(body),
      signal,
    });
    if (response.status === 401 || response.status === 403) throw new Error('oMLX rejected OMLX_API_KEY.');
    const result = await (response.ok && onDelta ? collect(response, onDelta) : response.json()).catch(error => {
      if (!(error instanceof SyntaxError)) throw error;
      if (response.status !== 503) throw new Error(`oMLX returned HTTP ${response.status} without valid JSON.`);
    });
    const reason = reasonIn(result);
    if (response.status === 503) {
      throw new Error(reason ? `oMLX is unavailable (HTTP 503): ${reason}` : 'oMLX is busy. Try again shortly.');
    }
    // Slow requests commit to HTTP 200 early, so failures can also arrive in the body.
    if (!response.ok || !result || result.error) {
      throw new Error(`oMLX returned an error (HTTP ${response.status}): ${reason || 'no details'}`);
    }
    return result;
  } catch (error) {
    if (stalls.includes(error.cause?.code)) throw new Error('oMLX stopped responding.');
    if (error.name === 'TimeoutError') throw new Error(`oMLX did not answer within ${omlxTimeout / 60_000} minutes.`);
    if (error instanceof TypeError) throw new Error('The connection to oMLX was lost. Check its terminal.');
    throw error;
  }
}

async function omlx({model, messages, strictSchema, request, signal, onDelta}) {
  const {data} = await omlxCall('models', undefined, {signal});
  if (!data?.some(entry => entry.id === model)) throw new Error(`oMLX does not list the model ${model}.`);
  // structured_outputs fails with HTTP 400 when the schema cannot be enforced; response_format only warns.
  const result = await omlxCall('chat/completions', {
    model, messages, ...(onDelta ? {stream: true, stream_options: {include_usage: true}} : {stream: false}),
    structured_outputs: {json: strictSchema}, ...request,
  }, {signal, onDelta});
  const choice = result.choices?.[0];
  const missing = 'oMLX returned no design.';
  if (!choice) throw new Error(missing);
  const answer = {text: choice.message?.content, usage: result.usage};
  if (choice.finish_reason === 'length') throw new DesignError('oMLX returned an incomplete design. Try a simpler brief.', answer);
  if (!answer.text) throw new DesignError(missing, answer);
  return answer;
}

export const backends = {ollama, omlx};
