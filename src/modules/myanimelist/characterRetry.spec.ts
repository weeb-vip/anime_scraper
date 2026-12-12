import { MyanimelistService } from './myanimelist.service'

/*
  Character and voice actor pages used to swallow their own errors: the task
  wrapper caught them and logged a warning, so puppeteer-cluster saw a success,
  never retried, and nothing counted the failure. Now they propagate.
*/

function makeService() {
  const logger = {
    debug: jest.fn(),
    warn: jest.fn(),
    info: jest.fn(),
    error: jest.fn(),
  }
  const queued: Array<{ data: any; fn: (args: any) => Promise<any> }> = []
  const puppeteerService: any = {
    clusterManager: {
      queue: jest.fn(async (data: any, fn: any) => queued.push({ data, fn })),
    },
    getManager() {
      return this.clusterManager
    },
  }
  const animeService: any = {
    upsertAnimeCharacter: jest.fn(async (_id: string, c: any) => ({
      id: 'char-1',
      ...c,
    })),
    upsertAnimeStaff: jest.fn(async (s: any) => ({ id: 'staff-1', ...s })),
    linkCharacterToStaff: jest.fn(async () => undefined),
    linkCharacterToAnime: jest.fn(async () => undefined),
    upsertCharacterByMalId: jest.fn(async () => ({ id: 'char-1' })),
  }
  const scrapeRecordService: any = { recordSuccessfulScrape: jest.fn() }
  const service = new MyanimelistService(
    logger as any,
    puppeteerService,
    {} as any,
    animeService,
    scrapeRecordService,
    {} as any,
  )
  return { service, queued, logger, animeService }
}

function castPage() {
  return {
    isClosed: () => false,
    setDefaultNavigationTimeout: jest.fn(),
    goto: jest.fn(async () => undefined),
    waitForSelector: jest.fn(async () => {
      throw new Error('no selector')
    }),
    evaluate: jest.fn(async () => [
      {
        characterName: 'Elric, Edward',
        role: 'Main',
        image: null,
        characterLink: 'https://myanimelist.net/character/11/Edward_Elric',
        voiceActors: [
          {
            name: 'Park, Romi',
            language: 'Japanese',
            link: 'https://myanimelist.net/people/118/Romi_Park',
            image: null,
          },
        ],
      },
    ]),
  }
}

describe('character and voice actor tasks', () => {
  it('queue tasks that let errors reach the cluster', async () => {
    const { service, queued } = makeService()
    await service.scrapeCharactersAndStaff({
      page: castPage(),
      data: {
        url: 'https://myanimelist.net/anime/5114',
        id: 'anime-1',
        type: 'characters_staff',
      },
    })

    const character = queued.find((q) => q.data.type === 'character')
    const voiceActor = queued.find((q) => q.data.type === 'voice_actor')
    expect(character.data).toMatchObject({
      url: 'https://myanimelist.net/character/11/Edward_Elric',
      animeId: 'anime-1',
    })
    expect(voiceActor.data).toMatchObject({
      url: 'https://myanimelist.net/people/118/Romi_Park',
      type: 'voice_actor',
    })

    jest
      .spyOn(service, 'scrapeVoiceActorDetails')
      .mockRejectedValue(new Error('Navigation timeout of 30000 ms exceeded'))
    await expect(
      voiceActor.fn({ page: { isClosed: () => false }, data: voiceActor.data }),
    ).rejects.toThrow('Navigation timeout')

    jest
      .spyOn(service, 'scrapeCharacterDetails')
      .mockRejectedValue(new Error('boom'))
    await expect(
      character.fn({ page: { isClosed: () => false }, data: character.data }),
    ).rejects.toThrow('boom')
  })

  it('fail when the page closed before they started, so the cluster retries them', async () => {
    const { service, queued } = makeService()
    await service.scrapeCharactersAndStaff({
      page: castPage(),
      data: {
        url: 'https://myanimelist.net/anime/5114',
        id: 'anime-1',
        type: 'characters_staff',
      },
    })
    for (const q of queued) {
      await expect(
        q.fn({ page: { isClosed: () => true }, data: q.data }),
      ).rejects.toThrow('Page closed')
    }
  })

  it('a character page that fails still saves the basic row, then fails the task', async () => {
    const { service, animeService } = makeService()
    animeService.updateCharacterProfile = jest.fn(async () => {
      throw new Error('QueryFailedError: deadlock detected')
    })
    const page = {
      setDefaultNavigationTimeout: jest.fn(),
      goto: jest.fn(async () => undefined),
      waitForSelector: jest.fn(async () => {
        throw new Error('no selector')
      }),
      $eval: jest.fn(),
      evaluate: jest.fn(async () => null),
    }
    await expect(
      service.scrapeCharacterDetails({
        page,
        data: {
          url: 'https://myanimelist.net/character/11/Edward_Elric',
          animeId: 'anime-1',
          characterName: 'Elric, Edward',
          malCharacterId: 11,
        },
      }),
    ).rejects.toThrow('deadlock')
    expect(animeService.upsertAnimeCharacter).toHaveBeenLastCalledWith(
      'anime-1',
      expect.objectContaining({ name: 'Elric, Edward', role: 'Unknown' }),
    )
  })
})
