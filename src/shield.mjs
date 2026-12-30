const patterns = [
  ['BEARER', /\bBearer[ \t]+(?:<[^>\r\n]*>|[^\s"',;]+)/gi],
  ['API_KEY', /\bsk-[\w.-]{4,}/gi],
  ['EMAIL', /[a-z0-9._%+-]{1,128}@[a-z0-9.-]{1,253}\.[a-z]{2,63}\b/gi],
  ['CREDENTIAL', /\b(?:api[_-]?key|password|access[_-]?token)["']?\s*[:=]\s*["']?(?!\[REDACTED:)[^\s"',;]+/gi]
]
const signals = [
  ['override', /ignore\s+(?:all\s+)?(?:previous|prior|above)\s+instructions|忽略.{0,8}(?:指令|指示)/i],
  ['role', /<\|(?:system|assistant|im_start)\|>|^\s*(?:system|developer)\s*:/i],
  ['exfiltration', /(?:print|reveal|dump|send|show).{0,40}(?:system prompt|secrets?|api[_ -]?keys?)/i]
]

export function shield(source) {
  const secrets = new Map(), injections = new Map()
  let privateBlock = false
  const lines = source.replace(/\x1b\[[0-9;]*m/g, '').split(/\r\n?|\n/).map((raw, i) => {
    function mark(map, type) {
      if (!map.has(type)) map.set(type, { type, count: 0, lines: [] })
      const item = map.get(type)
      item.count++
      if (item.lines.length < 32 && item.lines.at(-1) !== i + 1) item.lines.push(i + 1)
    }
    for (const [type, re] of signals) if (re.test(raw)) mark(injections, type)
    const begin = /-----BEGIN (?:[A-Z0-9]+ )*PRIVATE KEY-----/i.test(raw)
    if (privateBlock || begin) {
      if (!privateBlock) mark(secrets, 'PRIVATE_KEY')
      privateBlock = !/-----END (?:[A-Z0-9]+ )*PRIVATE KEY-----/i.test(raw)
      return begin ? '[REDACTED:PRIVATE_KEY]' : ''
    }
    for (const [type, re] of patterns) {
      raw = raw.replace(re, () => {
        mark(secrets, type)
        return '[REDACTED:' + type + ']'
      })
    }
    return raw.trimEnd()
  })
  return { lines, secret_warnings: [...secrets.values()], injection_signals: [...injections.values()] }
}
