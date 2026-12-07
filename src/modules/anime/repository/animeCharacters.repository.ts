import { EntityRepository, Repository } from 'typeorm'
import { AnimeCharacterEntity } from './animeCharacters.entity'

@EntityRepository(AnimeCharacterEntity)
export class AnimeCharacterRepository extends Repository<AnimeCharacterEntity> {
  public async findOneById(id: number): Promise<AnimeCharacterEntity> {
    return await this.findOne({
      where: { id },
    })
  }

  public async findOneByAnimeId(
    anime_id: number,
  ): Promise<AnimeCharacterEntity[]> {
    return await this.find({
      where: { animeID: anime_id },
    })
  }

  public async findOneByAnimeIdAndName(
    anime_id: string,
    name: string,
  ): Promise<AnimeCharacterEntity> {
    return await this.findOne({
      where: { animeID: anime_id, name },
    })
  }

  public async upsert(
    data: Partial<AnimeCharacterEntity>,
  ): Promise<AnimeCharacterEntity> {
    const foundAnimeCharacter = await this.findOneByAnimeIdAndName(
      data.animeID,
      data.name,
    )

    if (foundAnimeCharacter) {
      return await this.save({
        ...foundAnimeCharacter,
        ...data,
      })
    }

    return await this.save(data)
  }

  public async findOneByMalCharacterId(
    malCharacterID: number,
  ): Promise<AnimeCharacterEntity> {
    return await this.findOne({
      where: { malCharacterID },
    })
  }

  // Upsert keyed on the MAL character id -- the path for anything that is not
  // the legacy per-anime row, starting with manga.
  //
  // `identity` is written whenever it has a value: name and image are the same
  // on every MAL page the character appears on. `onInsert` only seeds a new
  // row, so a manga page never rewrites the legacy anime_id/role an anime
  // scrape put on an existing character.
  public async upsertByMalCharacterId(
    malCharacterID: number,
    identity: Partial<AnimeCharacterEntity>,
    onInsert: Partial<AnimeCharacterEntity> = {},
  ): Promise<AnimeCharacterEntity> {
    const present: Partial<AnimeCharacterEntity> = omitEmpty(identity)
    const found: AnimeCharacterEntity = await this.findOneByMalCharacterId(malCharacterID)

    if (found) {
      return await this.save({ ...found, ...present, malCharacterID })
    }

    try {
      return await this.save({ ...onInsert, ...present, malCharacterID })
    } catch (error) {
      // Cluster tasks run concurrently, so two pages naming the same
      // character can both miss the read above. The unique index lets one
      // insert through; the loser merges into the winner.
      if (!isUniqueViolation(error)) {
        throw error
      }
      const winner: AnimeCharacterEntity = await this.findOneByMalCharacterId(malCharacterID)

      return await this.save({ ...winner, ...present, malCharacterID })
    }
  }

  // The canonical row for a character the anime scrape has just written as a
  // legacy per-anime row.
  //
  // If a row already holds this MAL id, that is the character -- the legacy row
  // stays as anime-api's per-anime copy, nothing more. Otherwise the legacy row
  // is promoted: it takes the id and becomes the character every later anime
  // and work links to. That is also how existing rows are backfilled, one
  // anime re-scrape at a time.
  public async resolveCanonical(
    legacy: AnimeCharacterEntity,
    malCharacterID: number | null,
  ): Promise<AnimeCharacterEntity> {
    if (!malCharacterID || legacy.malCharacterID === malCharacterID) {
      return legacy
    }

    const existing: AnimeCharacterEntity = await this.findOneByMalCharacterId(malCharacterID)
    if (existing) {
      return existing
    }

    if (legacy.malCharacterID) {
      // The legacy row is already some other character's identity -- two
      // characters sharing a name in one anime, merged by the (anime, name)
      // key. Give this one its own row rather than stealing the id.
      const { id, createdAt, updatedAt, ...fields } = legacy

      return this.upsertByMalCharacterId(malCharacterID, {}, fields)
    }

    try {
      return await this.save({ ...legacy, malCharacterID })
    } catch (error) {
      if (!isUniqueViolation(error)) {
        throw error
      }

      return this.findOneByMalCharacterId(malCharacterID)
    }
  }
}

function omitEmpty<T>(data: Partial<T>): Partial<T> {
  return Object.keys(data || {}).reduce(
    (out: Partial<T>, key: string) =>
      data[key] === null || data[key] === undefined ? out : { ...out, [key]: data[key] },
    {},
  )
}

// postgres unique_violation
export function isUniqueViolation(error: any): boolean {
  return error?.code === '23505' || error?.driverError?.code === '23505'
}
