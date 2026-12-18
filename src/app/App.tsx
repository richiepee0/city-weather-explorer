import { ServiceStatus } from '../components/ServiceStatus'
import styles from './App.module.css'

const features = [
  { number: '01', id: 'weather', title: 'Know the weather', description: 'Current conditions and forecasts for the places that matter to you.' },
  { number: '02', id: 'nearby', title: 'Look a little further', description: 'Compare nearby cities and find another destination for your day.' },
  { number: '03', id: 'explore', title: 'Make a plan', description: 'Discover museums, parks, and landmarks with the forecast in mind.' },
]

export default function App() {
  return (
    <div className={styles.page}>
      <a className={styles.skipLink} href="#main">Skip to content</a>
      <header className={styles.header}>
        <a className={styles.brand} href="#main" aria-label="City Weather Explorer home">
          <span className={styles.brandMark} aria-hidden="true">↗</span>
          <span>City Weather<br /><strong>Explorer</strong></span>
        </a>
        <span className={styles.badge}>Preview</span>
      </header>

      <main id="main" tabIndex={-1}>
        <section className={styles.hero} aria-labelledby="hero-title">
          <p className={styles.eyebrow}>A little weather. A little wonder.</p>
          <h1 id="hero-title">Your city.{' '}<br /><span>Your day.</span></h1>
          <p className={styles.intro}>From checking the forecast to finding your next favorite place. A new way to explore is taking shape.</p>
          <div className={styles.notice}>City and ZIP code search is coming next.</div>
          <div className={styles.orbit} aria-hidden="true"><span /></div>
        </section>

        <section className={styles.features} aria-labelledby="features-title">
          <div className={styles.sectionHeading}>
            <h2 id="features-title">What’s coming</h2>
            <p>Weather and local discovery, together.</p>
          </div>
          <div className={styles.grid}>
            {features.map((feature) => (
              <article className={styles.feature} key={feature.id} id={feature.id}>
                <span className={styles.number}>{feature.number}</span>
                <h3>{feature.title}</h3>
                <p>{feature.description}</p>
              </article>
            ))}
          </div>
        </section>
      </main>

      <footer className={styles.footer}>
        <ServiceStatus />
        <div className={styles.footerNote}><span>City Weather Explorer</span><span>US cities. No account needed.</span></div>
      </footer>
    </div>
  )
}
