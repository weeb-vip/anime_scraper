import { MyanimelistService } from './myanimelist.service'
import { MangaCharacter } from './mangaCharacters'

/*
  saveMangaCharacters with the services stubbed: every character is upserted by
  MAL id into the shared table and linked to the work with its role.
*/
const ALUCARD: MangaCharacter = {
  malCharacterId: 601,
  name: 'Alucard',
  url: 'https://myanimelist.net/character/601/Alucard',
  image: 'alucard.jpg',
  role: 'Main',
}
const PIP: MangaCharacter = {
  malCharacterId: 612,
  name: 'Bernadotte, Pip',
  url: 'https://myanimelist.net/character/612/Pip_Bernadotte',
  image: null,
  role: 'Supporting',
}

function service(existing: Record<number, any>) {
  const logger = {
    debug: jest.fn(),
    warn: jest.fn(),
    info: jest.fn(),
    error: jest.fn(),
  }
  const animeService = {
    upsertCharacterByMalId: jest.fn(
      async (malId: number, identity: any) =>
        existing[malId] || {
          id: `new-${malId}`,
          ...identity,
          title: null,
          summary: null,
        },
    ),
  }
  const workService = { linkCharacter: jest.fn(async () => ({})) }
  const svc = new MyanimelistService(
    logger as any,
    null,
    null,
    animeService as any,
    null,
    workService as any,
  )

  return { svc, animeService, workService, logger }
}

describe('MyanimelistService.saveMangaCharacters', () => {
  it('upserts by MAL id without touching legacy columns on existing rows, and links the work', async () => {
    const { svc, animeService, workService } = service({})

    await svc.saveMangaCharacters('work-267', [ALUCARD, PIP])

    expect(animeService.upsertCharacterByMalId).toHaveBeenCalledWith(
      601,
      { name: 'Alucard', image: 'alucard.jpg' },
      { animeID: null, role: 'Main' },
    )
    expect(workService.linkCharacter).toHaveBeenCalledWith(
      'work-267',
      'new-601',
      'Alucard',
      'Main',
    )
    expect(workService.linkCharacter).toHaveBeenCalledWith(
      'work-267',
      'new-612',
      'Bernadotte, Pip',
      'Supporting',
    )
  })

  it('links to the row an anime already created, and skips its profile', async () => {
    const { svc, workService } = service({
      601: {
        id: 'from-anime',
        name: 'Alucard',
        title: 'アーカード',
        summary: 'A vampire.',
      },
    })

    const needProfile = await svc.saveMangaCharacters('work-267', [
      ALUCARD,
      PIP,
    ])

    expect(workService.linkCharacter).toHaveBeenCalledWith(
      'work-267',
      'from-anime',
      'Alucard',
      'Main',
    )
    expect(needProfile.map((c) => c.malCharacterId)).toEqual([612])
  })

  it('carries on past a character that fails to save', async () => {
    const { svc, animeService, workService, logger } = service({})
    animeService.upsertCharacterByMalId.mockRejectedValueOnce(
      new Error('db down'),
    )

    await svc.saveMangaCharacters('work-267', [ALUCARD, PIP])

    expect(logger.warn).toHaveBeenCalled()
    expect(workService.linkCharacter).toHaveBeenCalledTimes(1)
  })
})
