import { EventEmitter } from 'events'
import { Cluster } from 'puppeteer-cluster'
import ClusterManager, { RETRY_LIMIT } from './clusterManager'

/*
  ClusterManager with puppeteer-cluster replaced by a fake: every queue() and
  task() goes through the item tracker, taskerror is handled in one place, and
  close() reports the summary before closing the browsers.
*/
class FakeCluster extends EventEmitter {
  queued: Array<{ data: any; fn?: any }> = []
  taskFn: any
  closed = false
  async queue(data: any, fn?: any) {
    this.queued.push({ data, fn })
  }
  async task(fn: any) {
    this.taskFn = fn
  }
  async idle() {
    return
  }
  async close() {
    this.closed = true
  }
}

async function launched() {
  const fake = new FakeCluster()
  jest.spyOn(Cluster, 'launch').mockResolvedValue(fake as any)
  const logs: string[] = []
  const manager = new ClusterManager()
  await manager.launch({
    concurrency: 2,
    puppeteer: {},
    headless: true,
    log: (level, message, itemId) =>
      logs.push(`${level} ${itemId ? `[item:${itemId}] ` : ''}${message}`),
  })
  return { fake, manager, logs }
}

afterEach(() => jest.restoreAllMocks())

describe('ClusterManager', () => {
  it('launches with the retry limit the tracker reports', async () => {
    const { manager } = await launched()
    expect((Cluster.launch as jest.Mock).mock.calls[0][0]).toMatchObject({
      retryLimit: RETRY_LIMIT,
      maxConcurrency: 2,
    })
    expect(manager.getTracker()).not.toBeNull()
  })

  it('queues tracked items and hands handlers their own data', async () => {
    const { fake, manager } = await launched()
    const handler = jest.fn(async () => undefined)
    await manager.task(handler)
    await manager.queue({ url: 'https://myanimelist.net/anime/1/Cowboy_Bebop' })
    expect(`${fake.queued[0].data}`).toBe(
      'anime "Cowboy Bebop" (https://myanimelist.net/anime/1/Cowboy_Bebop)',
    )
    await fake.taskFn({
      page: {},
      data: fake.queued[0].data,
      worker: { id: 1 },
    })
    expect(handler).toHaveBeenCalledWith({
      page: {},
      data: { url: 'https://myanimelist.net/anime/1/Cowboy_Bebop' },
      worker: { id: 1 },
    })
  })

  it('wraps per-item task functions too', async () => {
    const { fake, manager } = await launched()
    const fn = jest.fn(async () => undefined)
    await manager.queue(
      { url: 'https://myanimelist.net/people/1/X', type: 'voice_actor' },
      fn,
    )
    await fake.queued[0].fn({
      page: {},
      data: fake.queued[0].data,
      worker: { id: 2 },
    })
    expect(fn).toHaveBeenCalledWith(
      expect.objectContaining({
        data: {
          url: 'https://myanimelist.net/people/1/X',
          type: 'voice_actor',
        },
      }),
    )
  })

  it('does not queue a voice actor twice in one run', async () => {
    const { fake, manager } = await launched()
    const fn = async () => undefined
    await manager.queue(
      { url: 'https://myanimelist.net/people/1/X', type: 'voice_actor' },
      fn,
    )
    await manager.queue(
      { url: 'https://myanimelist.net/people/1/X', type: 'voice_actor' },
      fn,
    )
    expect(fake.queued).toHaveLength(1)
  })

  it('logs task errors with a readable label instead of [object Object]', async () => {
    const { fake, manager, logs } = await launched()
    await manager.queue({
      url: 'https://myanimelist.net/anime/1/Cowboy_Bebop',
      seasonYear: 'SPRING_1998',
    })
    fake.emit(
      'taskerror',
      new Error('Timeout hit: 300000'),
      fake.queued[0].data,
      true,
    )
    fake.emit(
      'taskerror',
      new Error('Timeout hit: 300000'),
      fake.queued[0].data,
      false,
    )
    const text = logs.join('\n')
    expect(text).toContain(
      'warn [item:anime:1] Attempt 1 of 4 failed for anime "Cowboy Bebop"',
    )
    expect(text).toContain('error [item:anime:1] Failed anime "Cowboy Bebop"')
    expect(text).not.toContain('[object Object]')
  })

  it('reports the summary before closing the browsers', async () => {
    const { fake, manager, logs } = await launched()
    await manager.queue('https://myanimelist.net/anime/1/Cowboy_Bebop')
    await manager.close()
    expect(fake.closed).toBe(true)
    expect(logs.join('\n')).toContain(
      'run finished: 1 items, 0 done, 0 partial, 0 failed',
    )
  })
})
