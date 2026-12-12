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

function queued(seq: number): ScrapeEvent {
  return {
    v: 1,
    run: 'r',
    seq,
    ts: seq,
    ev: 'item.queued',
    id: `manga:${seq}`,
    kind: 'manga',
    parent: null,
    label: `manga ${seq}`,
    url: `https://myanimelist.net/manga/${seq}`,
    maxAttempts: 3,
    data: { url: `https://myanimelist.net/manga/${seq}`, type: 'manga' },
  }
}

/**
 * Like a NATS connection: a publish is on the wire, in call order, as soon as
 * it is called; its ack comes back some time later.
 */
class FakePublisher implements Publisher {
  sent: Array<{ subject: string; seq: number; msgId: string }> = []
  closed = false
  failNext = 0
  inFlight = 0
  maxInFlight = 0
  constructor(
    private readonly latency: () => number = () => Math.random() * 3,
  ) {}
  async publish(
    subject: string,
    payload: Uint8Array,
    msgId: string,
  ): Promise<void> {
    const fail: boolean = this.failNext > 0
    if (fail) {
      this.failNext -= 1
    } else {
      this.sent.push({
        subject,
        seq: JSON.parse(Buffer.from(payload).toString()).seq,
        msgId,
      })
    }
    this.inFlight += 1
    this.maxInFlight = Math.max(this.maxInFlight, this.inFlight)
    try {
      await new Promise((r) => setTimeout(r, this.latency()))
    } finally {
      this.inFlight -= 1
    }
    if (fail) {
      throw new Error('503 no responders')
    }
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

  it('drops item.queued past its buffer before it drops state changes', async () => {
    const pub = new FakePublisher()
    const log = jest.fn()
    const sink = new JetStreamSink(pub, 's', log, { maxBuffer: 10 })
    for (let i = 1; i <= 15; i++) sink.publish(queued(i))
    sink.publish(event(16)) // a state change still gets in past the cap
    await sink.flush()
    const seqs: number[] = pub.sent.map((s) => s.seq)
    expect(seqs).toContain(16)
    expect(seqs.length).toBeLessThan(16)
    expect(sink.dropped).toBe(16 - seqs.length)
    expect(sink.failed).toBe(sink.dropped)
    expect(log).toHaveBeenCalledWith(
      'warn',
      expect.stringContaining('dropping new item.queued events'),
    )
  })

  it('keeps a bounded number of publishes in flight', async () => {
    const pub = new FakePublisher(() => 2)
    const sink = new JetStreamSink(pub, 's', jest.fn(), { maxInFlight: 8 })
    for (let i = 1; i <= 100; i++) sink.publish(event(i))
    await sink.flush()
    expect(pub.sent).toHaveLength(100)
    expect(pub.maxInFlight).toBe(8)
  })

  it('takes a 100k-item queue burst without dropping or reordering', async () => {
    // A 1ms ack, one at a time, would take 100s; pipelined it takes well under one.
    const pub = new FakePublisher(() => 1)
    const log = jest.fn()
    const sink = new JetStreamSink(pub, 's', log)
    const total = 100000
    for (let i = 1; i <= total; i++) sink.publish(queued(i))
    sink.publish(event(total + 1))
    await sink.flush()
    expect(sink.failed).toBe(0)
    expect(pub.sent).toHaveLength(total + 1)
    for (let i = 0; i < pub.sent.length; i++) {
      if (pub.sent[i].seq !== i + 1) {
        throw new Error(`event ${i} has seq ${pub.sent[i].seq}`)
      }
    }
    expect(pub.sent[total].msgId).toBe(`r-${total + 1}`)
    expect(log).not.toHaveBeenCalledWith('warn', expect.anything())
  }, 30000)

  it('counts a publisher that throws synchronously as a failure', async () => {
    const pub = new FakePublisher()
    const throwing: Publisher = {
      publish: () => {
        throw new Error('closed')
      },
      close: () => pub.close(),
    }
    const sink = new JetStreamSink(throwing, 's', jest.fn())
    sink.publish(event(1))
    await sink.flush()
    expect(sink.failed).toBe(1)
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
