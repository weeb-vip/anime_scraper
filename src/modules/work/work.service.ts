import { Injectable } from '@nestjs/common'
import { InjectRepository } from '@nestjs/typeorm'
import { IWork, WORK_TYPE } from './repository/interface'
import { WorkRepository } from './repository/work.repository'
import { Work } from './repository/work.entity'
import { WorkCharacterLinkRepository } from './repository/workCharacterLink.repository'
import { WorkCharacterLinkEntity } from './repository/workCharacterLink.entity'

@Injectable()
export class WorkService {
  constructor(
    @InjectRepository(WorkRepository)
    private readonly workRepository: WorkRepository,
    @InjectRepository(WorkCharacterLinkRepository)
    private readonly workCharacterLinkRepository: WorkCharacterLinkRepository,
  ) {}

  /**
   * Records that a character appears in this work, with its role there. The
   * character is the shared anime_character row -- the same one an anime
   * adaptation links to.
   */
  linkCharacter(
    workID: string,
    characterID: string,
    characterName: string,
    role: string,
  ): Promise<WorkCharacterLinkEntity> {
    return this.workCharacterLinkRepository.upsert({
      workID,
      characterID,
      characterName,
      role: role || 'Unknown',
    })
  }

  upsertWork(work: Partial<Work>): Promise<IWork> {
    return this.workRepository.upsert(work)
  }

  findByMalId(malId: number): Promise<IWork> {
    return this.workRepository.findOneByMalId(malId)
  }

  findById(id: string): Promise<IWork> {
    return this.workRepository.findOneById(id)
  }

  findAllByType(type: WORK_TYPE): Promise<IWork[]> {
    return this.workRepository.findAllByType(type)
  }
}
