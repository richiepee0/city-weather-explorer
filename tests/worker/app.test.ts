import { describe, expect, it, vi } from 'vitest'
import { handleRequest } from '../../worker/app'
import { healthResponseSchema } from '../../shared/contracts'

const request = (path: string, method = 'GET') => new Request(`https://example.test${path}`, { method })

describe('API routing boundary', () => {
  it('serves a validated health response without hitting assets', async () => {
    const assets = { fetch: vi.fn() }
    const response = await handleRequest(request('/api/health'), assets)
    expect(response.status).toBe(200)
    expect(healthResponseSchema.parse(await response.json()).status).toBe('ok')
    expect(response.headers.get('cache-control')).toBe('no-store')
    expect(assets.fetch).not.toHaveBeenCalled()
  })

  it.each(['/api', '/api/unknown', '/api/health/'])('returns JSON rather than SPA HTML for %s', async (path) => {
    const assets = { fetch: vi.fn() }
    const response = await handleRequest(request(path), assets)
    expect(response.status).toBe(404)
    expect(response.headers.get('content-type')).toContain('application/json')
    expect(await response.json()).toMatchObject({ error: { code: 'NOT_FOUND' } })
    expect(assets.fetch).not.toHaveBeenCalled()
  })

  it('rejects unsupported health methods and advertises allowed methods', async () => {
    const response = await handleRequest(request('/api/health', 'POST'), { fetch: vi.fn() })
    expect(response.status).toBe(405)
    expect(response.headers.get('allow')).toBe('GET, HEAD')
    expect(await response.json()).toMatchObject({ error: { code: 'METHOD_NOT_ALLOWED' } })
  })

  it('handles HEAD without a body', async () => {
    const response = await handleRequest(request('/api/health', 'HEAD'), { fetch: vi.fn() })
    expect(response.status).toBe(200)
    expect(await response.text()).toBe('')
  })

  it('forwards non-API requests to the asset service unchanged', async () => {
    const original = request('/some-client-route')
    const assets = { fetch: vi.fn().mockResolvedValue(new Response('<html>Application</html>')) }
    const response = await handleRequest(original, assets)
    expect(assets.fetch).toHaveBeenCalledExactlyOnceWith(original)
    expect(await response.text()).toContain('Application')
  })
})
