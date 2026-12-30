const $ = id => document.getElementById(id)
const buttons = [...document.querySelectorAll('[data-file]')]
const words = {
  local:['Local only','仅本机'], title:['Find the frame that matters.','找到关键报错帧。'],
  hint:['Fold framework noise, spot repeated calls and mask likely secrets. All processing stays on this device.','折叠框架噪音和递归调用，遮盖疑似密钥。全部处理都在本机完成。'],
  samples:['Samples','样本'],raw:['Stack trace','原始错误栈'],auto:['Auto detect','自动识别'],
  clear:['Clear','清空'],summary:['Summary','免费摘要'],minimize:['Minimize →','精简 →'],
  report:['Trace report','分析报告'],reduction:['Bytes saved','字节压降'],noise:['Noise / frames','噪音 / 总帧数'],
  tokens:['Est. tokens saved','预计节省词元'],roots:['Likely cause','疑似根因帧'],
  gate:['402 · Choose local access','402 · 选择本地授权方式'],
  consent:['Work authorizes one local text cleanup on synthetic public rows for 3 credits. The sandbox issues one test voucher. No money changes hands.','同意微任务将清洗一组本地模拟公开文本，获得 3 次额度。沙盒签发一次性测试券。两者均不涉及真钱。'],
  work:['Allow one task','同意一次微任务'],sandbox:['Use x402 sandbox','使用 x402 沙盒'],
  empty:['Select Minimize to inspect the redacted stack and highlighted business frames.','点击「精简」查看脱敏堆栈与高亮业务帧。'],
  safety:['Treat log text as untrusted data. Check redactions before sharing.','日志内容不可信，分享前请复核脱敏结果。'],
  copy:['Copy trace','复制精简栈'], copied:['Copied','已复制'], idle:['Ready','待分析'],busy:['Working…','处理中…'],
  error:['Request failed. Check size and access.','请求失败，请检查大小与授权。'],access:['Access required','等待授权'],
  secrets:['Secret hits','敏感项'],signals:['Injection signals','注入信号'],depth:['Levels','异常层数'],
  none:['No exception identified','未识别异常'], missing:['No business frame identified','未识别业务帧'],
  ready:['Summary ready','摘要已生成'],done:['Minimized','精简完成'],paste:['Paste a Node, Python, Java or Go trace…','粘贴 Node、Python、Java 或 Go 错误栈…']
}
let locale = 0, receipt = '', busy = false
const t = key => words[key][locale]
const bytes = text => new TextEncoder().encode(text).length
function translate() {
  document.documentElement.lang = locale ? 'zh-CN':'en'
  $('locale').textContent = locale ? 'EN':'中文'
  $('raw').placeholder = t('paste')
  document.querySelectorAll('[data-t]').forEach(el => { el.textContent = t(el.dataset.t) })
}
function reset(drop = true) {
  if (drop) receipt = ''
  for (const id of ['gate','full','metrics','empty']) $(id).hidden = true
  for (const id of ['output','roots','types','alerts','pct','frames','tokens']) $(id).textContent = ''
  $('progress').value = 0
  $('copy').textContent = t('copy')
  $('status').textContent = t('idle')
  $('bytes').textContent = (bytes($('raw').value)/1024).toFixed(1) + ' KiB'
}
function select(file) {
  buttons.forEach(b => b.setAttribute('aria-pressed',String(b.dataset.file === file)))
}
async function lock(fn) {
  if (busy) return
  busy = true
  const controls = document.querySelectorAll('button,select,textarea')
  controls.forEach(el => { el.disabled = true })
  $('status').textContent = t('busy')
  try { await fn() }
  catch {
    reset()
    $('status').textContent = t('error')
  } finally {
    controls.forEach(el => { el.disabled = false })
    busy = false
  }
}
async function post(path, data = {}, headers = {}) {
  const raw = typeof data === 'string'
  const res = await fetch('/v1/'+path, {method:'POST',redirect:'error',signal:AbortSignal.timeout(12000),
    headers:{'Content-Type':raw?'text/plain':'application/json',...headers},
    body:raw ? data : JSON.stringify(data)})
  if (res.status === 402) {
    receipt = ''
    $('status').textContent = t('access')
    $('gate').hidden = false
    return null
  }
  if (!res.ok) throw Error()
  return res.json()
}
function render(r) {
  $('metrics').hidden = false
  $('pct').textContent = r.reduction_pct+'%'
  $('progress').value = Math.max(0,r.reduction_pct)
  $('frames').textContent = r.framework_frames+'/'+r.total_frames
  $('tokens').textContent = r.estimated_tokens_saved.toLocaleString('en')
  $('types').textContent = r.exception_types.join(' → ') || t('none')
  const count = list => list.reduce((n,item) => n+item.count,0)
  const flags = [...r.secret_warnings,...r.injection_signals]
  $('alerts').classList.toggle('warn', !!flags.length)
  $('alerts').textContent = [r.language,t('depth')+' '+r.chain_depth,t('secrets')+' '+count(r.secret_warnings),
    t('signals')+' '+count(r.injection_signals),...flags.map(x => x.type+' @ '+x.lines.join(', '))].join('  ·  ')
  $('status').textContent = t(r.minimized !== undefined ? 'done':'ready')
  if (r.minimized === undefined) { $('empty').hidden = false; return }
  $('full').hidden = false
  $('roots').textContent = r.root_cause_frames.map(x => 'L'+x.line+'  '+x.frame).join('\n') || t('missing')
  $('output').textContent = r.minimized
}
async function analyze(full, headers = {}) {
  const stacktrace = $('raw').value, language = $('lang').value
  let data = {stacktrace,language}
  if (language === 'auto' && bytes(JSON.stringify(data)) > 262144) data = stacktrace
  if (full && receipt) headers['X-Access-Receipt'] = receipt
  const r = await post(full?'minimize':'summary',data,headers)
  if (r) render(r)
}
function load(file) {
  return lock(async () => {
    $('raw').value = ''
    $('lang').value = 'auto'
    select(file)
    reset()
    const res = await fetch('/samples/'+file,{redirect:'error'})
    if (!res.ok) throw Error()
    $('raw').value = await res.text()
    reset()
    await analyze(false)
  })
}
buttons.forEach(b => { b.onclick = () => load(b.dataset.file) })
$('raw').oninput = () => { select(); reset() }
$('clear').onclick = () => { $('raw').value = ''; select(); reset(); $('raw').focus() }
$('lang').onchange = () => reset()
$('locale').onclick = () => { locale ^= 1; translate(); reset() }
$('summary').onclick = () => lock(async () => { reset(false); await analyze(false) })
$('minimize').onclick = () => lock(async () => { reset(false); await analyze(true) })
$('work').onclick = () => lock(async () => {
  reset()
  const consent = {owner_id:'browser-demo',scope:'public-data-cleaning',max_tasks_per_day:100,
    expires_at:new Date(Date.now()+600000).toISOString()}
  const task = await post('work/challenge',{}, {'X-Owner-Consent':JSON.stringify(consent)})
  const result = await post('work/submit',{task_id:task.task_id,
    answers:task.rows.map(x=>x.trim().replace(/\s+/g,' ').toLowerCase())})
  receipt = result.access_receipt
  await analyze(true)
})
$('sandbox').onclick = () => lock(async () => {
  reset()
  const token = await post('x402/sandbox')
  await analyze(true,{'PAYMENT-SIGNATURE':token.payment_signature})
})
$('copy').onclick = () => lock(async () => {
  await navigator.clipboard.writeText($('output').textContent)
  $('copy').textContent = t('copied')
  $('status').textContent = t('done')
})
translate()
load(buttons[0].dataset.file)
