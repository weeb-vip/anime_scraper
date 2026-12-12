import {
  connect,
  headers,
  JetStreamClient,
  NatsConnection,
  StringCodec,
} from 'nats'
import { EventSink, ScrapeEvent } from './progress.types'

export type SinkLog = (level: 'info' | 'warn', message: string) => void

/** The subject a run's item events go to. Run names are Job names, so they are already subject-safe. */
export function runSubject(prefix: string, run: string): string {
  return `${prefix}.${run.replace(/[^A-Za-z0-9_-]/g, '_')}.items`
}

/** Drops events. Used when NATS is not configured: the scraper runs exactly as before. */
export class NullSink implements EventSink {
  publish(): void {
    return
  }

  async flush(): Promise<void> {
    return
  }
}

export interface Publisher {
  publish(subject: string, payload: Uint8Array, msgId: string): Promise<void>
  close(): Promise<void>
}

/** Default cap on unsent events. Events are a few hundred bytes, so this is a few hundred MB at worst. */
export const DEFAULT_MAX_BUFFER = 1_000_000
/** Default number of publishes awaiting their JetStream ack at once. */
export const DEFAULT_MAX_IN_FLIGHT = 512

export interface JetStreamSinkOptions {
  /**
   * Past this many unsent events, new item.queued events are dropped. State
   * changes (started, finished, failed, run.*) still get in up to a further
   * tenth of this, so the run's progress stays right even if its backlog is
   * incomplete.
   */
  maxBuffer?: number
  /** Publishes awaiting their ack at once. */
  maxInFlight?: number
}

/**
 * Sends events to JetStream in the order they were emitted, without ever
 * holding up a scrape.
 *
 * publish() only appends to a buffer; one loop drains it, keeping up to
 * maxInFlight publishes awaiting their ack at once. Every publish goes out on
 * the one connection in emit order, and JetStream stores a connection's
 * messages in the order they arrive, so the stream keeps the scraper's order
 * without waiting a round trip per event. A failure is logged once and the
 * event dropped -- progress is a view of the run, never a reason to stop it.
 * Each message carries Nats-Msg-Id = <run>-<seq>, so a resend after a lost ack
 * is de-duplicated by the stream.
 */
export class JetStreamSink implements EventSink {
  /** Unsent events are buffer[head..]; head moves instead of shift(), which is O(n). */
  private buffer: ScrapeEvent[] = []
  private head = 0
  private draining: Promise<void> | null = null
  private inFlight = 0
  private slotFreed: (() => void) | null = null
  private failures = 0
  private drops = 0
  private warnedFailure = false
  private warnedDrop = false
  private readonly codec = StringCodec()
  private readonly maxBuffer: number
  private readonly hardMax: number
  private readonly maxInFlight: number

  constructor(
    private readonly publisher: Publisher,
    private readonly subject: string,
    private readonly log: SinkLog,
    options: JetStreamSinkOptions = {},
  ) {
    this.maxBuffer = Math.max(1, options.maxBuffer || DEFAULT_MAX_BUFFER)
    this.hardMax = this.maxBuffer + Math.ceil(this.maxBuffer / 10)
    this.maxInFlight = Math.max(1, options.maxInFlight || DEFAULT_MAX_IN_FLIGHT)
  }

  /** Events not delivered: dropped at the buffer cap or failed to publish. */
  get failed(): number {
    return this.failures + this.drops
  }

  /** Events dropped because the buffer was full. */
  get dropped(): number {
    return this.drops
  }

  private get pending(): number {
    return this.buffer.length - this.head
  }

  publish(event: ScrapeEvent): void {
    const cap: number =
      event.ev === 'item.queued' ? this.maxBuffer : this.hardMax
    if (this.pending >= cap) {
      this.drops += 1
      if (!this.warnedDrop) {
        this.warnedDrop = true
        this.log(
          'warn',
          `progress events are backing up (${
            this.pending
          } unsent); dropping new ${
            event.ev === 'item.queued' ? 'item.queued events' : 'events'
          }`,
        )
      }
      return
    }
    this.buffer.push(event)
    if (!this.draining) {
      this.draining = this.drain().finally(() => {
        this.draining = null
      })
    }
  }

