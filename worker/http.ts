import type { ApiErrorResponse } from '../shared/contracts'

export class ApiFault extends Error {
  readonly status: number
  readonly code: ApiErrorResponse['error']['code']
  readonly retryAfterSeconds?: number
  constructor(status: number, code: ApiErrorResponse['error']['code'], message: string, retryAfterSeconds?: number) {
    super(message); this.status = status; this.code = code; this.retryAfterSeconds = retryAfterSeconds
  }
}
export const privateHeaders = {
  'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
}
export function faultResponse(error: unknown, requestId: string) {
  const fault = error instanceof ApiFault ? error
    : new ApiFault(503, 'SERVICE_UNAVAILABLE', 'Location services are temporarily unavailable.')
  const body: ApiErrorResponse = { error: { code: fault.code, message: fault.message, requestId,
    ...(fault.retryAfterSeconds === undefined ? {} : { retryAfterSeconds: fault.retryAfterSeconds }) } }
  return Response.json(body, { status: fault.status, headers: { ...privateHeaders,
    ...(fault.retryAfterSeconds === undefined ? {} : { 'Retry-After': String(fault.retryAfterSeconds) }) } })
}

// Apply the cap while streaming, including when Content-Length is absent or inaccurate.
export async function readLimitedJson(body: ReadableStream<Uint8Array> | null, limit: number,
  timeoutMs: number, tooLarge: ApiFault, timeout: ApiFault): Promise<unknown> {
  if (!body) throw new SyntaxError('Missing JSON')
  const reader = body.getReader()
  const chunks: Uint8Array[] = []
  let size = 0
  let timer: ReturnType<typeof setTimeout> | undefined
  const deadline = new Promise<never>((_, reject) => {
    timer = setTimeout(() => { reject(timeout); void reader.cancel().catch(() => {}) }, timeoutMs)
  })
  const reading = async () => {
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      size += value.byteLength
      if (size > limit) throw tooLarge
      chunks.push(value)
    }
    const bytes = new Uint8Array(size)
    let offset = 0
    for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength }
    return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)) as unknown
  }
  try { return await Promise.race([reading(), deadline]) }
  finally { if (timer !== undefined) clearTimeout(timer); void reader.cancel().catch(() => {}) }
}
