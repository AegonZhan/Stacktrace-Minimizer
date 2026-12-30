import http from 'node:http'
import { Worker } from 'node:worker_threads'
import { readFileSync } from 'node:fs'
import { createAccess, encode, offer } from './access.mjs'
import { input, samples, LIMIT, fail, decode, parseJSON } from './input.mjs'

const card = {
  name: 'Stacktrace-Minimizer', version: '1.0.0', data_only: true, samples,
  summary: '/v1/summary', minimize: '/v1/minimize', skill: '/SKILL.md',
  work: { challenge: '/v1/work/challenge', submit: '/v1/work/submit', receipt: 'X-Access-Receipt' },
  sandbox: '/v1/x402/sandbox'
}
const files = new Map([
  ['/mark.svg',['web/mark.svg','image/svg+xml']],
  ['/', ['web/index.html','text/html']], ['/app.js',['web/app.js','text/javascript']],
  ['/app.css',['web/app.css','text/css']], ['/SKILL.md',['SKILL.md','text/plain']],
  ['/llms.txt',['llms.txt','text/plain']]
])
const policy = "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; img-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'"
export function compute(args, full, signal) {
  return new Promise((resolve, reject) => {
    signal.throwIfAborted()
    const worker = new Worker(new URL('./worker.mjs', import.meta.url), {workerData:{args,full},execArgv:[]})
    const cancel = () => { worker.terminate(); reject(signal.reason) }
    signal.addEventListener('abort', cancel, {once:true})
    worker.once('message',resolve)
    worker.once('error',reject)
    worker.once('exit', () => {
      signal.removeEventListener('abort', cancel)
      reject(new Error('worker_exit'))
    })
  })
}
async function body(req, signal) {
  if (+req.headers['content-length'] > LIMIT) fail(413,'input_too_large')
  const chunks = []
  let size = 0
  for await (const part of req.iterator({destroyOnReturn:false})) {
    signal.throwIfAborted()
    size += part.length
    if (size > LIMIT) fail(413,'input_too_large')
    chunks.push(part)
  }
  const raw = decode(Buffer.concat(chunks))
  if (req.headers['content-type']?.split(';')[0] === 'text/plain') return {stacktrace:raw}
  return parseJSON(raw)
}

export function gateway(run = compute, access = createAccess()) {
  let active = 0
  const server = http.createServer({requestTimeout:15000,headersTimeout:10000}, async (req,res) => {
    res.setHeader('Content-Security-Policy',policy)
    res.setHeader('Cache-Control','no-store')
    res.setHeader('X-Content-Type-Options','nosniff')
    function send(status, data, mime = 'application/json') {
      if (res.destroyed) return
      if (!req.complete || status === 503) res.setHeader('Connection','close')
      res.writeHead(status, {'Content-Type': mime+'; charset=utf-8'})
      res.end(typeof data === 'string' ? data : JSON.stringify({data_only:true,...data}))
    }
    const controller = new AbortController()
    const {signal} = controller
    const abort = () => controller.abort()
    req.once('aborted',abort)
    res.once('close', () => { if (!res.writableFinished) abort() })
    let held = false
    try {
      const host = req.headers.host
      if (!['localhost','127.0.0.1'].some(h => host === h+':'+req.socket.localPort || (host === h && req.socket.localPort === 80)) ||
          (req.headers.origin && req.headers.origin !== 'http://'+host) ||
          req.headers['sec-fetch-site'] === 'cross-site') fail(403,'loopback_only')
      const [path, query] = req.url.split('?')
      const get = req.method === 'GET'
      if (get && files.has(path)) {
        const [name,mime] = files.get(path)
        return send(200,readFileSync(new URL('../'+name,import.meta.url),'utf8'),mime)
      }
      if (get && path === '/.well-known/agent-card.json') return send(200,card)
      if (get && path.startsWith('/samples/')) return send(200,input({sample_name:path.slice(9)}).stacktrace,'text/plain')
      if (!(get && path === card.summary) && req.method !== 'POST') fail(404,'not_found')
      if (active >= 4) fail(503,'busy')
      active++
      held = true
      const args = get ? Object.fromEntries(new URLSearchParams(query)) : await body(req,signal)
      signal.throwIfAborted()
      if (path === card.work.challenge) return send(200,access.challenge(parseJSON(req.headers['x-owner-consent'] ?? 'null')))
      if (path === card.work.submit) return send(200,access.submit(args))
      if (path === card.sandbox) return send(200,{payment_signature:access.voucher()})
      const full = path === card.minimize
      if (!full && path !== card.summary) fail(404,'not_found')
      const validated = input(args)
      const charge = full && access.authorize(req.headers['x-access-receipt'],req.headers['payment-signature'])
      const result = await run(validated,full,signal)
      signal.throwIfAborted()
      if (res.destroyed || req.socket.destroyed) return
      if (charge) Object.assign(result,charge())
      if (result.sandbox) res.setHeader('PAYMENT-RESPONSE',encode({success:true,sandbox:true}))
      send(200,result)
    } catch (err) {
      if (signal.aborted) return
      if (err.status === 402) {
        res.setHeader('PAYMENT-REQUIRED',encode(offer))
        res.setHeader('X-Work-For-Access',card.work.challenge)
        return send(402,{error:err.message,work:card.work,sandbox:card.sandbox})
      }
      send(err.status || 500,{error:err.status ? err.message : 'internal_error'})
    } finally {
      if (held) active--
    }
  })
  server.setTimeout(15000, socket => socket.destroy())
  return server
}
if (import.meta.main) {
  const args = process.argv.slice(2)
  const port = args.length ? Number(args[1]) : 8791
  if ((args.length && (args.length !== 2 || args[0] !== '--port')) ||
      !Number.isInteger(port) || port < 1 || port > 65535 || port === 4173) fail(400,'invalid_port')
  gateway().listen(port,'127.0.0.1', () => console.log('http://127.0.0.1:'+port))
}
