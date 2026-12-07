import { AnimeCharacterRepository } from './animeCharacters.repository'
import { AnimeCharacterEntity } from './animeCharacters.entity'

/*
  An AnimeCharacterRepository over an in-memory table. findOne and save are
  the only calls the identity logic makes; save enforces the unique index on
  mal_character_id the way postgres does, so the race paths are exercised.
*/
function memoryRepository(seed: Partial<AnimeCharacterEntity>[] = []) {
  const rows: AnimeCharacterEntity[] = seed.map(
    (r) => ({ ...r } as AnimeCharacterEntity),
  )
  let nextId = rows.length + 1
  const repo = new AnimeCharacterRepository()

  const matches = (
    row: AnimeCharacterEntity,
    where: Record<string, unknown>,
  ): boolean => Object.keys(where).every((k) => row[k] === where[k])

  jest
    .spyOn(repo, 'findOne')
    .mockImplementation(async (opts: any) =>
      rows.find((r) => matches(r, opts.where)),
    )
  jest.spyOn(repo, 'save').mockImplementation(async (data: any) => {
    if (
      data.malCharacterID &&
      rows.some(
        (r) => r.malCharacterID === data.malCharacterID && r.id !== data.id,
      )
    ) {
      throw Object.assign(new Error('duplicate key'), { code: '23505' })
    }
    const existing = data.id ? rows.find((r) => r.id === data.id) : null
    if (existing) {
      Object.assign(existing, data)
      return existing
    }
    const row = { ...data, id: `c${nextId++}` }
    rows.push(row)
    return row
  })

  return { repo, rows }
}

describe('AnimeCharacterRepository.upsertByMalCharacterId', () => {
  it('reuses the row an anime scrape already gave this MAL id', async () => {
    const { repo, rows } = memoryRepository([
      {
        id: 'c1',
        animeID: 'hellsing-anime',
        name: 'Alucard',
        role: 'Main',
        malCharacterID: 601,
        title: 'アーカード',
      },
    ])

    const saved = await repo.upsertByMalCharacterId(
      601,
      { name: 'Alucard', image: 'img.jpg' },
      { animeID: null, role: 'Supporting' },
    )

    expect(rows).toHaveLength(1)
    expect(saved.id).toBe('c1')
    expect(saved.image).toBe('img.jpg')
    // A manga must not rewrite the legacy columns an anime scrape owns.
    expect(saved.animeID).toBe('hellsing-anime')
    expect(saved.role).toBe('Main')
    expect(saved.title).toBe('アーカード')
  })

  it('creates the character when no title has named it yet', async () => {
    const { repo, rows } = memoryRepository()

    const saved = await repo.upsertByMalCharacterId(
      624,
      { name: 'Victoria, Seras', image: null },
      { animeID: null, role: 'Main' },
    )

    expect(rows).toHaveLength(1)
    expect(saved).toMatchObject({
      malCharacterID: 624,
      name: 'Victoria, Seras',
      animeID: null,
      role: 'Main',
    })
  })

  it('does not blank fields with empty values from the page', async () => {
    const { repo } = memoryRepository([
      {
        id: 'c1',
        name: 'Alucard',
        role: 'Main',
        malCharacterID: 601,
        image: 'keep.jpg',
      },
    ])

    const saved = await repo.upsertByMalCharacterId(601, {
      name: 'Alucard',
      image: null,
    })

    expect(saved.image).toBe('keep.jpg')
  })

  it('merges into the winner when a concurrent task inserted first', async () => {
    const { repo, rows } = memoryRepository()
    const findOne = repo.findOne as jest.Mock
    // The first lookup misses, as it would while another task is mid-insert.
    findOne.mockImplementationOnce(async () => undefined)
    rows.push({
      id: 'winner',
      name: 'Alucard',
      role: 'Main',
      malCharacterID: 601,
    } as AnimeCharacterEntity)

    const saved = await repo.upsertByMalCharacterId(
      601,
      { name: 'Alucard' },
      { role: 'Main' },
    )

    expect(saved.id).toBe('winner')
    expect(rows).toHaveLength(1)
  })
})

describe('AnimeCharacterRepository.resolveCanonical', () => {
  it("promotes the legacy row on a character's first sighting", async () => {
    const { repo, rows } = memoryRepository([
      { id: 'c1', animeID: 'hellsing', name: 'Alucard', role: 'Main' },
    ])

    const canonical = await repo.resolveCanonical(rows[0], 601)

    expect(canonical.id).toBe('c1')
    expect(rows[0].malCharacterID).toBe(601)
  })

  it('returns the existing character for a second anime, leaving its legacy row alone', async () => {
    const { repo, rows } = memoryRepository([
      {
        id: 'c1',
        animeID: 'hellsing',
        name: 'Alucard',
        role: 'Main',
        malCharacterID: 601,
      },
      { id: 'c2', animeID: 'hellsing-ultimate', name: 'Alucard', role: 'Main' },
    ])

    const canonical = await repo.resolveCanonical(rows[1], 601)

    expect(canonical.id).toBe('c1')
    expect(rows[1].malCharacterID).toBeUndefined()
  })

  it('keeps a legacy row without a MAL id as it is', async () => {
    const { repo, rows } = memoryRepository([
      { id: 'c1', animeID: 'a', name: 'X', role: 'Main' },
    ])

    expect((await repo.resolveCanonical(rows[0], null)).id).toBe('c1')
    expect(repo.save).not.toHaveBeenCalled()
  })

  it("gives a second character its own row instead of stealing another's id", async () => {
    const { repo, rows } = memoryRepository([
      {
        id: 'c1',
        animeID: 'a',
        name: 'Doc',
        role: 'Supporting',
        malCharacterID: 623,
      },
    ])

    const canonical = await repo.resolveCanonical(rows[0], 9999)

    expect(canonical.id).not.toBe('c1')
    expect(canonical.malCharacterID).toBe(9999)
    expect(rows[0].malCharacterID).toBe(623)
  })

  it('falls back to the winner when another task promoted first', async () => {
    const { repo, rows } = memoryRepository([
      { id: 'c1', animeID: 'hellsing', name: 'Alucard', role: 'Main' },
      { id: 'c2', animeID: 'hellsing-ultimate', name: 'Alucard', role: 'Main' },
    ])
    const findOne = repo.findOne as jest.Mock
    findOne.mockImplementationOnce(async () => undefined)
    rows[0].malCharacterID = 601

    const canonical = await repo.resolveCanonical(rows[1], 601)

    expect(canonical.id).toBe('c1')
    expect(rows[1].malCharacterID).toBeUndefined()
  })
})
