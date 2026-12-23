import type { LocationSearchRequest } from '../../shared/contracts/location'
import { ApiFault } from '../http'
import { Geoapify, type ProviderResult } from './geoapify'
import type { NearbyReply } from './nearby'
import type { AttractionsReply } from './attractions'
import type { AttractionCategory, attractionPhotoResponseSchema } from '../../shared/contracts/attractions'
import type { z } from 'zod'

// Conservative application limits, not a declaration of the Geoapify account plan.
export const GEOAPIFY_DAILY_REQUEST_LIMIT = 100
export const GEOAPIFY_REQUEST_INTERVAL_MS = 1000
export const GEOAPIFY_BUDGET_NAME = 'geoapify-geocoding-v1'
const dayMs = 86_400_000
const stateKey = 'budget-v1'
type BudgetState = { day: number; count: number; nextAllowedAt: number }
export interface BudgetStorage {
  transaction<T>(callback: (txn: {
    get<V>(key: string): Promise<V | undefined>
    put<V>(key: string, value: V): Promise<void>
  }) => Promise<T>): Promise<T>
}
export type BudgetReply<T = ProviderResult> = { ok: true; result: T } | {
  ok: false; status: number; code: ApiFault['code']; message: string; retryAfterSeconds?: number
}
export interface BudgetService {
  search(input: LocationSearchRequest): Promise<BudgetReply>
  reverse(coordinates: { lat: number; lon: number }): Promise<BudgetReply>
  nearby?(coordinates: { lat: number; lon: number }): Promise<NearbyReply>
  attractions?(coordinates: { lat: number; lon: number }, category?: AttractionCategory): Promise<AttractionsReply>
  attractionPhoto?(coordinates: { lat: number; lon: number }, placeId: string): Promise<BudgetReply<z.infer<typeof attractionPhotoResponseSchema>>>
}
export interface BudgetNamespace { getByName(name: string): BudgetService }

// Only the Durable Object instantiates this in production. All outbound geocoding
// happens here, after a persisted reservation, never after a token returns to a caller.
export class BudgetedGeoapify implements BudgetService {
  private inFlight = false
  private boundedTail: Promise<unknown> = Promise.resolve()
  private queued = 0
  private readonly storage: BudgetStorage
  private readonly provider: Pick<Geoapify, 'search' | 'reverse'>
  private readonly now: () => number
  constructor(storage: BudgetStorage,
    provider: Pick<Geoapify, 'search' | 'reverse'>, now: () => number = Date.now) {
    this.storage = storage; this.provider = provider; this.now = now
  }

  search(input: LocationSearchRequest) { return this.lookup(() => this.provider.search(input)) }
  reverse(coordinates: { lat: number; lon: number }) { return this.lookup(() => this.provider.reverse(coordinates)) }

  // Nearby and attractions share a bounded FIFO so concurrent section loads do
  // not race for the single outbound slot. Expired work never dispatches later.
  async bounded<T>(call: (timeoutMs: number) => Promise<T>, deadline: number): Promise<T> {
    const timeout = () => new ApiFault(504, 'PROVIDER_TIMEOUT', 'Place discovery reached its time limit.')
    if (deadline <= this.now()) throw timeout()
    if (this.queued >= 8) throw new ApiFault(429, 'RATE_LIMITED', 'Place discovery is busy. Please wait before retrying.', 1)
    this.queued++
    const task = this.boundedTail.then(() => this.runBounded(call, deadline)).finally(() => { this.queued-- })
    this.boundedTail = task.then(() => {}, () => {})
    let timer: ReturnType<typeof setTimeout> | undefined
    try {
      return await Promise.race([task, new Promise<never>((_resolve, reject) => { timer = setTimeout(() => reject(timeout()), Math.max(1, deadline - this.now())) })])
    } finally { if (timer !== undefined) clearTimeout(timer) }
  }
  private async runBounded<T>(call: (timeoutMs: number) => Promise<T>, deadline: number): Promise<T> {
    if (this.now() >= deadline) throw new ApiFault(504, 'PROVIDER_TIMEOUT', 'Place discovery reached its time limit.')
    const next = await this.storage.transaction(txn => txn.get<BudgetState>(stateKey))
    const wait = Math.max(0, (next?.nextAllowedAt ?? 0) - this.now())
    if (wait > GEOAPIFY_REQUEST_INTERVAL_MS) throw new ApiFault(429, 'RATE_LIMITED', 'Place discovery is temporarily limited. Please wait.', Math.ceil(wait / 1000))
    if (this.now() + wait >= deadline) throw new ApiFault(504, 'PROVIDER_TIMEOUT', 'Place discovery reached its time limit.')
    if (wait) await new Promise(resolve => setTimeout(resolve, wait))
    if (this.now() >= deadline) throw new ApiFault(504, 'PROVIDER_TIMEOUT', 'Place discovery reached its time limit.')
    const reply = await this.lookup(() => {
      if (this.now() >= deadline) throw new ApiFault(504, 'PROVIDER_TIMEOUT', 'Place discovery reached its time limit.')
      return call(Math.min(5000, deadline - this.now()))
    })
    if (!reply.ok) throw new ApiFault(reply.status, reply.code, reply.message, reply.retryAfterSeconds)
    return reply.result
  }

