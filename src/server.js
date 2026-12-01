// Standalone HTTP server that runs the Netlify-style handlers in src/api
// outside Netlify (e.g. in Docker behind nginx).
import http from 'node:http'
import { randomUUID } from 'node:crypto'

import { handler as index } from './api/index'
import { handler as factsheet } from './api/factsheet'
import { handler as feedback } from './api/feedback'
import { handler as layer } from './api/layer'
import { handler as recordRegister } from './api/record-register'
import { handler as search } from './api/search'
import { handler as syncLayerBackground } from './api/sync-layer-background'
import { handler as syncViewerLayerBackground } from './api/sync-viewer-layer-background'
import { handler as viewerLayer } from './api/viewer-layer'

const functions = {
  index,
  factsheet,
  feedback,
  layer,
  'record-register': recordRegister,
  search,
  'sync-layer-background': syncLayerBackground,
  'sync-viewer-layer-background': syncViewerLayerBackground,
  'viewer-layer': viewerLayer,
}

const PORT = Number(process.env.PORT) || 8080
const HOST = process.env.HOST || '0.0.0.0'
// Same request body limit as Netlify Functions.
const MAX_BODY_BYTES = 6 * 1024 * 1024

const pendingJobs = new Set()

function resolveFunctionName(pathname) {
  if (pathname === '/' || pathname === '') return 'index'

  const match = pathname.match(/^\/(?:api|\.netlify\/functions)\/([a-z0-9-]+)\/?$/)
  if (match && Object.hasOwn(functions, match[1])) return match[1]

  return undefined
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = []
    let size = 0
    req.on('data', (chunk) => {
      size += chunk.length
      if (size > MAX_BODY_BYTES) {
        reject(Object.assign(new Error('Payload too large'), { statusCode: 413 }))
        req.destroy()
        return
      }
      chunks.push(chunk)
    })
    req.on('end', () => resolve(size ? Buffer.concat(chunks).toString('utf8') : null))
    req.on('error', reject)
  })
}

function toLambdaEvent(req, url, body, requestId) {
  const headers = {}
  for (const [name, value] of Object.entries(req.headers)) {
    headers[name] = Array.isArray(value) ? value.join(', ') : value
  }
  // Handlers log the Netlify request id; reuse nginx's X-Request-Id when present.
  headers['x-nf-request-id'] ??= requestId

  const queryStringParameters = {}
  const multiValueQueryStringParameters = {}
  for (const [key, value] of url.searchParams) {
    queryStringParameters[key] ??= value
    ;(multiValueQueryStringParameters[key] ??= []).push(value)
  }

  return {
    httpMethod: req.method,
    path: url.pathname,
    rawUrl: url.href,
    rawQuery: url.search.slice(1),
    headers,
    queryStringParameters,
    multiValueQueryStringParameters,
    body,
    isBase64Encoded: false,
  }
}

function send(res, { statusCode = 200, headers = {}, body, isBase64Encoded } = {}) {
  const payload =
    body == null ? '' : isBase64Encoded ? Buffer.from(body, 'base64') : String(body)
  res.writeHead(statusCode, headers)
  res.end(payload)
}

async function handleRequest(req, res) {
  const requestId = req.headers['x-request-id'] || randomUUID()
  const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`)

  if (url.pathname === '/healthz') {
    return send(res, { statusCode: 200, headers: { 'content-type': 'text/plain' }, body: 'ok' })
  }

  const name = resolveFunctionName(url.pathname)
  if (!name) {
    return send(res, {
      statusCode: 404,
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ error: 'Not found' }),
    })
  }

  let body
  try {
    body = await readBody(req)
  } catch (error) {
    return send(res, { statusCode: error.statusCode || 400 })
  }

  const event = toLambdaEvent(req, url, body, requestId)
  const fn = functions[name]

  // Netlify background functions answer 202 immediately and keep running.
  if (name.endsWith('-background')) {
    send(res, { statusCode: 202 })
    const job = Promise.resolve()
      .then(() => fn(event, {}))
      .then((result) =>
        console.log(`[server] ${name} finished`, { requestId, statusCode: result?.statusCode }),
      )
      .catch((error) => console.error(`[server] ${name} failed`, { requestId, error }))
      .finally(() => pendingJobs.delete(job))
    pendingJobs.add(job)
    return
  }

  send(res, await fn(event, {}))
}

function createServer() {
  return http.createServer((req, res) => {
    handleRequest(req, res).catch((error) => {
      console.error('[server] Unhandled error', error)
      if (!res.headersSent) send(res, { statusCode: 500 })
      else res.end()
    })
  })
}

function start() {
  const server = createServer()
  server.listen(PORT, HOST, () => console.log(`[server] Listening on http://${HOST}:${PORT}`))

  const shutdown = async (signal) => {
    console.log(`[server] ${signal} received, waiting for ${pendingJobs.size} background job(s)`)
    server.close()
    await Promise.allSettled([...pendingJobs])
    process.exit(0)
  }
  process.once('SIGTERM', shutdown)
  process.once('SIGINT', shutdown)
}

start()
