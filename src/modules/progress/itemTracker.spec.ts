import { inspect } from 'util'
import { labelCurrentItem, noteItemWarning } from './itemContext'
import {
  classifyError,
  classifyItem,
  ItemTracker,
  labelFor,
  QueuedItem,
  titleFromUrl,
} from './itemTracker'
import { EventSink, ScrapeEvent } from './progress.types'

class MemorySink implements EventSink {
  events: ScrapeEvent[] = []
  publish(event: ScrapeEvent): void {
    this.events.push(event)
  }
  async flush(): Promise<void> {
    return
  }
  of(ev: string): any[] {
    return this.events.filter((e) => e.ev === ev)
  }
}

function tracker() {
  const sink = new MemorySink()
  const logs: Array<[string, string, string | undefined]> = []
  let clock = 1000
  const t = new ItemTracker({
    run: 'scrape-seasonal-1',
    sink,
    maxAttempts: 4,
    log: (level, message, itemId) => logs.push([level, message, itemId]),
    now: () => (clock += 10),
  })
  return { t, sink, logs }
}

const ANIME =
  'https://myanimelist.net/anime/5114/Fullmetal_Alchemist__Brotherhood'
const SEASON = 'https://myanimelist.net/anime/season/2027/winter'
const PERSON = 'https://myanimelist.net/people/118/Romi_Park'

describe('classifyItem', () => {
  it.each([
    [SEASON, 'season'],
    [ANIME, 'anime'],
    ['https://myanimelist.net/character/11/Edward_Elric', 'character'],
    [PERSON, 'person'],
    ['https://myanimelist.net/manga/2/Berserk', 'manga'],
    ['https://myanimelist.net/topanime.php?limit=50', 'listing'],
    ['https://example.com/', 'page'],
  ])('%s is a %s', (url, kind) => {
    expect(classifyItem(url)).toBe(kind)
    expect(classifyItem({ url })).toBe(kind)
  })

  it('prefers the type tag', () => {
    expect(classifyItem({ url: ANIME, type: 'characters_staff' })).toBe('cast')
    expect(classifyItem({ url: ANIME, type: 'episodes' })).toBe('episodes')
    expect(
      classifyItem({
        url: 'https://myanimelist.net/manga/2',
        type: 'manga_characters',
      }),
    ).toBe('manga_cast')
  })
})

describe('labels', () => {
  it('reads a title from the URL slug', () => {
    expect(titleFromUrl(ANIME)).toBe('Fullmetal Alchemist: Brotherhood')
    expect(titleFromUrl('https://myanimelist.net/anime/5114')).toBeNull()
  })

  it('labels each kind from what was queued', () => {
    expect(labelFor('season', { url: SEASON, seasonYear: 'WINTER_2027' })).toBe(
      'Winter 2027 season page',
    )
    expect(labelFor('season', SEASON)).toBe('Winter 2027 season page')
    expect(labelFor('anime', { url: ANIME, title: 'FMA:B' })).toBe('FMA:B')
    expect(labelFor('anime', ANIME)).toBe('Fullmetal Alchemist: Brotherhood')
    expect(
      labelFor('person', {
        url: PERSON,
        familyName: 'Park',
        givenName: 'Romi',
      }),
    ).toBe('Park, Romi')
    expect(
      labelFor('character', {
        url: 'https://myanimelist.net/character/11/Edward_Elric',
        characterName: 'Elric, Edward',
      }),
    ).toBe('Elric, Edward')
    expect(
      labelFor('cast', { url: ANIME, type: 'characters_staff' }, 'FMA:B'),
    ).toBe('FMA:B')
  })

  it('never prints [object Object] for an object-queued item', () => {
    const item = new QueuedItem('anime:5114', 'anime', 'FMA:B', ANIME, {
      url: ANIME,
      seasonYear: 'WINTER_2027',
    })
    expect(`${item}`).toBe(`anime "FMA:B" (${ANIME})`)
    expect(inspect(item)).toBe(`anime "FMA:B" (${ANIME})`)
    expect(`Failed to crawl ${item}`).not.toContain('[object Object]')
  })
})

