import { AnimeService } from './anime.service'
import { AnimeCharacterEntity } from './repository/animeCharacters.entity'

/*
  linkCharacterToAnime with the repositories stubbed: the identity rules are
  covered in animeCharacters.repository.spec.ts, so here resolveCanonical is a
  given and what matters is the link it produces.
*/
function service(canonical: Partial<AnimeCharacterEntity>) {
  const characters = {
    resolveCanonical: jest.fn(async () => canonical),
    update: jest.fn(async () => undefined),
  }
  const links = {
    upsert: jest.fn(async (data: any) => data),
    removeLink: jest.fn(async () => undefined),
  }
  const svc = new AnimeService(
    null,
    null,
    characters as any,
    null,
    null,
    null,
    null,
    links as any,
  )

  return { svc, characters, links }
}

const legacy = (id: string): AnimeCharacterEntity =>
  ({
    id,
    animeID: 'anime-1',
    name: 'Alucard',
    role: 'Main',
  } as AnimeCharacterEntity)

describe('AnimeService.linkCharacterToAnime', () => {
  it('links the anime to the shared character with its role', async () => {
    const { svc, links } = service({
      id: 'c1',
      name: 'Alucard',
      malCharacterID: 601,
    })

    const result = await svc.linkCharacterToAnime(
      'anime-1',
      legacy('c1'),
      601,
      'Main',
    )

    expect(result.id).toBe('c1')
    expect(links.upsert).toHaveBeenCalledWith({
      animeID: 'anime-1',
      characterID: 'c1',
      characterName: 'Alucard',
      role: 'Main',
    })
    expect(links.removeLink).not.toHaveBeenCalled()
  })

  it('repoints the seeded link when the character lives on another row', async () => {
    const { svc, links } = service({
      id: 'canonical',
      name: 'Alucard',
      malCharacterID: 601,
    })

    await svc.linkCharacterToAnime('anime-1', legacy('legacy-row'), 601, 'Main')

    expect(links.upsert).toHaveBeenCalledWith(
      expect.objectContaining({ characterID: 'canonical' }),
    )
    expect(links.removeLink).toHaveBeenCalledWith('anime-1', 'legacy-row')
  })
})

describe('AnimeService.updateCharacterProfile', () => {
  it('writes only the fields that have a value', async () => {
    const { svc, characters } = service({})

    await svc.updateCharacterProfile(601, {
      title: 'アーカード',
      summary: null,
    })

    expect(characters.update).toHaveBeenCalledWith(
      { malCharacterID: 601 },
      { title: 'アーカード' },
    )
  })

  it('writes nothing when the page gave nothing', async () => {
    const { svc, characters } = service({})

    await svc.updateCharacterProfile(601, { title: null, summary: undefined })

    expect(characters.update).not.toHaveBeenCalled()
  })
})
