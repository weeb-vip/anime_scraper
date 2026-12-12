import { inspect } from 'util'
import { currentItemScope, ItemScope, runInItemScope } from './itemContext'
import {
  EVENT_VERSION,
  EventSink,
  FailureClass,
  ItemKind,
  ScrapeEvent,
} from './progress.types'

/** A log function: level, message, and the item the line is about. */
export type ItemLog = (
  level: 'debug' | 'info' | 'warn' | 'error',
  message: string,
  itemId?: string,
) => void

export interface ItemTrackerOptions {
  run: string
  sink: EventSink
  /** The cluster's retryLimit + 1. */
  maxAttempts: number
  log: ItemLog
  now?: () => number
}

/**
 * What actually goes into the cluster's queue: the caller's data plus the
 * item it is. The task wrapper unwraps it, so handlers still see their own
 * data.
 *
 * toString and inspect give a readable label. puppeteer-cluster interpolates
 * job data into its own messages, and the taskerror handlers used to print
 * `${data}` -- for anything queued as an object that was "[object Object]".
 */
export class QueuedItem {
  constructor(
    public readonly id: string,
    public readonly kind: ItemKind,
    public readonly label: string,
    public readonly url: string,
    public readonly data: unknown,
  ) {}

  toString(): string {
    return describeItem(this.kind, this.label, this.url)
  }

  [inspect.custom](): string {
    return this.toString()
  }
}

interface TrackedItem {
  id: string
  kind: ItemKind
  label: string
  url: string
  attempt: number
  startedAt: number
  /** The last attempt that has been reported finished or failed. */
  closedAttempt: number
  state: 'queued' | 'running' | 'ok' | 'partial' | 'failed' | 'retrying'
}

/** Kinds queued once per run however many pages link to them. */
const DEDUPED_KINDS: ReadonlySet<ItemKind> = new Set<ItemKind>(['person'])

const TYPE_KINDS: Record<string, ItemKind> = {
  characters_staff: 'cast',
  manga_characters: 'manga_cast',
  manga: 'manga',
  episodes: 'episodes',
  character: 'character',
  voice_actor: 'person',
}

const KIND_NOUNS: Record<ItemKind, string> = {
  season: 'season page',
  anime: 'anime',
  cast: 'cast list',
  episodes: 'episode list',
  character: 'character',
  person: 'voice actor',
  manga: 'manga',
  manga_cast: 'manga cast list',
  listing: 'listing page',
  page: 'page',
}

export function describeItem(
  kind: ItemKind,
  label: string,
  url: string,
): string {
  const noun: string = KIND_NOUNS[kind] || kind
  return label && label !== url
    ? `${noun} "${label}" (${url})`
    : `${noun} ${url}`
}

function asRecord(data: unknown): Record<string, unknown> {
  if (typeof data === 'string') {
    return { url: data }
  }
  if (data && typeof data === 'object') {
    return data as Record<string, unknown>
  }
  return {}
}

/** Works out what kind of page a queued payload is, from its type tag or its URL. */
export function classifyItem(data: unknown): ItemKind {
  const record: Record<string, unknown> = asRecord(data)
  const type: unknown = record.type
  if (typeof type === 'string' && TYPE_KINDS[type]) {
    return TYPE_KINDS[type]
  }
  const url: string = typeof record.url === 'string' ? record.url : ''
  if (/\/anime\/season\//.test(url)) {
    return 'season'
  }
  if (/\/(topanime|topmanga|anime|manga)\.php/.test(url)) {
    return 'listing'
  }
  if (/\/character\/\d+/.test(url)) {
    return 'character'
  }
  if (/\/people\/\d+/.test(url)) {
    return 'person'
  }
  if (/\/manga\/\d+/.test(url)) {
    return 'manga'
  }
  if (/\/anime\/\d+/.test(url)) {
    return 'anime'
  }
  return 'page'
}

export function malIdFromUrl(url: string): string | null {
  const match: RegExpMatchArray | null = url.match(
    /\/(?:anime|manga|character|people)\/(\d+)/,
  )
  return match ? match[1] : null
}

