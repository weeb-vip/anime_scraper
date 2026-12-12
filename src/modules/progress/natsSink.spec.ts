import {
  createSink,
  JetStreamSink,
  NullSink,
  Publisher,
  runSubject,
} from './natsSink'
import { ScrapeEvent } from './progress.types'

function event(seq: number): ScrapeEvent {
  return {
    v: 1,
    run: 'r',
    seq,
    ts: seq,
    ev: 'item.started',
    id: 'anime:1',
    worker: 1,
    attempt: 1,
  }
}

class FakePublisher implements Publisher {
  sent: Array<{ subject: string; seq: number; msgId: string }> = []
  closed = false
  failNext = 0
  async publish(
    subject: string,
    payload: Uint8Array,
    msgId: string,
  ): Promise<void> {
    await new Promise((r) => setTimeout(r, Math.random() * 3))
    if (this.failNext > 0) {
      this.failNext -= 1
      throw new Error('503 no responders')
    }
    this.sent.push({
      subject,
      seq: JSON.parse(Buffer.from(payload).toString()).seq,
      msgId,
    })
  }
  async close(): Promise<void> {
    this.closed = true
  }
}

describe('runSubject', () => {
  it('puts the run in the subject', () => {
    expect(
      runSubject('scrape.runs', 'scrape-seasonal-20270101-120000-ab12'),
    ).toBe('scrape.runs.scrape-seasonal-20270101-120000-ab12.items')
    expect(runSubject('scrape.runs', 'a.b c')).toBe('scrape.runs.a_b_c.items')
  })
})

describe('JetStreamSink', () => {
  it('publishes in emit order with a dedupe id, and flush waits for all of it', async () => {
    const pub = new FakePublisher()
    const sink = new JetStreamSink(pub, 'scrape.runs.r.items', jest.fn())
    for (let i = 1; i <= 25; i++) sink.publish(event(i))
    await sink.flush()
    expect(pub.sent.map((s) => s.seq)).toEqual(
      Array.from({ length: 25 }, (_, i) => i + 1),
    )
    expect(pub.sent[0]).toEqual({
      subject: 'scrape.runs.r.items',
      seq: 1,
      msgId: 'r-1',
    })
    expect(pub.closed).toBe(true)
  })

  it('never throws into the scrape: failures are logged once and counted', async () => {
    const pub = new FakePublisher()
    pub.failNext = 3
    const log = jest.fn()
    const sink = new JetStreamSink(pub, 's', log)
    for (let i = 1; i <= 5; i++)
      expect(() => sink.publish(event(i))).not.toThrow()
    await sink.flush()
    expect(pub.sent.map((s) => s.seq)).toEqual([4, 5])
    expect(sink.failed).toBe(3)
    expect(log.mock.calls.filter(([level]) => level === 'warn')).toHaveLength(2) // once on failure, once at flush
  })

  it('drops events past its buffer rather than growing without bound', async () => {
    const pub = new FakePublisher()
    const sink = new JetStreamSink(pub, 's', jest.fn(), 3)
    for (let i = 1; i <= 10; i++) sink.publish(event(i))
    await sink.flush()
    expect(pub.sent.length).toBeLessThan(10)
    expect(sink.failed).toBeGreaterThan(0)
  })
})

describe('createSink', () => {
  it('runs without events, and says so, when NATS is not configured', async () => {
    const log = jest.fn()
    expect(await createSink({ run: 'r' }, log)).toBeInstanceOf(NullSink)
    expect(log).toHaveBeenCalledWith(
      'warn',
      expect.stringContaining('NATSURL is not set'),
    )
    expect(await createSink({ natsUrl: 'nats://x:4222' }, log)).toBeInstanceOf(
      NullSink,
    )
    expect(log).toHaveBeenCalledWith(
      'warn',
      expect.stringContaining('SCRAPE_RUN is not set'),
    )
  })

  it('carries on without events when NATS cannot be reached', async () => {
    const log = jest.fn()
    // Port 1 refuses at once.
    const sink = await createSink(
      { natsUrl: 'nats://127.0.0.1:1', run: 'r' },
      log,
    )
    expect(sink).toBeInstanceOf(NullSink)
    expect(log).toHaveBeenCalledWith(
      'warn',
      expect.stringContaining('could not connect to NATS'),
    )
  })
})
