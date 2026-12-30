import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import assert from 'node:assert/strict'
import { setTimeout as delay } from 'node:timers/promises'
import { gateway } from '../src/server.mjs'

const chrome = process.env.CHROME_BIN || (process.platform === 'win32'
  ? join(process.env.ProgramFiles,'Google','Chrome','Application','chrome.exe') : 'google-chrome')
const dir = await mkdtemp(join(tmpdir(),'trace-chrome-'))
const server = gateway().listen(0,'127.0.0.1')
await once(server,'listening')
const url = 'http://127.0.0.1:'+server.address().port
const child = spawn(chrome,['--headless=new','--no-first-run','--no-default-browser-check',
  ...(process.env.CHROME_ISOLATED_TEST === '1' ? ['--no-sandbox'] : []),
  '--disable-default-apps','--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1',
  '--disable-gpu','--in-process-gpu','--disable-background-networking','--disable-extensions','--disable-sync','--disable-component-update',
  '--remote-debugging-port=0','--user-data-dir='+dir,'about:blank'],{windowsHide:true,stdio:['ignore','ignore','pipe']})
const exited = once(child,'exit')
let socket, send
try {
  const address = await new Promise((resolve,reject) => {
    const timer = setTimeout(()=>reject(Error('Chrome timeout')),15000)
    let log = ''
    child.on('error',reject)
    child.once('exit',code => reject(Error('Chrome exit '+code+' '+log.slice(-500))))
    child.stderr.on('data',chunk=>{
      if (process.env.CHROME_DEBUG) process.stderr.write(chunk)
      log += chunk
      const match = log.match(/DevTools listening on ws:\/\/127\.0\.0\.1:(\d+)\//)
      if (match) { clearTimeout(timer); resolve('http://127.0.0.1:'+match[1]) }
    })
  })
  await delay(900)
  const tabs = await (await fetch(address+'/json/list')).json()
  if (process.env.CHROME_DEBUG) console.error(tabs.map(t=>[t.type,t.url]))
  socket = new WebSocket(tabs.find(t=>t.type==='page').webSocketDebuggerUrl)
  await once(socket,'open')
  socket.onclose = e => { if (process.env.CHROME_DEBUG) console.error('socket close',e.code) }
  let seq = 0, report
  const requests = new Map()
  send = (method,params={}) => new Promise((resolve,reject)=>{
    const id = ++seq
    const timer = setTimeout(()=>reject(Error(method+' timeout')),10000)
    requests.set(id, data => { clearTimeout(timer); data.error ? reject(Error(data.error.message)) : resolve(data.result) })
    socket.send(JSON.stringify({id,method,params}))
  })
  socket.onmessage = e => {
    const {id,method,params:p,...rest} = JSON.parse(e.data)
    if (id) { requests.get(id)(rest); requests.delete(id); return }
    if (!report) return
    if (method==='Runtime.exceptionThrown') report.exceptions++
    if (method==='Runtime.consoleAPICalled' && p.type==='error') report.errors++
    if (method==='Log.entryAdded') {
      if (p.entry.source === 'security') report.csp++
      if (p.entry.level === 'error') {
        if (p.entry.url === url+'/v1/minimize' && p.entry.text.includes('402')) report.console402++
        else { report.errors++; console.error(p.entry.text) }
      }
    }
    if (method==='Network.requestWillBeSent' && !p.request.url.startsWith(url+'/')) report.external++
    if (method==='Network.responseReceived' && p.response.status===402) report.http402++
  }
  await send('Browser.getVersion')
  for (const name of ['Page','Log','Network','Runtime']) await send(name+'.enable')
  await send('Page.addScriptToEvaluateOnNewDocument',{source:
    "window.violations=0;document.addEventListener('securitypolicyviolation',()=>window.violations++)"})
  async function js(expression) {
    const response = await send('Runtime.evaluate',{expression,returnByValue:true})
    if (response.exceptionDetails) throw Error(response.exceptionDetails.exception?.description)
    return response.result.value
  }
  async function wait(expression) {
    for (let i=0;i<150;i++) {
      if (await js(expression)) return
      await delay(40)
    }
    throw Error('Timed out at '+expression+' '+await js('document.body.innerText.slice(-250)'))
  }
  for (const [width,height] of [[1440,900],[390,844]]) {
    report = {width,height,errors:0,exceptions:0,csp:0,external:0,overflow:0,inline:0,http402:0,console402:0}
    await send('Emulation.setDeviceMetricsOverride',{width,height,deviceScaleFactor:1,mobile:width<500})
    await send('Page.navigate',{url:url+'/?size='+width})
    await wait("location.search==='?size="+width+"' && document.querySelector('#pct')?.textContent==='95.3%'")
    const check = async () => {
      const [w,h,overflow,inline,csp] = await js('[innerWidth,innerHeight,document.documentElement.scrollWidth-innerWidth,document.querySelectorAll("[style]").length,violations]')
      assert.deepEqual([w,h],[width,height])
      report.overflow = Math.max(report.overflow,overflow)
      report.inline = Math.max(report.inline,inline)
      report.csp = Math.max(report.csp,csp)
    }
    async function click(selector) {
      const locked = await js('document.querySelector('+JSON.stringify(selector)+').click();document.querySelector("#raw").disabled')
      if (selector !== '#locale') assert.equal(locked,true)
      await wait('!document.querySelector("#raw").disabled')
      await check()
    }
    await check()
    await click('#minimize')
    await wait('!document.querySelector("#gate").hidden')
    await click('#work')
    await wait('document.querySelector("#roots").textContent.includes("priceOrder")')
    await click('#minimize')
    await click('#minimize')
    await click('#minimize')
    await wait('!document.querySelector("#gate").hidden && !document.querySelector("#output").textContent')
    await click('#minimize')
    await click('#sandbox')
    await wait('document.querySelector("#output").textContent.includes("×6")')
    await click('[data-file^=python]')
    assert.equal(await js('document.querySelector("#output").textContent'),'')
    await click('#locale')
    assert.equal(await js('document.querySelector("#pct").textContent'),'')
    await click('[data-file^=java]')
    await click('#minimize')
    await click('#sandbox')
    assert.match(await js('document.querySelector("#output").textContent'),/REDACTED:BEARER/)
    await js('document.querySelector("#lang").value="go";document.querySelector("#lang").dispatchEvent(new Event("change"))')
    assert.equal(await js('document.querySelector("#roots").textContent'),'')
    await js('document.querySelector("#raw").value="panic: <img src=x onerror=alert(1)>";document.querySelector("#raw").dispatchEvent(new Event("input"))')
    await click('#minimize')
    await click('#sandbox')
    assert.equal(await js('document.querySelectorAll("img").length'),0)
    await check()
    console.log(report)
    assert.equal(report.http402,5)
    assert.equal(report.errors+report.exceptions+report.external+report.overflow+report.inline+report.csp,0)
    report = null
  }
} finally {
  if (send) await send('Browser.close').catch(()=>{})
  socket?.close()
  if (child.pid) {
    if (!send || socket.readyState === WebSocket.CLOSED) child.kill()
    setTimeout(()=>child.kill(),3000).unref()
    await exited
  }
  server.close()
  await rm(dir,{recursive:true,force:true,maxRetries:10,retryDelay:200})
}
