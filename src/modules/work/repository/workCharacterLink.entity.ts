import {
  Column,
  CreateDateColumn,
  Entity,
  Generated,
  PrimaryColumn,
  UpdateDateColumn,
} from 'typeorm'

// One appearance of a character in a work -- a manga, light novel, novel.
// The work-side twin of anime_character_anime_link: the character is the same
// anime_character row an anime links to, only the link differs.
@Entity({ name: 'work_character_link' })
export class WorkCharacterLinkEntity {
  @PrimaryColumn({ type: 'uuid' })
  @Generated('uuid')
  id: string

  @Column({ name: 'work_id', nullable: false })
  workID: string

  @Column({ name: 'character_id', nullable: false })
  characterID: string

  @Column({ name: 'character_name', nullable: false })
  characterName: string

  @Column({ name: 'role', nullable: false })
  role: string

  @CreateDateColumn({ name: 'created_at' })
  createdAt: Date

  @UpdateDateColumn({ name: 'updated_at' })
  updatedAt: Date
}
