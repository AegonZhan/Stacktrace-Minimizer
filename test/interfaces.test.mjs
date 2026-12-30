import { test } from 'node:test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { execFile, spawn } from 'node:child_process'
import { promisify } from 'node:util'
import { createInterface } from 'node:readline'
import { readFileSync } from 'node:fs'
import { writeFile,mkdtemp,rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import http from 'node:http'
import { origin,read,main } from '../bin/stacktrace-agent.mjs'
import { samples,LIMIT } from '../src/input.mjs'
import { gateway } from '../src/server.mjs'
import { createAccess } from '../src/access.mjs'

async function listen(t,server) {
  server.listen(0,'127.0.0.1')
  await once(server,'listening')
  t.after(()=>{server.close();server.closeAllConnections()})
  return 'http://127.0.0.1:'+server.address().port
}
test('CLI strict loopback allowlist, rejects redirects, times out',async t=>{
  for(const s of ['https://localhost','http://localhost.evil','http://127.1','http://2130706433',
    'http://127.0.0.1:4173','http://localhost@evil','http://127.0.0.1/test','http://localhost:99999'])
    assert.throws(()=>origin(s))
  assert.throws(()=>origin('http://127.0.0.1:99999'),/invalid_port/)
  assert.throws(()=>origin('http://127.0.0.1:0'),/invalid_port/)
  assert.equal(origin('http://localhost:8791/'),'http://127.0.0.1:8791')
  let hits = 0
  const url = await listen(t,http.createServer((req,res)=>{
    hits++
    res.writeHead(302,{Location:'/elsewhere'});res.end()
  }))
  await assert.rejects(main(['discover','--url',url]))
  assert.equal(hits,1)
  const hung = await listen(t,http.createServer(()=>{}))
  await assert.rejects(main(['discover','--url',hung],100),{name:'TimeoutError'})
})
test('CLI file bounds and nonzero exit, real summary and both access rails',async t=>{
  const dir = await mkdtemp(join(tmpdir(),'stack-file-'))
  t.after(()=>rm(dir,{recursive:true,force:true}))
  const file = join(dir,'stack.log')
  await writeFile(file,Buffer.alloc(LIMIT+1))
  await assert.rejects(read(file),/size/)
  await writeFile(file,Buffer.from([255]))
  await assert.rejects(read(file),/utf8/)
  const url = await listen(t,gateway())
  const run = (...args) => promisify(execFile)(process.execPath,['bin/stacktrace-agent.mjs',...args,'--url',url])
  await assert.rejects(run('summary',file),{code:1})
  for(const mode of ['summary','minimize-via-work','minimize-via-x402-sandbox']) {
    const {stdout} = await run(mode,'samples/'+samples[0],'--owner-id','demo')
    assert.equal('minimized' in JSON.parse(stdout),mode!=='summary')
  }
})
function rpc(t) {
  const child = spawn(process.execPath,['mcp/server.mjs'],{stdio:['pipe','pipe','inherit']})
  t.after(()=>child.stdin.end())
  const lines = createInterface({input:child.stdout})[Symbol.asyncIterator]()
  let id = 0
  async function request(method,params) {
    child.stdin.write(JSON.stringify({jsonrpc:'2.0',id:++id,method,params})+'\n')
    const r = JSON.parse((await lines.next()).value)
    assert.equal(r.id,id)
    assert.equal(r.jsonrpc,'2.0')
    assert.ok(r.result)
    return r.result
  }
  async function call(args,err=false,name='stacktrace_minimize') {
    const r = await request('tools/call',{name,arguments:args})
    assert.equal(r.isError,err)
    assert.ok(r.data_only && r.structuredContent.data_only)
    assert.deepEqual(JSON.parse(r.content[0].text),r.structuredContent)
    return r.structuredContent
  }
  return {request,call,child}
}
function schema(s) {
  for (const k of ['oneOf','anyOf','allOf']) assert.ok(!(k in s))
  if (s.type==='object') assert.equal(s.additionalProperties,false)
  for (const field of Object.values(s.properties??{})) {
    assert.ok(field.description.trim())
    schema(field)
  }
}
test('MCP stdio handshake, recursive descriptions, auth isolation, 3 uses', {timeout:12000},async t=>{
  const {request,call,child} = rpc(t)
  const init = await request('initialize',{protocolVersion:'2025-06-18',capabilities:{},clientInfo:{name:'test',version:'1'}})
  assert.equal(init.protocolVersion,'2025-06-18')
  child.stdin.write('{"jsonrpc":"2.0","method":"notifications/initialized"}\n')
  const {tools} = await request('tools/list')
  assert.equal(tools.length,2)
  assert.ok(tools[0].annotations.readOnlyHint)
  tools.forEach(tool=>schema(tool.inputSchema))
  const sample = {sample_name:samples[2]}
  const preview = await call(sample,false,'stacktrace_summary')
  assert.equal(preview.secret_warnings.length,2)
  assert.ok(!preview.minimized)
  assert.equal((await call({})).status,'authorization_required')
  await call(sample,true)
  for (const tool of tools) {
    for (const stacktrace of [false,'a'.repeat(LIMIT+1)]) await call({stacktrace},true,tool.name)
  }
  const first = await call({...sample,owner_consent:{owner_id:'local',scope:'public-data-cleaning',max_tasks_per_day:1,
    expires_at:new Date(Date.now()+60000).toISOString()}})
  assert.equal(first.credits_remaining,2)
  assert.doesNotMatch(JSON.stringify(first),/FAKE_SAMPLE_TOKEN|operator@example/)
  const paid = {...sample,access_receipt:first.access_receipt}
  assert.throws(()=>createAccess().authorize(first.access_receipt))
  await rpc(t).call(paid,true)
  assert.equal((await call(paid)).credits_remaining,1)
  assert.equal((await call(paid)).credits_remaining,0)
  await call(paid,true)
})
const file = path=>readFileSync(path,'utf8')
test('Glama metadata, runtime, JSON docs',()=>{
  assert.deepEqual(JSON.parse(file('glama.json')),{$schema:'https://glama.ai/mcp/schemas/server.json',maintainers:['AegonZhan']})
  assert.ok(!JSON.parse(file('package.json')).dependencies)
  for(const doc of ['README.md','README.zh-CN.md','SKILL.md']) {
    const blocks = [...file(doc).matchAll(/\x60{3}json\r?\n([\s\S]*?)\x60{3}/g)]
    assert.ok(blocks.length)
    for(const [,example] of blocks) JSON.parse(example)
  }
})
test('offline UI has safe sinks, locked controls and fresh states',()=>{
  const html = file('web/index.html'), js = file('web/app.js')
  assert.match(html,/default-src 'none'/)
  assert.doesNotMatch(html,/frame-ancestors|style\s*=|<style|https?:\/\//i)
  assert.doesNotMatch(js,/innerHTML|outerHTML|insertAdjacentHTML|\.style\b|eval\(/)
  assert.match(js,/el.disabled = true/)
  assert.match(js,/finally \{/)
  assert.match(js,/status === 402\) \{\s*receipt = ''/)
  assert.match(js,/onchange = \(\) => reset\(\)/)
})

test('MCP worker deadline returns a tool error without blocking the session',async()=>{
  const {session} = await import('../mcp/server.mjs')
  const call = session(1)
  const timed = await call('stacktrace_summary',{stacktrace:'x'.repeat(LIMIT)})
  assert.equal(timed.isError,true)
  assert.equal((await call('stacktrace_minimize',{})).structuredContent.status,'authorization_required')
})
