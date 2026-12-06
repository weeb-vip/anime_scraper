import {
  Column,
  CreateDateColumn,
  Entity,
  Generated,
  PrimaryColumn,
  UpdateDateColumn,
} from 'typeorm'

// One appearance of a character in an anime. The character is the shared row
// in anime_character; the role belongs here because it is per title.
@Entity({ name: 'anime_character_anime_link' })
export class AnimeCharacterAnimeLinkEntity {
  @PrimaryColumn({ type: 'uuid' })
  @Generated('uuid')
  id: string

  @Column({ name: 'anime_id', nullable: false })
  animeID: string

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
