import { EntityRepository, Repository } from 'typeorm'
import { WorkCharacterLinkEntity } from './workCharacterLink.entity'

@EntityRepository(WorkCharacterLinkEntity)
export class WorkCharacterLinkRepository extends Repository<WorkCharacterLinkEntity> {
  public async findByWorkId(
    workID: string,
  ): Promise<WorkCharacterLinkEntity[]> {
    return await this.find({
      where: { workID },
    })
  }

  public async findOneByWorkAndCharacterId(
    workID: string,
    characterID: string,
  ): Promise<WorkCharacterLinkEntity> {
    return await this.findOne({
      where: { workID, characterID },
    })
  }

  public async upsert(
    data: Partial<WorkCharacterLinkEntity>,
  ): Promise<WorkCharacterLinkEntity> {
    const found: WorkCharacterLinkEntity =
      await this.findOneByWorkAndCharacterId(data.workID, data.characterID)

    if (found) {
      return await this.save({
        ...found,
        ...data,
      })
    }

    return await this.save(data)
  }
}
