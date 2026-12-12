/**
 * Item events: what the scraper tells scraper-api about each page it loads.
 *
 * A run never knows its whole list up front -- every page it scrapes can queue
 * more behind it -- so the only way to show the list is to report each item as
 * it is queued, started, finished and failed. These go to NATS JetStream on
 * `scrape.runs.<run>.items`; scraper-api folds them into a per-run snapshot.
 *
 * Keep this in step with scraper-api's internal/services/scrape_progress
 * (event.go). `v` is bumped on any change a reader would have to know about.
 */

export const EVENT_VERSION = 1

/**
 * What kind of page an item is. One per handler, so the admin panel can group
 * the run's work the way the scraper does it.
 */
export type ItemKind =
  | 'season' // a MAL season page; queues its anime
  | 'anime' // an anime page; queues its cast list and episode list
  | 'cast' // an anime's characters & staff page; queues characters and voice actors
  | 'episodes' // an anime's episode list
  | 'character' // a character profile
  | 'person' // a voice actor profile
  | 'manga' // a manga page; queues its character list
  | 'manga_cast' // a manga's characters page; queues characters
  | 'listing' // a ranking or "just added" page read by `collect`
  | 'page' // anything not recognised above

export type FailureClass =
  | 'timeout' // the cluster's 5-minute task timeout, or a navigation timeout
  | 'parse' // the page loaded but did not have what the handler needs
  | 'session' // the browser page or target went away
  | 'database' // saving what was scraped failed
  | 'other'

interface BaseEvent {
  v: number
  /** The Kubernetes Job the scraper runs in (SCRAPE_RUN). */
  run: string
  /** Per-run, strictly increasing: the order the scraper emitted events in. */
  seq: number
  /** Milliseconds since the epoch. */
  ts: number
}

export interface RunStartedEvent extends BaseEvent {
  ev: 'run.started'
  command: string
  workers: number
}

export interface ItemQueuedEvent extends BaseEvent {
  ev: 'item.queued'
  id: string
  kind: ItemKind
  /** The item whose handler queued this one; null for the run's first batch. */
  parent: string | null
  label: string
  url: string
  /** Attempts the cluster allows (retryLimit + 1). */
  maxAttempts: number
  /**
   * The queued payload, minus anything that is not plain data. Kept so a
   * failed item can be queued again exactly as it was (the `items` command).
   */
  data: Record<string, unknown>
}

export interface ItemStartedEvent extends BaseEvent {
  ev: 'item.started'
  id: string
  worker: number
  attempt: number
}

export interface ItemFinishedEvent extends BaseEvent {
  ev: 'item.finished'
  id: string
  attempt: number
  /** partial: it finished, but logged warnings (e.g. a page that timed out half-loaded). */
  outcome: 'ok' | 'partial'
  ms: number
  warnings: string[]
  /** A better label learned while scraping, e.g. the anime's title. */
  label?: string
}

export interface ItemFailedEvent extends BaseEvent {
  ev: 'item.failed'
  id: string
  attempt: number
  willRetry: boolean
  error: string
  errorClass: FailureClass
  ms: number
}

export interface RunSummaryEvent extends BaseEvent {
  ev: 'run.summary'
  known: number
  ok: number
  partial: number
  failed: number
  /** Voice actors not queued again because this run already had them. */
  deduped: number
  durationMs: number
}

export type ScrapeEvent =
  | RunStartedEvent
  | ItemQueuedEvent
  | ItemStartedEvent
  | ItemFinishedEvent
  | ItemFailedEvent
  | RunSummaryEvent

/** Where events go. Implementations must not throw from publish. */
export interface EventSink {
  publish(event: ScrapeEvent): void
  /** Resolves once everything published so far has been sent (or given up on). */
  flush(): Promise<void>
}