  private take(): ScrapeEvent {
    const event: ScrapeEvent = this.buffer[this.head]
    this.head += 1
    if (this.head === this.buffer.length) {
      this.buffer = []
      this.head = 0
    } else if (this.head >= 65536 && this.head * 2 >= this.buffer.length) {
      this.buffer = this.buffer.slice(this.head)
      this.head = 0
    }
    return event
  }

  private async drain(): Promise<void> {
    while (this.pending || this.inFlight) {
      while (this.pending && this.inFlight < this.maxInFlight) {
        this.send(this.take())
      }
      await new Promise<void>((resolve) => {
        this.slotFreed = resolve
      })
    }
  }

  /** Starts one publish; it runs alongside the others and frees its slot when acked or failed. */
  private send(event: ScrapeEvent): void {
    this.inFlight += 1
    let sent: Promise<void>
    try {
      sent = this.publisher.publish(
        this.subject,
        this.codec.encode(JSON.stringify(event)),
        `${event.run}-${event.seq}`,
      )
    } catch (err) {
      sent = Promise.reject(err)
    }
    sent
      .catch((err: unknown) => {
        this.failures += 1
        if (!this.warnedFailure) {
          this.warnedFailure = true
          this.log(
            'warn',
            `could not publish progress events to ${this.subject}: ${
              err instanceof Error ? err.message : err
            }. The scrape carries on; the admin panel will not see its items.`,
          )
        }
      })
      .then(() => {
        this.inFlight -= 1
        const wake: (() => void) | null = this.slotFreed
        this.slotFreed = null
        if (wake) wake()
      })
  }

  async flush(): Promise<void> {
    while (this.draining) {
      await this.draining
    }
    if (this.failed) {
      this.log(
        'warn',
        `${this.failed} progress events were not delivered (${this.drops} dropped at the buffer cap, ${this.failures} failed to publish)`,
      )
    }
    await this.publisher.close()
  }
}

/** A Publisher over a real NATS connection. */
export class NatsPublisher implements Publisher {
  constructor(
    private readonly connection: NatsConnection,
    private readonly js: JetStreamClient,
  ) {}

  static async connect(url: string): Promise<NatsPublisher> {
    const connection: NatsConnection = await connect({
      servers: url.split(',').map((s: string) => s.trim()),
      name: 'anime-scraper',
      timeout: 5000,
      maxReconnectAttempts: -1,
    })
    return new NatsPublisher(connection, connection.jetstream())
  }

  async publish(
    subject: string,
    payload: Uint8Array,
    msgId: string,
  ): Promise<void> {
    const h = headers()
    h.set('Nats-Msg-Id', msgId)
    await this.js.publish(subject, payload, { headers: h, timeout: 5000 })
  }

  async close(): Promise<void> {
    try {
      await this.connection.drain()
    } catch {
      // Already closed.
    }
  }
}

export interface SinkConfig {
  natsUrl?: string
  run?: string
  subjectPrefix?: string
}

/**
 * Picks the sink from the environment. With no NATS URL or run name the
 * scraper logs one warning and runs as it always has.
 */
export async function createSink(
  config: SinkConfig,
  log: SinkLog,
): Promise<EventSink> {
  if (!config.natsUrl || !config.run) {
    log(
      'warn',
      `progress events off: ${
        !config.natsUrl ? 'NATSURL' : 'SCRAPE_RUN'
      } is not set. The scrape runs as before; the admin panel shows its log only.`,
    )
    return new NullSink()
  }
  const subject: string = runSubject(
    config.subjectPrefix || 'scrape.runs',
    config.run,
  )
  try {
    const publisher: NatsPublisher = await NatsPublisher.connect(config.natsUrl)
    log('info', `progress events go to ${subject}`)
    return new JetStreamSink(publisher, subject, log)
  } catch (err) {
    log(
      'warn',
      `progress events off: could not connect to NATS at ${config.natsUrl}: ${
        err instanceof Error ? err.message : err
      }. The scrape carries on.`,
    )
    return new NullSink()
  }
}
