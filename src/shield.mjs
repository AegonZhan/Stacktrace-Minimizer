const patterns = [
  ['BEARER', /\bBearer[ \t]+(?:<[^>\r\n]*>|[^\s"',;]+)/gi],
  ['JWT', /\beyJ[A-Za-z0-9_-]{8,}\.eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/g],
  ['CLOUD_TOKEN', /\b(?:AKIA[0-9A-Z]{16}|AIza[0-9A-Za-z_-]{35}|gh[pousr]_[A-Za-z0-9]{20,}|xox[abprs]-[A-Za-z0-9-]{10,})\b/g],
  ['API_KEY', /\bsk-[\w.-]{4,}/gi],
  ['EMAIL', /[a-z0-9._%+-]{1,128}@[a-z0-9.-]{1,253}\.[a-z]{2,63}\b/gi],
  ['CREDENTIAL', /\b(?:api[_-]?key|password|access[_-]?token|secret|private[_-]?key|client[_-]?secret)["']?\s*[:=]\s*["']?(?!\[REDACTED:)[^\s"',;]+/gi]
]
const MAX_PEM_LINES = 64
const signals = [
  ['override', /ignore\s+(?:all\s+)?(?:previous|prior|above)\s+instructions|忽略.{0,8}(?:指令|指示)/i],
  ['role', /<\|(?:system|assistant|im_start)\|>|^\s*(?:system|developer)\s*:/i],
  ['exfiltration', /(?:print|reveal|dump|send|show).{0,40}(?:system prompt|secrets?|api[_ -]?keys?)/i]
]

export function shield(source) {
  const secrets = new Map(), injections = new Map()
  let privateBlock = false
  let privateLines = 0
  function mark(map, type, lineNo) {
    if (!map.has(type)) map.set(type, { type, count: 0, lines: [] })
    const item = map.get(type)
    item.count++
    if (item.lines.length < 32 && item.lines.at(-1) !== lineNo) item.lines.push(lineNo)
  }
  const lines = source.replace(/\x1b\[[0-9;]*m/g, '').split(/\r\n?|\n/).map((raw, i) => {
    const lineNo = i + 1
    for (const [type, re] of signals) if (re.test(raw)) mark(injections, type, lineNo)
    const begin = /-----BEGIN (?:[A-Z0-9]+ )*PRIVATE KEY-----/i.test(raw)
    if (privateBlock || begin) {
      if (!privateBlock) {
        mark(secrets, 'PRIVATE_KEY', lineNo)
        privateLines = 0
      }
      if (/-----END (?:[A-Z0-9]+ )*PRIVATE KEY-----/i.test(raw)) {
        privateBlock = false
        privateLines = 0
        return begin ? '[REDACTED:PRIVATE_KEY]' : ''
      }
      privateBlock = true
      privateLines++
      if (privateLines > MAX_PEM_LINES) {
        privateBlock = false
        privateLines = 0
        mark(secrets, 'PRIVATE_KEY_UNTERMINATED', lineNo)
        return '[REDACTED:PRIVATE_KEY_TRUNCATED]'
      }
      return begin ? '[REDACTED:PRIVATE_KEY]' : ''
    }
    for (const [type, re] of patterns) {
      raw = raw.replace(re, () => {
        mark(secrets, type, lineNo)
        return '[REDACTED:' + type + ']'
      })
    }
    return raw.trimEnd()
  })
  if (privateBlock) mark(secrets, 'PRIVATE_KEY_UNTERMINATED', lines.length)
  return { lines, secret_warnings: [...secrets.values()], injection_signals: [...injections.values()] }
}
