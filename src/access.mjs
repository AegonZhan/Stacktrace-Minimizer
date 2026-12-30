import { randomBytes, createHmac, timingSafeEqual } from 'node:crypto'
import { fields, fail } from './input.mjs'

const id = () => randomBytes(24).toString('hex')
export const encode = obj => Buffer.from(JSON.stringify(obj)).toString('base64')
export const offer = {
  x402Version: 2, resource: { url: '/v1/minimize', mimeType: 'application/json' },
  accepts: [{ scheme: 'exact', network: 'eip155:8453', asset: 'USDC', amount: '10000',
    payTo: 'sandbox-only', maxTimeoutSeconds: 120, extra: { sandbox: true } }]
}
export function consent(value, now) {
  fields(value, ['owner_id','scope','max_tasks_per_day','expires_at'])
  const {owner_id, scope, max_tasks_per_day: cap, expires_at: date} = value
  const exp = typeof date === 'string' ? Date.parse(date) : NaN
  if (typeof owner_id !== 'string' || !/^[a-z0-9._-]{1,64}$/i.test(owner_id) ||
      scope !== 'public-data-cleaning' || !Number.isInteger(cap) || cap < 1 || cap > 100 ||
      !Number.isFinite(exp) || exp <= now ||
      !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{3})?Z$/.test(date) ||
      new Date(exp).toISOString() !== date.replace(/(\d\d)Z$/, (s, sec) => date.includes('.') ? s : sec+'.000Z'))
    fail(403, 'invalid_consent')
  return { owner_id, cap, exp }
}

// State and signing key belong to one gateway or stdio process.
export function createAccess(clock = Date.now) {
  const tasks = new Map(), receipts = new Map(), owners = new Map(), spent = new Map()
  const key = randomBytes(32)
  const sign = data => createHmac('sha256', key).update(data).digest('hex')
  let day = ''
  function clean(map) {
    if (map.size < 10000) return
    for (const [k, v] of map) if (v.exp <= clock()) map.delete(k)
    if (map.size >= 10000) fail(503, 'pool_full')
  }
  function quota(c) {
    const today = new Date(clock()).toISOString().slice(0,10)
    if (today !== day) { owners.clear(); day = today }
    const n = owners.get(c.owner_id) ?? 0
    if (n >= c.cap || c.exp <= clock()) fail(403, 'consent_exhausted')
    if (!n && owners.size >= 10000) fail(503, 'pool_full')
    return n
  }
  function challenge(value) {
    const c = consent(value, clock())
    quota(c)
    clean(tasks)
    const task_id = id()
    const records = ['  PUBLIC   Library ', ' City  PARK  ', '  Open   Museum ', '  Rail Station ']
    const index = parseInt(task_id[0],16) % records.length
    const rows = [records[index], records[(index+1)%records.length]]
    tasks.set(task_id, { c, answers: normalize(rows), exp: Math.min(c.exp,clock()+60000) })
    return { task_id, rows, instruction: 'Trim, collapse whitespace and lowercase each row.' }
  }
  function submit(data) {
    fields(data,['task_id','answers'])
    const task = tasks.get(data.task_id)
    tasks.delete(data.task_id)
    if (!task || task.exp <= clock() || JSON.stringify(task.answers) !== JSON.stringify(data.answers))
      fail(403, 'invalid_work')
    const n = quota(task.c)
    clean(receipts)
    const access_receipt = id()
    receipts.set(access_receipt,{ exp: Math.min(task.c.exp,clock()+600000), left: 3 })
    owners.set(task.c.owner_id, n+1)
    return { access_receipt, credits: 3 }
  }
  function voucher() {
    const nonce = id(), exp = clock()+120000
    return encode({ x402Version: 2, accepted: offer.accepts[0],
      payload: { nonce, exp, mac: sign(nonce+':'+exp) } })
  }
  // Check once before scheduling and recheck synchronously at commit.
  function authorize(receipt, payment) {
    if (receipt && payment) fail(400, 'choose_one_rail')
    if (receipt) {
      const r = receipts.get(receipt)
      function check() {
        if (!r || r.left <= 0 || r.exp <= clock()) fail(402, 'receipt_required')
      }
      check()
      return () => { check(); return { credits_remaining: --r.left } }
    }
    let token
    if (typeof payment === 'string' && payment.length <= 2048) {
      try { token = JSON.parse(Buffer.from(payment,'base64').toString('utf8')) } catch {}
    }
    const {nonce,exp,mac} = token?.payload ?? {}
    const expectedMac = typeof nonce === 'string' && /^[a-f0-9]{48}$/.test(nonce) && Number.isSafeInteger(exp)
      ? sign(nonce+':'+exp) : ''
    const macOk = typeof mac === 'string' && mac.length === expectedMac.length &&
      /^[a-f0-9]{64}$/.test(mac) &&
      timingSafeEqual(Buffer.from(mac,'utf8'), Buffer.from(expectedMac,'utf8'))
    if (token?.x402Version !== 2 || JSON.stringify(token.accepted) !== JSON.stringify(offer.accepts[0]) ||
        !expectedMac || !macOk || encode(token) !== payment) fail(402,'access_required')
    function check() {
      const now = clock()
      if (exp <= now || spent.has(nonce)) fail(402, 'invalid_voucher')
      if (spent.size >= 10000) {
        for (const [id, deadline] of spent) if (deadline <= now) spent.delete(id)
      }
      if (spent.size >= 10000) fail(503, 'nonce_limit')
    }
    check()
    return () => { check(); spent.set(nonce,exp); return { sandbox: true } }
  }
  return { challenge, submit, voucher, authorize }
}
export function normalize(rows) {
  return rows.map(row => row.trim().replace(/\s+/g,' ').toLowerCase())
}
