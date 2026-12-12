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

/**
 * Sends events to JetStream in the order they were emitted, without ever
 * holding up a scrape.
 *
 * publish() only appends to a buffer; one loop drains it, awaiting each ack so
 * the stream keeps the scraper's order. A failure is logged once and the
 * event dropped -- progress is a view of the run, never a reason to stop it.
 * Each message carries Nats-Msg-Id = <run>-<seq>, so a resend after a lost ack
 * is de-duplicated by the stream.
 */
export class JetStreamSink implements EventSink {
  private buffer: ScrapeEvent[] = []
  private draining: Promise<void> | null = null
  private failures = 0
  private warned = false
  private readonly codec = StringCodec()
  /** Past this many unsent events, new ones are dropped rather than growing without bound. */
  private readonly maxBuffer: number

  constructor(
    private readonly publisher: Publisher,
    private readonly subject: string,
    private readonly log: SinkLog,
    maxBuffer = 50000,
  ) {
    this.maxBuffer = maxBuffer
  }

  get failed(): number {
    return this.failures
  }

  publish(event: ScrapeEvent): void {
    if (this.buffer.length >= this.maxBuffer) {
      this.failures += 1
      this.warnOnce(
        `progress events are backing up (${this.maxBuffer} unsent); dropping new ones`,
      )
      return
    }
    this.buffer.push(event)
    if (!this.draining) {
      this.draining = this.drain().finally(() => {
        this.draining = null
      })
    }
  }

  private async drain(): Promise<void> {
    while (this.buffer.length) {
      const event: ScrapeEvent = this.buffer.shift() as ScrapeEvent
      try {
        await this.publisher.publish(
          this.subject,
          this.codec.encode(JSON.stringify(event)),
          `${event.run}-${event.seq}`,
        )
      } catch (err) {
        this.failures += 1
        this.warnOnce(
          `could not publish progress events to ${this.subject}: ${
            err instanceof Error ? err.message : err
          }. The scrape carries on; the admin panel will not see its items.`,
        )
      }
    }
  }

  private warnOnce(message: string): void {
    if (!this.warned) {
      this.warned = true
      this.log('warn', message)
    }
  }

  async flush(): Promise<void> {
    while (this.draining) {
      await this.draining
    }
    if (this.failures) {
      this.log('warn', `${this.failures} progress events were not delivered`)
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
