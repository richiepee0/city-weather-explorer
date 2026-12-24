import { describe, expect, it, vi } from 'vitest'
import { loadAttractionCategory } from '../../worker/providers/attraction-places'
import { attractionExplanation, attractionSetting } from '../../shared/recommendations'
import { attractionFeature, attractionFixture } from './attractions-fixtures'
import { testApiKey, testOrigin } from './location-fixtures'

const origin = testOrigin.place.coordinates
describe('dining and self-care categories', () => {
  it.each([['restaurants', 'catering.restaurant', 'Fixture Bistro'], ['spas', 'service.beauty.spa', 'Fixture Spa'], ['nails', 'service.beauty', 'Fixture Nails']] as const)('loads %s with fixed categories and explains its potential indoor role', async (category, code, name) => {
    const fetcher = vi.fn().mockResolvedValue(Response.json({ type: 'FeatureCollection', features: [attractionFeature({ categories: [code], name })] }))
    const result = await loadAttractionCategory(testApiKey, origin, category, 5000, fetcher)
    expect(result.places[0].categories).toContain(category); expect(attractionSetting(result.places[0])).toBe('indoor')
    const url = new URL(fetcher.mock.calls[0][0]); expect(url.searchParams.get('categories')).toContain(code)
    expect(url.searchParams.get('name')).toBe(category === 'nails' ? 'nail' : null)
    expect(attractionExplanation(result.places[0], { status: 'unavailable', reason: 'missing' }, 'imperial')).toContain('unavailable')
  })
  it('does not treat a general hair salon as a manicure/pedicure venue or an outdoor bath as confirmed indoors', async () => {
    const fetcher = vi.fn().mockResolvedValue(Response.json({ type: 'FeatureCollection', features: [attractionFeature({ name: 'Fixture Hairdresser', categories: ['service.beauty.hairdresser'] })] }))
    expect((await loadAttractionCategory(testApiKey, origin, 'nails', 5000, fetcher)).places).toEqual([])
    expect(attractionSetting(attractionFixture('bath', { name: 'Fixture Bath', categories: ['spas'], sourceCategories: ['leisure.spa.public_bath'] }))).toBe('unknown')
  })
})