/** "https://myanimelist.net/anime/5114/Fullmetal_Alchemist__Brotherhood" -> "Fullmetal Alchemist: Brotherhood"-ish. */
export function titleFromUrl(url: string): string | null {
  const match: RegExpMatchArray | null = url.match(
    /\/(?:anime|manga|character|people)\/\d+\/([^/?#]+)/,
  )
  if (!match) {
    return null
  }
  let slug: string
  try {
    slug = decodeURIComponent(match[1])
  } catch {
    slug = match[1]
  }
  const title: string = slug.replace(/__/g, ': ').replace(/_/g, ' ').trim()
  return title || null
}

function seasonLabel(record: Record<string, unknown>, url: string): string {
  const seasonYear: unknown = record.seasonYear
  const match: RegExpMatchArray | null =
    typeof seasonYear === 'string'
      ? seasonYear.match(/^([A-Z]+)_(\d{4})$/)
      : null
  if (match) {
    const season: string = match[1].charAt(0) + match[1].slice(1).toLowerCase()
    return `${season} ${match[2]} season page`
  }
  const fromUrl: RegExpMatchArray | null = url.match(/season\/(\d{4})\/(\w+)/)
  if (fromUrl) {
    return `${fromUrl[2].charAt(0).toUpperCase()}${fromUrl[2].slice(1)} ${
      fromUrl[1]
    } season page`
  }
  return 'Season page'
}

/** A human label for an item, from what was queued with it. */
export function labelFor(
  kind: ItemKind,
  data: unknown,
  parentLabel?: string,
): string {
  const record: Record<string, unknown> = asRecord(data)
  const url: string = typeof record.url === 'string' ? record.url : ''
  const pick = (...keys: string[]): string | null => {
    for (const key of keys) {
      const value: unknown = record[key]
      if (typeof value === 'string' && value.trim()) {
        return value.trim()
      }
    }
    return null
  }

  switch (kind) {
    case 'season':
      return seasonLabel(record, url)
    case 'cast':
    case 'episodes':
    case 'manga_cast':
      // Listed under their anime or manga, so its title is the useful label.
      return parentLabel || titleFromUrl(url) || url
    case 'person': {
      const family: string | null = pick('familyName')
      const given: string | null = pick('givenName')
      const name: string = [family, given].filter(Boolean).join(', ')
      return name || titleFromUrl(url) || url
    }
    case 'character':
      return pick('characterName', 'name') || titleFromUrl(url) || url
    default:
      return pick('title', 'name') || titleFromUrl(url) || url
  }
}

/** Sorts an error into a few buckets the admin panel can group by. */
export function classifyError(message: string): FailureClass {
  if (/timeout|timed out/i.test(message)) {
    return 'timeout'
  }
  if (
    /target closed|session closed|protocol error|page has been closed|detached|browser has disconnected|page closed/i.test(
      message,
    )
  ) {
    return 'session'
  }
  if (
    /QueryFailedError|duplicate key|violates|relation .* does not exist|ECONNREFUSED|connection terminated/i.test(
      message,
    )
  ) {
    return 'database'
  }
  if (
    /no english or japanese title|cannot read propert|is not a function|is undefined|is null|unexpected/i.test(
      message,
    )
  ) {
    return 'parse'
  }
  return 'other'
}

/** Only plain values, so the payload can be stored and queued again later. */
export function plainData(data: unknown): Record<string, unknown> {
  const record: Record<string, unknown> = asRecord(data)
  const out: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(record)) {
    if (
      value === null ||
      typeof value === 'string' ||
      typeof value === 'number' ||
      typeof value === 'boolean'
    ) {
      out[key] = value
    }
  }
  return out
}

/**
 * Gives every queued item an id, a kind, a parent and a label, and reports
 * what happens to it.
 *
 * ClusterManager calls enqueue() from queue(), wrapTask() around every task
 * function, and onTaskError() from the cluster's taskerror event. Nothing in
 * the scrape handlers has to know about it.
 */
export class ItemTracker {
  private seq = 0
  private readonly items: Map<string, TrackedItem> = new Map()
  private readonly seenUrls: Map<ItemKind, Set<string>> = new Map()
  private deduped = 0
  private readonly startedAt: number
  private readonly now: () => number

  constructor(private readonly options: ItemTrackerOptions) {
    this.now = options.now || Date.now
    this.startedAt = this.now()
  }

  get run(): string {
    return this.options.run
  }

  get dedupedCount(): number {
    return this.deduped
  }

  private emit(event: Record<string, unknown> & { ev: string }): void {
    this.seq += 1
    const full = {
      v: EVENT_VERSION,
      run: this.options.run,
      seq: this.seq,
      ts: this.now(),
      ...event,
    } as unknown as ScrapeEvent
    this.options.sink.publish(full)
  }

  runStarted(command: string, workers: number): void {
    this.emit({ ev: 'run.started', command, workers })
  }

  private nextId(
    kind: ItemKind,
    record: Record<string, unknown>,
    url: string,
  ): string {
    let base: string
    const malId: string | null = malIdFromUrl(url)
    if (kind === 'season') {
      const seasonYear: unknown = record.seasonYear
      base = `season:${
        typeof seasonYear === 'string'
          ? seasonYear.toLowerCase()
          : this.items.size + 1
      }`
    } else if (malId) {
      base = `${kind}:${malId}`
    } else {
      base = `${kind}:${this.items.size + 1}`
    }
    let id: string = base
    for (let n = 2; this.items.has(id); n++) {
      id = `${base}~${n}`
    }
    return id
  }

  /**
   * Registers data about to be queued. Returns what to queue instead, or null
   * when the run already has this item and it should not be queued again.
   */
  enqueue(data: unknown): QueuedItem | null {
    if (data instanceof QueuedItem) {
      return data
    }
    const record: Record<string, unknown> = asRecord(data)
    const url: string = typeof record.url === 'string' ? record.url : ''
    const kind: ItemKind = classifyItem(data)

    if (DEDUPED_KINDS.has(kind) && url) {
      const seen: Set<string> = this.seenUrls.get(kind) || new Set()
      this.seenUrls.set(kind, seen)
      const key: string = url.replace(/\/+$/, '')
      if (seen.has(key)) {
        this.deduped += 1
        return null
      }
      seen.add(key)
    }

    const scope: ItemScope | undefined = currentItemScope()
    const parent: TrackedItem | undefined = scope
      ? this.items.get(scope.id)
      : undefined
    const parentLabel: string | undefined = parent
      ? scope && scope.label
        ? scope.label
        : parent.label
      : undefined
    const label: string = labelFor(kind, data, parentLabel)
    const id: string = this.nextId(kind, record, url)

    this.items.set(id, {
      id,
      kind,
      label,
      url,
      attempt: 0,
      startedAt: 0,
      closedAttempt: 0,
      state: 'queued',
    })
    this.emit({
      ev: 'item.queued',
      id,
      kind,
      parent: parent ? parent.id : null,
      label,
      url,
      maxAttempts: this.options.maxAttempts,
      data: plainData(data),
    })
    return new QueuedItem(id, kind, label, url, data)
  }

  /**
   * Wraps a task function so each call reports start and finish, runs inside
   * the item's scope, and receives the caller's original data.
   */
  wrapTask<A extends { data?: unknown; worker?: { id: number } }, R>(
    fn: (args: A) => Promise<R>,
  ): (args: A) => Promise<R> {
    return async (args: A): Promise<R> => {
      const queued: unknown = args.data
      if (!(queued instanceof QueuedItem)) {
        return fn(args)
      }
      const item: TrackedItem | undefined = this.items.get(queued.id)
      if (!item) {
        return fn({ ...args, data: queued.data })
      }

      item.attempt += 1
      item.startedAt = this.now()
      item.state = 'running'
      const attempt: number = item.attempt
      const startedAt: number = item.startedAt
      const worker: number = args.worker ? args.worker.id : 0
      this.emit({ ev: 'item.started', id: item.id, worker, attempt })
      this.options.log(
        'debug',
        `started ${describeItem(
          item.kind,
          item.label,
          item.url,
        )}, attempt ${attempt} of ${
          this.options.maxAttempts
        }, worker ${worker}`,
        item.id,
      )

      const scope: ItemScope = { id: item.id, attempt, warnings: [] }
      const result: R = await runInItemScope(scope, () =>
        fn({ ...args, data: queued.data }),
      )

      // The cluster may already have given up on this attempt -- its 5-minute
      // timeout does not stop the handler, it only stops waiting for it -- in
      // which case onTaskError has reported it and this late finish is noise.
      if (item.attempt === attempt && item.closedAttempt < attempt) {
        item.closedAttempt = attempt
        item.state = scope.warnings.length ? 'partial' : 'ok'
        if (scope.label) {
          item.label = scope.label
        }
        this.emit({
          ev: 'item.finished',
          id: item.id,
          attempt,
          outcome: item.state,
          ms: this.now() - startedAt,
          warnings: scope.warnings,
          ...(scope.label ? { label: scope.label } : {}),
        })
      }
      return result
    }
  }

  /** The cluster's taskerror event: the attempt failed, and may be retried. */
  onTaskError(err: unknown, data: unknown, willRetry: boolean): void {
    const message: string =
      err instanceof Error ? err.message : String(err ?? 'unknown error')
    if (!(data instanceof QueuedItem)) {
      this.options.log(
        willRetry ? 'warn' : 'error',
        `Failed to crawl ${
          typeof data === 'string' ? data : JSON.stringify(plainData(data))
        }: ${message}${willRetry ? ' (will retry)' : ''}`,
      )
      return
    }
    const item: TrackedItem | undefined = this.items.get(data.id)
    if (!item) {
      return
    }
    // A task that times out before its handler even started still counts as
    // an attempt.
    const attempt: number = Math.max(item.attempt, 1)
    item.closedAttempt = attempt
    item.state = willRetry ? 'retrying' : 'failed'
    this.emit({
      ev: 'item.failed',
      id: item.id,
      attempt,
      willRetry,
      error: message,
      errorClass: classifyError(message),
      ms: item.startedAt ? this.now() - item.startedAt : 0,
    })
    const what: string = describeItem(item.kind, item.label, item.url)
    if (willRetry) {
      this.options.log(
        'warn',
        `Attempt ${attempt} of ${this.options.maxAttempts} failed for ${what}: ${message}. It goes to the back of the queue.`,
        item.id,
      )
    } else {
      this.options.log(
        'error',
        `Failed ${what} after ${attempt} attempt${
          attempt === 1 ? '' : 's'
        }: ${message}`,
        item.id,
      )
    }
  }

  counts(): { known: number; ok: number; partial: number; failed: number } {
    const out = { known: this.items.size, ok: 0, partial: 0, failed: 0 }
    for (const item of this.items.values()) {
      if (
        item.state === 'ok' ||
        item.state === 'partial' ||
        item.state === 'failed'
      ) {
        out[item.state] += 1
      }
    }
    return out
  }

  /** The last event of a run. */
  runSummary(): void {
    this.emit({
      ev: 'run.summary',
      ...this.counts(),
      deduped: this.deduped,
      durationMs: this.now() - this.startedAt,
    })
  }
}
