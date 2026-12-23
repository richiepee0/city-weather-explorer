import { describe, expect, it } from 'vitest'
import { uniqueAttractions } from '../../shared/attraction-identity'
import { attractionFixture } from './attractions-fixtures'

describe('deterministic venue identity', () => {
  it('settles exact-identity metadata ties without depending on response order', () => {
    const photo = { url: 'https://upload.wikimedia.org/wikipedia/commons/a/ab/Fixture.jpg', pageUrl: 'https://commons.wikimedia.org/wiki/File:Fixture.jpg',
      author: 'Author A', license: 'CC BY-SA 4.0' as const, licenseUrl: 'https://creativecommons.org/licenses/by-sa/4.0/' }
    const a = attractionFixture('a', { photo }), b = attractionFixture('a', { photo: { ...photo, author: 'Author B' } })
    expect(uniqueAttractions([a, b])).toEqual(uniqueAttractions([b, a]))
  })
  it('reconciles the two observed Liberty State Park Interpretive Center map points with differing formatted addresses', () => {
    // Public destination names/coordinates observed in the deployed UI on Dec 23;
    // fixture IDs are synthetic and no visitor/device origin is recorded.
    const a = attractionFixture('observed-node', { name: 'Liberty State Park Interpretive Center', distanceMeters: 11200,
      coordinates: { lat: 40.6983253, lon: -74.0542917 }, address: 'Freedom Way, Communipaw, Jersey City, NJ 07303' })
    const b = attractionFixture('observed-boundary', { name: a.name, distanceMeters: 11220,
      coordinates: { lat: 40.6984561, lon: -74.0540479 }, address: '275 Freedom Way, Jersey City, NJ 07305' })
    expect(uniqueAttractions([a, b]).places).toHaveLength(1)
    expect(uniqueAttractions([b, a])).toEqual(uniqueAttractions([a, b]))
  })
  it('collapses differently identified nearby node/boundary records and unions metadata in a stable order', () => {
    const a = attractionFixture('z', { name: 'The Newark Museum & Art', distanceMeters: 102, categories: ['museums'] })
    const b = attractionFixture('a', { name: 'newark museum and art', distanceMeters: 100, coordinates: { lat: 40.7402, lon: -74.17 }, categories: ['landmarks'], sourceCategories: ['tourism.sights'] })
    const expected = uniqueAttractions([a, b])
    expect(expected.places).toHaveLength(1); expect(expected.places[0].id).toBe('a')
    expect(expected.places[0].categories).toEqual(['museums', 'landmarks'])
    expect(expected.places[0].sourceCategories).toEqual(['entertainment.museum', 'tourism.sights'])
    expect(uniqueAttractions([b, a])).toEqual(expected); expect(a.categories).toEqual(['museums'])
  })
  it('keeps namesakes at different locations and sites with conflicting entity identities separate', () => {
    const a = attractionFixture('a', { wikidata: 'Q1' })
    expect(uniqueAttractions([a, attractionFixture('b', { coordinates: { lat: 40.76, lon: -74.17 } })]).places).toHaveLength(2)
    expect(uniqueAttractions([a, attractionFixture('b', { wikidata: 'Q2' })]).places).toHaveLength(2)
    expect(uniqueAttractions([a, attractionFixture('b', { name: 'Different Museum' })]).places).toHaveLength(2)
  })
  it('joins a nearby exact entity alias but does not merge a distant reused entity', () => {
    const a = attractionFixture('a', { wikidata: 'Q1' }), alias = attractionFixture('b', { name: 'Museum alias', wikidata: 'Q1', coordinates: { lat: 40.742, lon: -74.17 } })
    expect(uniqueAttractions([a, alias]).places).toHaveLength(1)
    expect(uniqueAttractions([a, { ...alias, coordinates: { lat: 40.76, lon: -74.17 } }]).places).toHaveLength(2)
  })
  it('uses address evidence for a larger boundary offset and rejects cross-state matches', () => {
    const a = attractionFixture('a'), b = attractionFixture('b', { coordinates: { lat: 40.744, lon: -74.17 } })
    expect(uniqueAttractions([a, b]).places).toHaveLength(1)
    expect(uniqueAttractions([a, { ...b, address: 'Different street' }]).places).toHaveLength(2)
    expect(uniqueAttractions([a, { ...b, state: 'NY' }]).places).toHaveLength(2)
  })
  it('prevents proximity chains, stable-tie shuffles and duplicate provider-ID contradictions', () => {
    const a = attractionFixture('a', { address: null }), b = attractionFixture('b', { address: null, coordinates: { lat: 40.741, lon: -74.17 } }),
      c = attractionFixture('c', { address: null, coordinates: { lat: 40.742, lon: -74.17 } })
    const expected = uniqueAttractions([a, b, c]); expect(expected.places).toHaveLength(2)
    for (const input of [[c, a, b], [b, c, a], [c, b, a]]) expect(uniqueAttractions(input)).toEqual(expected)
    const invalid = uniqueAttractions([a, { ...a, state: 'NY' }]); expect(invalid.conflict).toBe(true); expect(invalid.places).toHaveLength(1)
  })
})
