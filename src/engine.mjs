import { createHash } from 'node:crypto'
import { input } from './input.mjs'
import { shield } from './shield.mjs'

function detect(lines) {
  if (lines.some(s => /^(?:panic:|fatal error:|goroutine \d+ )/.test(s))) return 'go'
  if (lines.some(s => /^\s*(?:Traceback \(|File "[^"]+", line \d+)/.test(s))) return 'python'
  if (lines.some(s => /^(?:Caused by:|Exception in thread |[a-z][\w.$]*(?:Exception|Error):|\s+at .*?\((?:[^()]*\.java:\d+|Native Method|Unknown Source)\))/.test(s))) return 'java'
  return 'node'
}
const noise = {
  node: /(?:^|[\\/])node_modules[\\/]|node:(?:internal[\\/]|events|async_hooks|net|stream)|\binternal[\\/]/,
  python: /[\\/](?:site-packages|dist-packages|\.?venv|usr[\\/]lib[\\/]python[^/\\]*)[\\/]|<frozen /,
  java: /(?:org\.springframework\.|org\.apache\.|java\.|javax\.|jdk\.|sun\.reflect\.|CGLIB|ByteBuddy|\$Proxy)/,
  go: /^(?:runtime[./]|reflect\.|net\/http\.|internal\/)|\/(?:runtime|vendor|pkg\/mod)\//
}
function exception(text, lang, traceback) {
  if (lang === 'go') return /^(panic|fatal error):\s*(.*)$/.exec(text)
  const value = text.replace(/^(?:Caused by: |Suppressed: |Exception in thread "[^"]+" )/, '')
  if (lang === 'python' && traceback && !/^\s/.test(text))
    return /^([\w.]+)(?::\s*(.*))?$/.exec(value)
  return /^([\w.$]*(?:Error|Exception|Warning|Interrupt|Exit|Fault|Panic|Throwable))\b(?::\s*(.*))?$/.exec(value)
}

// Greedy, bounded lookahead for adjacent repeated sequences of up to 32 frames.
function fold(group, out) {
  for (let i = 0; i < group.length;) {
    let size = 1, count = 1
    for (; size <= 32 && i + 2 * size <= group.length; size++) {
      while (i + (count + 1) * size <= group.length) {
        let j = 0
        while (j < size && group[i+j] === group[i+count*size+j]) j++
        if (j < size) break
        count++
      }
      if (count > 1) break
    }
    if (count === 1) { out.push(group[i++]); continue }
    out.push(...group.slice(i, i+size), '    … ×' + count + ' (' + size + '-frame block)')
    i += size * count
  }
}
export function analyze(args, full = true) {
  const { stacktrace, language } = input(args)
  const { lines, ...alerts } = shield(stacktrace)
  const lang = language === 'auto' ? detect(lines) : language
  const out = [], exceptions = [], roots = new Map()
  let level = 0, traceback = false, frames = 0, framework = 0
  let group = [], noisy = false
  function flush() {
    if (noisy && group.length > 2) {
      out.push(group[0], '    … ' + (group.length-2) + ' framework frames folded', group.at(-1))
    } else fold(group, out)
    group = []
  }
  for (let i = 0; i < lines.length; i++) {
    let text = lines[i]
    if (!text.trim()) continue
    const line = i + 1
    let frame = false
    if (lang === 'python') {
      frame = /^\s*File "[^"]+", line \d+/.test(text)
      if (frame && /^    \S/.test(lines[i+1])) text += '\n' + lines[++i]
    } else if (lang === 'go') {
      frame = /^\s+\S.*\.go:\d+/.test(lines[i+1]) && !/^(?:panic:|goroutine )/.test(text)
      if (frame) text += '\n' + lines[++i]
    } else frame = /^\s*at\s+\S/.test(text)
    if (frame) {
      frames++
      const isNoise = noise[lang].test(text)
      if (isNoise) framework++
      else if (lang === 'python' || !roots.has(level))
        roots.set(level, { level, line, frame: text.trim() })
      if (noisy !== isNoise) flush()
      noisy = isNoise
      group.push(text)
      continue
    }
    flush()
    if (/^(?:During handling of the above exception|The above exception was the direct cause|Caused by:)/.test(text)) level++
    if (text.startsWith('Traceback (')) traceback = true
    const match = exception(text, lang, traceback)
    if (match) {
      exceptions.push({ level, type: match[1], message: match[2] ?? '', line })
      traceback = false
    }
    out.push(text)
  }
  flush()
  const minimized = out.join('\n')
  const original_bytes = Buffer.byteLength(stacktrace), minimized_bytes = Buffer.byteLength(minimized)
  const saved = original_bytes - minimized_bytes
  const result = {
    data_only: true, language: lang, exception_types: [...new Set(exceptions.map(e => e.type))],
    chain_depth: level + 1, total_frames: frames, framework_frames: framework,
    business_frames: frames - framework, ...alerts, original_bytes, minimized_bytes,
    reduction_pct: Math.round(10000 * saved / original_bytes) / 100,
    estimated_tokens_saved: Math.max(0, Math.floor(saved / 4)),
    evidence_sha256: createHash('sha256').update(stacktrace).digest('hex')
  }
  if (full) {
    const root_cause_frames = [...roots.values()]
    if (lang === 'java') root_cause_frames.reverse()
    Object.assign(result, { exceptions, root_cause_frames, minimized })
  }
  return result
}