  private async reserve() {
    await this.storage.transaction(async txn => {
      const now = this.now()
      const day = Math.floor(now / dayMs)
      const previous = await txn.get<BudgetState>(stateKey)
      // A backwards clock must not reopen an older day's allowance.
      const state = previous && previous.day >= day ? previous : { day, count: 0, nextAllowedAt: previous?.nextAllowedAt ?? 0 }
      if (state.count >= GEOAPIFY_DAILY_REQUEST_LIMIT) {
        throw new ApiFault(429, 'RATE_LIMITED', 'The shared daily location allowance has been reached. Please retry tomorrow.',
          Math.max(1, Math.ceil(((state.day + 1) * dayMs - now) / 1000)))
      }
      if (state.nextAllowedAt > now) {
        throw new ApiFault(429, 'RATE_LIMITED', 'Location lookup is temporarily limited. Please wait before retrying.',
          Math.max(1, Math.ceil((state.nextAllowedAt - now) / 1000)))
      }
      await txn.put(stateKey, { day: state.day, count: state.count + 1, nextAllowedAt: now + GEOAPIFY_REQUEST_INTERVAL_MS })
    })
  }

  private async lookup<T>(call: () => Promise<T>): Promise<BudgetReply<T>> {
    if (this.inFlight) return { ok: false, status: 429, code: 'RATE_LIMITED',
      message: 'Another location lookup is running. Please wait before retrying.', retryAfterSeconds: 1 }
    this.inFlight = true
    let reserved = false
    try {
      let reply: BudgetReply<T>
      try {
        await this.reserve()
        reserved = true
        reply = { ok: true, result: await call() }
      } catch (error) {
        reply = error instanceof ApiFault ? { ok: false, status: error.status, code: error.code,
          message: error.message, ...(error.retryAfterSeconds === undefined ? {} : { retryAfterSeconds: error.retryAfterSeconds }) } : this.failure()
      }
      if (reserved) {
        try {
          await this.storage.transaction(async txn => {
            const state = await txn.get<BudgetState>(stateKey)
            if (!state) throw new Error('Missing reserved budget')
            // Reservation/storage latency can move the actual dispatch later.
            // Anchor the next slot after settlement, while retaining the charged
            // reservation and any longer provider cooldown across restarts.
            const pause = !reply.ok && reply.status === 429 ? Math.max(GEOAPIFY_REQUEST_INTERVAL_MS, (reply.retryAfterSeconds ?? 60) * 1000) : GEOAPIFY_REQUEST_INTERVAL_MS
            await txn.put(stateKey, { ...state, nextAllowedAt: Math.max(state.nextAllowedAt,
              this.now() + pause) })
          })
        } catch { return this.failure() }
      }
      return reply
    } finally { this.inFlight = false }
  }
  private failure(): Extract<BudgetReply, { ok: false }> {
    return { ok: false, status: 503, code: 'SERVICE_UNAVAILABLE', message: 'Location request accounting is temporarily unavailable.' }
  }
}

// RPC does not preserve custom Error subclasses, so use an explicit sanitized reply.
export class SharedGeoapify {
  private readonly namespace?: BudgetNamespace
  constructor(namespace?: BudgetNamespace) { this.namespace = namespace }
  private service() {
    if (!this.namespace) throw new ApiFault(503, 'SERVICE_UNAVAILABLE', 'Shared location request limits are not configured.')
    return this.namespace.getByName(GEOAPIFY_BUDGET_NAME)
  }
  private result(reply: BudgetReply) {
    if (!reply.ok) throw new ApiFault(reply.status, reply.code, reply.message, reply.retryAfterSeconds)
    return reply.result
  }
  async search(input: LocationSearchRequest) { return this.result(await this.service().search(input)) }
  async reverse(coordinates: { lat: number; lon: number }) { return this.result(await this.service().reverse(coordinates)) }
}
