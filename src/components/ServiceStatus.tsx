import { useServiceHealth } from '../features/health/useServiceHealth'
import styles from './ServiceStatus.module.css'

export function ServiceStatus() {
  const health = useServiceHealth()
  const status = health.isError
    ? 'Service unavailable'
    : health.isSuccess
      ? 'Service available'
      : 'Checking service availability'

  return (
    <div className={styles.container}>
      <div className={styles.message} role="status" aria-live="polite">
        <span className={styles.dot} data-state={health.status} aria-hidden="true" />
        <div>
          <span>{status}</span>
          {health.isError && <p className={styles.error}>{health.error.message}</p>}
        </div>
      </div>
      <button type="button" disabled={health.isFetching} onClick={() => void health.refetch()}>
        {health.isFetching ? 'Checking…' : 'Check again'}
      </button>
    </div>
  )
}
