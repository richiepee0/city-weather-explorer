import { describe, expect, it } from 'vitest'
import { LocationReferences } from '../../worker/security/location-references'
import { testOrigin, testSecret } from './location-fixtures'

describe('signed location reference lifecycle', () => {
  it('verifies an issued origin and keeps option and origin purposes separate', async () => {
    const references = new LocationReferences(testSecret)
    const signed = await references.issue(testOrigin, 'origin')
    expect(await references.verify(signed.reference, 'origin')).toEqual(testOrigin)
    await expect(references.verify(signed.reference, 'option')).rejects.toMatchObject({ code: 'INVALID_LOCATION_REFERENCE' })
    const option = await references.issue(testOrigin, 'option')
    await expect(references.verify(option.reference, 'origin')).rejects.toMatchObject({ code: 'INVALID_LOCATION_REFERENCE' })
  })
  it('rejects modified, malformed, and differently signed references', async () => {
    const references = new LocationReferences(testSecret)
    const signed = await references.issue(testOrigin, 'option')
    const parts = signed.reference.split('.')
    await expect(references.verify(`x${parts[0].slice(1)}.${parts[1]}`, 'option')).rejects.toMatchObject({ code: 'INVALID_LOCATION_REFERENCE' })
    await expect(references.verify('malformed', 'option')).rejects.toMatchObject({ code: 'INVALID_LOCATION_REFERENCE' })
    await expect(new LocationReferences(`${testSecret}_other`).verify(signed.reference, 'option')).rejects.toMatchObject({ code: 'INVALID_LOCATION_REFERENCE' })
  })
  it('expires origins at two hours, permits bounded re-resolution, and rejects references older than a day', async () => {
    let now = Date.UTC(2026, 11, 18, 12)
    const references = new LocationReferences(testSecret, () => now)
    const signed = await references.issue(testOrigin, 'origin')
    now += 7200_000
    await expect(references.verify(signed.reference, 'origin')).rejects.toMatchObject({ code: 'LOCATION_EXPIRED' })
    expect(await references.verify(signed.reference, 'origin', true)).toEqual(testOrigin)
    now += 22 * 3600_000
    await expect(references.verify(signed.reference, 'origin', true)).rejects.toMatchObject({ code: 'LOCATION_EXPIRED' })
  })
  it('refuses placeholder signing configuration', () => {
    expect(() => new LocationReferences('replace-with-a-random-secret-of-at-least-32-bytes')).toThrow()
    expect(() => new LocationReferences('short')).toThrow()
  })
})
