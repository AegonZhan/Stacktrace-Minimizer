#!/usr/bin/env node
import { open } from 'node:fs/promises'
import { LIMIT, decode, languages } from '../src/input.mjs'
import { normalize } from '../src/access.mjs'

function reject(message) { throw new Error(message) }
export function origin(url) {
  const match = /^http:\/\/(?:127\.0\.0\.1|localhost)(?::(\d+))?\/?$/.exec(url)
  if (!match) reject('loopback_only')
  if (match[1] !== undefined) {
    const port = Number(match[1])
    if (!Number.isInteger(port) || port < 1 || port > 65535 || port === 4173) reject('invalid_port')
  }
  let target
  try { target = new URL(url) } catch { reject('invalid_port') }
  target.hostname = '127.0.0.1'
  return target.origin
}
export async function read(path) {
  const file = await open(path,'r')
  try {
    const stats = await file.stat()
    if (!stats.isFile() || stats.size > LIMIT) reject('invalid_file_or_size')
    const buffer = Buffer.alloc(LIMIT+1)
    let size = 0
    while (size < buffer.length) {
      const {bytesRead} = await file.read(buffer,size,buffer.length-size)
      if (!bytesRead) break
      size += bytesRead
    }
    return decode(buffer.subarray(0,size))
  } finally { await file.close() }
}
export async function main(argv, timeout = 10000) {
  const [mode,...args] = argv
  if (!['discover','summary','minimize-via-work','minimize-via-x402-sandbox'].includes(mode)) reject('usage')
  const file = mode === 'discover' ? null : args.shift()
  const opts = new Map()
  while (args.length) {
    const key = args.shift()
    if (!['--url','--language','--owner-id'].includes(key) || !args[0] || opts.has(key)) reject('usage')
    opts.set(key,args.shift())
  }
  const url = origin(opts.get('--url') ?? 'http://127.0.0.1:8791')
  const signal = AbortSignal.timeout(timeout)
  async function request(route, body, headers={}) {
    const response = await fetch(url+route,{
      method:body ? 'POST':'GET', redirect:'error',signal,
      headers:{'Content-Type':'application/json',...headers},body
    })
    if (!response.ok) reject('HTTP_'+response.status)
    return response.json()
  }
  if (mode === 'discover') return request('/.well-known/agent-card.json')
  if (!file) reject('missing_file')
  const language = opts.get('--language') ?? 'auto'
  if (!languages.includes(language)) reject('invalid_language')
  const stacktrace = await read(file)
  const body = JSON.stringify({stacktrace,language})
  const headers = {}
  let payload = body
  if (Buffer.byteLength(body)>LIMIT) {
    if (language !== 'auto') reject('json_too_large')
    payload = stacktrace
    headers['Content-Type'] = 'text/plain'
  }
  if (mode === 'summary') return request('/v1/summary',payload,headers)
  if (mode === 'minimize-via-work') {
    const owner_id = opts.get('--owner-id')
    if (!owner_id) reject('owner_id_required')
    const task = await request('/v1/work/challenge','{}',{'X-Owner-Consent':JSON.stringify({
      owner_id, scope:'public-data-cleaning', max_tasks_per_day:1,
      expires_at:new Date(Date.now()+600000).toISOString()
    })})
    const paid = await request('/v1/work/submit',JSON.stringify({task_id:task.task_id,answers:normalize(task.rows)}))
    headers['X-Access-Receipt'] = paid.access_receipt
  } else headers['PAYMENT-SIGNATURE'] = (await request('/v1/x402/sandbox','{}')).payment_signature
  return request('/v1/minimize',payload,headers)
}
if (import.meta.main) {
  try { console.log(JSON.stringify(await main(process.argv.slice(2)),null,2)) }
  catch (err) {
    console.error(/^(?:[a-z_]+|HTTP_\d+)$/.test(err.message) ? err.message : 'request_or_file_failed')
    process.exitCode = 1
  }
}
