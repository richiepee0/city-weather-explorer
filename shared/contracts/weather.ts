import { z } from 'zod'
import { coordinatesSchema, referenceSchema } from './location'

export const weatherRequestSchema = z.object({ descriptor: referenceSchema, scope: z.enum(['current', 'full']).default('full'),
  hourlyFeelsLike: z.literal(true).optional() }).strict().refine(value => !value.hourlyFeelsLike || value.scope === 'full')
export const weatherLookupSchema = z.object({ coordinates: coordinatesSchema,
  timeZone: z.string().min(1).max(80).refine(value => {
    try { new Intl.DateTimeFormat('en', { timeZone: value }); return true } catch { return false }
  }), scope: z.enum(['current', 'full']), hourlyFeelsLike: z.literal(true).optional() }).strict()
const temperature = z.number().min(-120).max(80).nullable()
const wind = z.number().min(0).max(150).nullable()
const percentage = z.number().min(0).max(100).nullable()
const code = z.number().int().min(0).max(999).nullable()
export const weatherHourSchema = z.object({ time: z.number().int().nonnegative(), temperatureC: temperature,
  windMs: wind, precipitationChance: percentage, code, feelsLikeC: temperature.optional() }).strict()
export const weatherDataSchema = z.object({
  scope: z.enum(['current', 'full']), timeZone: weatherLookupSchema.shape.timeZone,
  current: z.object({ time: z.number().int().nonnegative(), temperatureC: temperature, feelsLikeC: temperature,
    humidity: percentage, windMs: wind, code, isDay: z.boolean().nullable() }).strict().nullable(),
  hourly: z.array(weatherHourSchema).max(240),
  units: z.object({ temperature: z.literal('°C'), wind: z.literal('m/s'), time: z.literal('unix-seconds') }).strict(),
  retrievedAt: z.string().datetime(), partial: z.boolean(),
  source: z.object({ name: z.literal('Open-Meteo'), url: z.literal('https://open-meteo.com/'), licence: z.literal('CC BY 4.0') }).strict(),
  unavailable: z.array(z.enum(['current', 'forecast'])).max(2),
}).strict()
export const weatherResponseSchema = weatherDataSchema.extend({ requestId: z.string().uuid() })
export type WeatherLookup = z.infer<typeof weatherLookupSchema>
export type WeatherData = z.infer<typeof weatherDataSchema>
export type WeatherResponse = z.infer<typeof weatherResponseSchema>
export type WeatherHour = z.infer<typeof weatherHourSchema>