describe('classifyError', () => {
  it.each([
    ['Timeout hit: 300000', 'timeout'],
    ['Navigation timeout of 30000 ms exceeded', 'timeout'],
    ['Protocol error (Runtime.callFunctionOn): Target closed.', 'session'],
    ['No english or japanese title, should retry', 'parse'],
    [
      "Cannot read properties of undefined (reading 'nextElementSibling')",
      'parse',
    ],
    [
      'QueryFailedError: duplicate key value violates unique constraint',
      'database',
    ],
    ['something else', 'other'],
  ])('%s -> %s', (message, cls) => {
    expect(classifyError(message)).toBe(cls)
  })
})

describe('ItemTracker', () => {
  it('gives queued items stable ids, kinds, labels and no parent at the top', () => {
    const { t, sink } = tracker()
    t.runStarted('seasonal --season WINTER_2027', 2)
    const season = t.enqueue({
      url: SEASON,
      seasonYear: 'WINTER_2027',
    }) as QueuedItem
    expect(season.id).toBe('season:winter_2027')

    const queued = sink.of('item.queued')[0]
    expect(queued).toMatchObject({
      v: 1,
      run: 'scrape-seasonal-1',
      seq: 2,
      id: 'season:winter_2027',
      kind: 'season',
      parent: null,
      label: 'Winter 2027 season page',
      url: SEASON,
      maxAttempts: 4,
      data: { url: SEASON, seasonYear: 'WINTER_2027' },
    })
    expect(sink.events[0]).toMatchObject({
      ev: 'run.started',
      seq: 1,
      workers: 2,
    })
  })

  it('keeps ids unique when the same page is queued twice', () => {
    const { t } = tracker()
    const a = t.enqueue({
      url: 'https://myanimelist.net/character/11/Ed',
      animeId: 'a',
    }) as QueuedItem
    const b = t.enqueue({
      url: 'https://myanimelist.net/character/11/Ed',
      animeId: 'b',
    }) as QueuedItem
    expect(a.id).toBe('character:11')
    expect(b.id).toBe('character:11~2')
  })

  it('records the item a handler was running as the parent of what it queues', async () => {
    const { t, sink } = tracker()
    const season = t.enqueue({
      url: SEASON,
      seasonYear: 'WINTER_2027',
    }) as QueuedItem
    const task = t.wrapTask(async ({ data }: any) => {
      expect(data).toEqual({ url: SEASON, seasonYear: 'WINTER_2027' })
      t.enqueue({ url: ANIME, seasonYear: 'WINTER_2027', title: 'FMA:B' })
    })
    await task({ data: season, worker: { id: 3 } })

    const anime = sink.of('item.queued')[1]
    expect(anime).toMatchObject({
      id: 'anime:5114',
      parent: 'season:winter_2027',
      label: 'FMA:B',
    })
    expect(sink.of('item.started')[0]).toMatchObject({
      id: 'season:winter_2027',
      worker: 3,
      attempt: 1,
    })
    expect(sink.of('item.finished')[0]).toMatchObject({
      id: 'season:winter_2027',
      attempt: 1,
      outcome: 'ok',
      warnings: [],
    })
  })

  it('labels follow-ups with the title the handler learned', async () => {
    const { t, sink } = tracker()
    const anime = t.enqueue(ANIME) as QueuedItem
    await t.wrapTask(async () => {
      labelCurrentItem('Hagane no Renkinjutsushi')
      t.enqueue({ url: ANIME, id: 'uuid', type: 'characters_staff' })
    })({ data: anime, worker: { id: 1 } })
    expect(sink.of('item.queued')[1]).toMatchObject({
      kind: 'cast',
      label: 'Hagane no Renkinjutsushi',
      parent: 'anime:5114',
    })
    expect(sink.of('item.finished')[0]).toMatchObject({
      label: 'Hagane no Renkinjutsushi',
    })
  })

  it('reports an item that logged warnings as partial', async () => {
    const { t, sink } = tracker()
    const anime = t.enqueue(ANIME) as QueuedItem
    await t.wrapTask(async () => {
      noteItemWarning(
        'Page load timed out after 15000ms, continuing with partial data',
      )
    })({ data: anime, worker: { id: 1 } })
    expect(sink.of('item.finished')[0]).toMatchObject({
      outcome: 'partial',
      warnings: [
        'Page load timed out after 15000ms, continuing with partial data',
      ],
    })
  })

  it('queues a voice actor once per run however many cast lists name them', () => {
    const { t, sink } = tracker()
    expect(
      t.enqueue({
        url: PERSON,
        givenName: 'Romi',
        familyName: 'Park',
        type: 'voice_actor',
      }),
    ).toBeInstanceOf(QueuedItem)
    expect(
      t.enqueue({
        url: PERSON + '/',
        givenName: 'Romi',
        familyName: 'Park',
        type: 'voice_actor',
      }),
    ).toBeNull()
    expect(t.enqueue({ url: PERSON, type: 'voice_actor' })).toBeNull()
    expect(t.dedupedCount).toBe(2)
    expect(sink.of('item.queued')).toHaveLength(1)
    // Characters are not deduplicated: each carries the anime it links to.
    expect(
      t.enqueue({
        url: 'https://myanimelist.net/character/11/Ed',
        animeId: 'a',
      }),
    ).not.toBeNull()
    expect(
      t.enqueue({
        url: 'https://myanimelist.net/character/11/Ed',
        animeId: 'b',
      }),
    ).not.toBeNull()
  })

  it('reports a failed attempt, the retry, and the final failure', async () => {
    const { t, sink, logs } = tracker()
    const anime = t.enqueue({
      url: ANIME,
      seasonYear: 'WINTER_2027',
    }) as QueuedItem
    const task = t.wrapTask(async () => {
      throw new Error('No english or japanese title, should retry')
    })

    await expect(task({ data: anime, worker: { id: 1 } })).rejects.toThrow(
      'No english',
    )
    t.onTaskError(
      new Error('No english or japanese title, should retry'),
      anime,
      true,
    )
    await expect(task({ data: anime, worker: { id: 2 } })).rejects.toThrow()
    t.onTaskError(
      new Error('No english or japanese title, should retry'),
      anime,
      false,
    )

    const failed = sink.of('item.failed')
    expect(failed).toEqual([
      expect.objectContaining({
        id: 'anime:5114',
        attempt: 1,
        willRetry: true,
        errorClass: 'parse',
      }),
      expect.objectContaining({
        id: 'anime:5114',
        attempt: 2,
        willRetry: false,
        error: 'No english or japanese title, should retry',
      }),
    ])
    expect(sink.of('item.finished')).toHaveLength(0)
    const lines = logs
      .filter(([, , id]) => id === 'anime:5114')
      .map(([, m]) => m)
      .join('\n')
    expect(lines).toContain(
      'Attempt 1 of 4 failed for anime "Fullmetal Alchemist: Brotherhood"',
    )
    expect(lines).not.toContain('[object Object]')
    expect(t.counts()).toEqual({ known: 1, ok: 0, partial: 0, failed: 1 })
  })

  it('ignores a handler that finishes after the cluster timed it out', async () => {
    const { t, sink } = tracker()
    const anime = t.enqueue(ANIME) as QueuedItem
    let release: () => void = () => undefined
    const slow = t.wrapTask(
      () => new Promise<void>((resolve) => (release = resolve)),
    )
    const running = slow({ data: anime, worker: { id: 1 } })
    t.onTaskError(new Error('Timeout hit: 300000'), anime, true)
    release()
    await running
    expect(sink.of('item.finished')).toHaveLength(0)
    expect(sink.of('item.failed')[0]).toMatchObject({
      errorClass: 'timeout',
      willRetry: true,
    })
  })

  it('passes data through untouched for anything it did not queue', async () => {
    const { t, sink } = tracker()
    const seen: unknown[] = []
    await t.wrapTask(async ({ data }: any) => seen.push(data))({
      data: 'plain',
      worker: { id: 1 },
    })
    expect(seen).toEqual(['plain'])
    expect(sink.events).toHaveLength(0)
  })

  it('ends with a summary of what happened', async () => {
    const { t, sink } = tracker()
    const a = t.enqueue(ANIME) as QueuedItem
    t.enqueue({ url: PERSON, type: 'voice_actor' })
    t.enqueue({ url: PERSON, type: 'voice_actor' })
    await t.wrapTask(async () => undefined)({ data: a, worker: { id: 1 } })
    t.runSummary()
    expect(sink.of('run.summary')[0]).toMatchObject({
      known: 2,
      ok: 1,
      partial: 0,
      failed: 0,
      deduped: 1,
    })
    const seqs = sink.events.map((e) => e.seq)
    expect(seqs).toEqual([...seqs].sort((x, y) => x - y))
  })
})
