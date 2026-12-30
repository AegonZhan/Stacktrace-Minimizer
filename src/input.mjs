import { readFileSync } from 'node:fs'

export const LIMIT = 256 * 1024
export const languages = ['auto', 'node', 'python', 'java', 'go']
export const samples = ['node_express_noise.log', 'python_chained_trace.log', 'java_spring_oom.log']
export function fail(status, message) {
  throw Object.assign(new Error(message), { status })
}
export function decode(bytes) {
  if (bytes.length > LIMIT) fail(413, 'input_too_large')
  try { return new TextDecoder('utf-8', { fatal: true }).decode(bytes) }
  catch { fail(400, 'invalid_utf8') }
}
export function parseJSON(text) {
  try { return JSON.parse(text) } catch { fail(400, 'invalid_json') }
}
export function fields(value, keys) {
  if (!value || typeof value !== 'object' || Array.isArray(value) ||
      Object.keys(value).some(k => !keys.includes(k))) fail(400, 'invalid_fields')
}
export function input(args, extra = []) {
  fields(args, ['stacktrace', 'sample_name', 'language', ...extra])
  const { stacktrace, sample_name, language = 'auto' } = args
  if (!languages.includes(language)) fail(400, 'invalid_language')
  if ((sample_name === undefined) === (stacktrace === undefined)) fail(400, 'choose_one_input')
  if (sample_name !== undefined) {
    if (!samples.includes(sample_name)) fail(400, 'unknown_sample')
    return { stacktrace: decode(readFileSync(new URL('../samples/' + sample_name, import.meta.url))), language }
  }
  if (typeof stacktrace !== 'string' || !stacktrace.isWellFormed()) fail(400, 'invalid_stacktrace')
  if (Buffer.byteLength(stacktrace) > LIMIT) fail(413, 'input_too_large')
  if (!stacktrace.trim()) fail(400, 'empty_stacktrace')
  return { stacktrace, language }
}
