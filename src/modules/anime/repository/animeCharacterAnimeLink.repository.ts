import { EntityRepository, Repository } from 'typeorm'
import { AnimeCharacterAnimeLinkEntity } from './animeCharacterAnimeLink.entity'

@EntityRepository(AnimeCharacterAnimeLinkEntity)
export class AnimeCharacterAnimeLinkRepository extends Repository<AnimeCharacterAnimeLinkEntity> {
  public async findByAnimeId(
    animeID: string,
  ): Promise<AnimeCharacterAnimeLinkEntity[]> {
    return await this.find({
      where: { animeID },
    })
  }

  public async findOneByAnimeAndCharacterId(
    animeID: string,
    characterID: string,
  ): Promise<AnimeCharacterAnimeLinkEntity> {
    return await this.findOne({
      where: { animeID, characterID },
    })
  }

  public async upsert(
    data: Partial<AnimeCharacterAnimeLinkEntity>,
  ): Promise<AnimeCharacterAnimeLinkEntity> {
    const found: AnimeCharacterAnimeLinkEntity =
      await this.findOneByAnimeAndCharacterId(data.animeID, data.characterID)

    if (found) {
      return await this.save({
        ...found,
        ...data,
      })
    }

    return await this.save(data)
  }

  // Drops the link to a legacy per-anime row once the anime links to the
  // canonical character instead, so the character is not listed twice.
  public async removeLink(animeID: string, characterID: string): Promise<void> {
    await this.delete({ animeID, characterID })
  }
}
