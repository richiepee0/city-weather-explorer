// Serialize this tab's weather work so five cards do not compete for the
// coordinator's single in-flight slot. Cancellation is checked before dispatch.
export class WeatherRequestQueue {
  private tail: Promise<unknown> = Promise.resolve()
  private lastScope = 'full'
  private completedAt = 0
  run<T>(scope: 'current' | 'full', signal: AbortSignal, call: () => Promise<T>): Promise<T> {
    const paced = scope === 'current' || this.lastScope === 'current'
    this.lastScope = scope
    const task = this.tail.catch(() => {}).then(async () => {
      signal.throwIfAborted()
      const wait = paced ? Math.max(0, this.completedAt + 1100 - Date.now()) : 0
      if (wait) await new Promise<void>((resolve, reject) => {
        const abort = () => { clearTimeout(timer); reject(signal.reason); signal.removeEventListener('abort', abort) }
        const timer = setTimeout(() => { signal.removeEventListener('abort', abort); resolve() }, wait)
        signal.addEventListener('abort', abort, { once: true })
      })
      signal.throwIfAborted()
      try { return await call() } finally { this.completedAt = Date.now() }
    })
    this.tail = task.catch(() => {})
    return task
  }
}
export const weatherRequests = new WeatherRequestQueue()
