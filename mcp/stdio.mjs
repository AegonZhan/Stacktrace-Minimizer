import { once } from 'node:events'

const versions = ['2025-11-25','2025-06-18','2025-03-26','2024-11-05']
const error = (code,message) => ({error:{code,message}})
async function dispatch(r,tools,call) {
  switch (r.method) {
    case 'initialize': return {result:{
      protocolVersion: versions.includes(r.params?.protocolVersion) ? r.params.protocolVersion : versions[0],
      capabilities: {tools:{listChanged:false}},
      serverInfo:{name:'stacktrace-minimizer',version:'1.0.0'}
    }}
    case 'ping': return {result:{}}
    case 'tools/list': return {result:{tools}}
    case 'tools/call':
      if (!tools.some(t => t.name === r.params?.name)) return error(-32602,'Unknown tool')
      return {result:await call(r.params.name,r.params.arguments)}
    default: return error(-32601,'Method not found')
  }
}
export async function serve(tools,call) {
  // JSON escaping a single input byte can use six bytes on the wire.
  const max = 2*1024*1024
  let parts = [], size = 0
  async function write(id,body) {
    const line = JSON.stringify({jsonrpc:'2.0',id,...body}) + '\n'
    if (!process.stdout.write(line)) await once(process.stdout,'drain')
  }
  for await (const chunk of process.stdin) {
    let start = 0
    while (start < chunk.length) {
      const end = chunk.indexOf(10,start)
      const part = chunk.subarray(start,end < 0 ? undefined : end)
      size += part.length
      if (size <= max) parts.push(part)
      if (end < 0) break
      start = end + 1
      const bytes = size <= max ? Buffer.concat(parts) : null
      parts = []
      size = 0
      let r
      try { r = JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes)) }
      catch { await write(null,error(-32700,'Parse error')); continue }
      if (r?.jsonrpc !== '2.0' || typeof r.method !== 'string' ||
          ('id' in r && !['number','string'].includes(typeof r.id))) {
        await write(null,error(-32600,'Invalid request'))
      } else if ('id' in r) await write(r.id,await dispatch(r,tools,call))
    }
  }
}
