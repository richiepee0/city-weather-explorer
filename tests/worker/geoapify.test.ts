import { describe, expect, it, vi } from 'vitest'
import { Geoapify } from '../../worker/providers/geoapify'
import { providerPlace, testApiKey } from './location-fixtures'

describe('bounded Geoapify adapter', () => {
  it('uses a fixed HTTPS host, country/type/result bounds, and rejects redirects', async () => {
    const upstream = vi.fn().mockResolvedValue(Response.json({ results: [providerPlace()] }))
    await new Geoapify(testApiKey, upstream).search({ type: 'city', query: 'Newark, NJ' })
    const [url, init] = upstream.mock.calls[0]
    expect(url.origin).toBe('https://api.geoapify.com')
    expect(url.pathname).toBe('/v1/geocode/search')
    expect(Object.fromEntries(url.searchParams)).toMatchObject({ type: 'city', limit: '5', filter: 'countrycode:us' })
    expect(init.redirect).toBe('manual')
  })
  it('retains valid records and marks incomplete provider records as partial', async () => {
    const upstream = vi.fn().mockResolvedValue(Response.json({ results: [providerPlace(), providerPlace({ timezone: null })] }))
    const result = await new Geoapify(testApiKey, upstream).search({ type: 'city', query: 'Newark' })
    expect(result.places).toHaveLength(1); expect(result.partial).toBe(true)
  })
  it.each([
    { results: [providerPlace({ lat: null })] }, { features: [] }, { results: [providerPlace({ timezone: { name: 'Invalid/Zone' } })] },
  ])('rejects unusable response data', async body => {
    const upstream = vi.fn().mockResolvedValue(Response.json(body))
    await expect(new Geoapify(testApiKey, upstream).search({ type: 'city', query: 'Newark' })).rejects.toMatchObject({ code: 'PROVIDER_INVALID_RESPONSE' })
  })
  it('propagates bounded Retry-After guidance and makes no automatic retries', async () => {
    const upstream = vi.fn().mockResolvedValue(new Response('provider detail', { status: 429, headers: { 'Retry-After': '120' } }))
    await expect(new Geoapify(testApiKey, upstream).search({ type: 'city', query: 'Newark' })).rejects.toMatchObject({ code: 'RATE_LIMITED', retryAfterSeconds: 120 })
    expect(upstream).toHaveBeenCalledTimes(1)
  })
  it.each([301, 302, 307, 401, 403, 500])('sanitizes provider status %s without following redirects', async status => {
    const upstream = vi.fn().mockResolvedValue(new Response(`sensitive ${testApiKey}`, { status }))
    await expect(new Geoapify(testApiKey, upstream).search({ type: 'city', query: 'Newark' })).rejects.toMatchObject({ code: 'PROVIDER_UNAVAILABLE', message: 'Location lookup is temporarily unavailable.' })
  })
  it('aborts a slow provider request at its deadline', async () => {
    const upstream = vi.fn((_url, init) => new Promise<Response>((_resolve, reject) => {
      init?.signal?.addEventListener('abort', () => reject(new Error('aborted')), { once: true })
    }))
    await expect(new Geoapify(testApiKey, upstream, 20).search({ type: 'city', query: 'Newark' })).rejects.toMatchObject({ code: 'PROVIDER_TIMEOUT' })
  })
  it('caps provider body size even without Content-Length', async () => {
    const upstream = vi.fn().mockResolvedValue(new Response('x'.repeat(512 * 1024 + 1), { headers: { 'Content-Type': 'application/json' } }))
    await expect(new Geoapify(testApiKey, upstream).search({ type: 'city', query: 'Newark' })).rejects.toMatchObject({ code: 'PROVIDER_INVALID_RESPONSE' })
  })
})
