import { test } from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'
import { once } from 'node:events'
import { setTimeout as delay } from 'node:timers/promises'
import { gateway } from '../src/server.mjs'
import { createAccess, normalize, consent } from '../src/access.mjs'
import { samples,LIMIT } from '../src/input.mjs'
import { analyze } from '../src/engine.mjs'

const sample = {sample_name:samples[0]}
const owner = () => ({owner_id:'demo',scope:'public-data-cleaning',max_tasks_per_day:1,
  expires_at:new Date(Date.now()+60000).toISOString()})
async function start(t,run,access) {
  const server = gateway(run,access).listen(0,'127.0.0.1')
  await once(server,'listening')
  t.after(()=>{server.close();server.closeAllConnections()})
  const url = 'http://127.0.0.1:'+server.address().port
  const post = (path,body=sample,headers={}) => fetch(url+'/v1/'+path,{
    method:'POST',headers:{'Content-Type':'application/json',...headers},
    body:Buffer.isBuffer(body)?body:JSON.stringify(body)})
  return {server,url,post}
}
test('HTTP validates before gate, both limits, minimal free response, discovery',async t=>{
  const {url,post} = await start(t)
  for (const path of ['summary','minimize']) {
    for (const body of [{stacktrace:123},{stacktrace:'\ud800'},Buffer.from([0xc0,0xaf])])
      assert.equal((await post(path,body)).status,400)
    assert.equal((await post(path,Buffer.alloc(LIMIT+1))).status,413)
    assert.equal((await post(path,sample,{Origin:'https://example.invalid'})).status,403)
  }
  const r = await post('minimize')
  assert.equal(r.status,402)
  assert.equal(JSON.parse(Buffer.from(r.headers.get('payment-required'),'base64')).x402Version,2)
  const summary = await (await post('summary')).json()
  assert.ok(!('root_cause_frames' in summary) && !('minimized' in summary))
  assert.deepEqual(await (await fetch(url+'/v1/summary?sample_name='+samples[0])).json(),summary)
  assert.equal((await post('summary',Buffer.alloc(LIMIT,65),{'Content-Type':'text/plain'})).status,200)
  for (const path of ['/','/SKILL.md','/llms.txt','/.well-known/agent-card.json']) {
    const res = await fetch(url+path)
    assert.equal(res.status,200)
    assert.match(res.headers.get('content-security-policy'),/frame-ancestors 'none'/)
    assert.doesNotMatch(await res.text(),/[a-z]:[\\/](?!\/)/i)
  }
})
test('reserves four slots before first body byte, disconnect releases them',async t=>{
  const {url,post,server} = await start(t)
  const slow = []
  for (let i=0;i<4;i++) {
    const ready = once(server,'request')
    const req = http.request(url+'/v1/summary',{method:'POST',headers:{'Content-Length':128}})
    req.on('error',()=>{})
    req.flushHeaders()
    slow.push(req)
    await ready
  }
  assert.equal((await post('summary')).status,503)
  slow.forEach(r=>r.destroy())
  await delay(100)
  assert.equal((await post('summary')).status,200)
})
function earn(access) {
  const task = access.challenge(owner())
  return access.submit({task_id:task.task_id,answers:normalize(task.rows)}).access_receipt
}
test('disconnect aborts work and does not charge, failed compute does not charge',async t=>{
  const access = createAccess(), receipt = earn(access)
  const started = Promise.withResolvers(), stopped = Promise.withResolvers()
  let i = 0
  const {url,post} = await start(t,async (args,full,signal)=>{
    if (i++) throw Error('compute failed')
    started.resolve()
    await once(signal,'abort')
    stopped.resolve()
    return analyze(args,full)
  },access)
  const headers = {'X-Access-Receipt':receipt}
  const req = http.request(url+'/v1/minimize',{method:'POST',headers})
  req.on('error',()=>{})
  req.end(JSON.stringify(sample))
  await started.promise
  req.destroy()
  await stopped.promise
  assert.equal((await post('minimize',sample,headers)).status,500)
  assert.equal(access.authorize(receipt)().credits_remaining,2)
})
test('concurrent last work credit and concurrent voucher replay each commit once',async t=>{
  const {post} = await start(t)
  const task = await (await post('work/challenge',{}, {'X-Owner-Consent':JSON.stringify(owner())})).json()
  const answer = {task_id:task.task_id,answers:normalize(task.rows)}
  const {access_receipt} = await (await post('work/submit',answer)).json()
  assert.equal((await post('work/submit',answer)).status,403)
  const headers = {'X-Access-Receipt':access_receipt}
  for (let i=0;i<2;i++) assert.equal((await post('minimize',sample,headers)).status,200)
  const {payment_signature} = await (await post('x402/sandbox',{})).json()
  for (const h of [headers,{'PAYMENT-SIGNATURE':payment_signature}]) {
    const results = await Promise.all([post('minimize',sample,h),post('minimize',sample,h)])
    assert.deepEqual(results.map(r=>r.status).sort(),[200,402])
  }
})
test('strict calendar and task caps, expiry checked again at commit',()=>{
  const c = owner()
  for (const date of ['2099-02-29T10:00:00Z','2099-04-31T00:00:00.000Z','2099-01-01T24:00:00Z','2000-01-01T00:00:00Z'])
    assert.throws(()=>consent({...c,expires_at:date},Date.now()))
  consent({...c,expires_at:'2096-02-29T10:00:00Z'},Date.now())
  let now = Date.now()
  const access = createAccess(()=>now)
  const spend = access.authorize(earn(access))
  assert.throws(()=>access.challenge(c))
  now += 600000
  assert.throws(spend)
})
test('10000 live nonces are protected, only expired slots are reclaimed',()=>{
  let now = 1
  const access = createAccess(()=>now)
  const first = access.voucher()
  access.authorize(null,first)()
  now++
  const second = access.voucher()
  access.authorize(null,second)()
  for(let i=2;i<10000;i++) access.authorize(null,access.voucher())()
  assert.throws(()=>access.authorize(null,access.voucher()),/nonce_limit/)
  assert.throws(()=>access.authorize(null,first),/invalid_voucher/)
  now = 120001
  access.authorize(null,access.voucher())()
  for (const token of [first,second]) assert.throws(()=>access.authorize(null,token),/invalid_voucher/)
  assert.throws(()=>access.authorize(null,access.voucher()),/nonce_limit/)
})
