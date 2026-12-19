import { describe, expect, it, vi } from 'vitest'
import { handleRequest } from '../../worker/app'
import { handlePreviewProbe } from '../../worker/preview-probe'

describe('preview-only fixed runtime workloads', () => {
  it.each([
    ['location', 5], ['nearby', 52], ['attractions', 60], ['weather', 240],
  ] as const)('runs the bounded %s fixture without upstream requests', async (scenario, records) => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch')
    try {
      const response = await handlePreviewProbe(new Request(`https://example.test/api/preview-probe/${scenario}`))
      expect(response?.status).toBe(200)
      expect(response?.headers.get('Cache-Control')).toBe('no-store')
      expect(await response?.json()).toMatchObject({ status: 'ok', synthetic: true, upstreamCalls: 0, scenario, parsedRecords: records })
      expect(fetchSpy).not.toHaveBeenCalled()
    } finally { fetchSpy.mockRestore() }
  })
  it('does not add probe routes to the production handler', async () => {
    const response = await handleRequest(new Request('https://example.test/api/preview-probe/location'), { fetch: vi.fn() })
    expect(response.status).toBe(404)
    expect(await response.json()).toMatchObject({ error: { code: 'NOT_FOUND' } })
  })
  it('rejects unrecognized scenarios and non-GET methods', async () => {
    const unknown = await handlePreviewProbe(new Request('https://example.test/api/preview-probe/__proto__'))
    const method = await handlePreviewProbe(new Request('https://example.test/api/preview-probe/location', { method: 'POST' }))
    expect(unknown?.status).toBe(404)
    expect(method?.status).toBe(405)
    expect(method?.headers.get('Allow')).toBe('GET')
    expect(await handlePreviewProbe(new Request('https://example.test/api/health'))).toBeNull()
  })
})
