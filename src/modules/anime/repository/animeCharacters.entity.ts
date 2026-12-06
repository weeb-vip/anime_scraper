import { Column, CreateDateColumn, Entity, Generated, PrimaryColumn, UpdateDateColumn } from 'typeorm'

@Entity({ name: 'anime_character' })
export class AnimeCharacterEntity {
  @PrimaryColumn({ type: 'uuid' })
  @Generated('uuid')
  id: string

  // The stable identity: MAL's /character/<id>. One row per character across
  // every anime and work it appears in; the appearances are the link tables.
  @Column({ name: 'mal_character_id', nullable: true, type: 'int' })
  malCharacterID: number

  // Legacy. The anime this row was first scraped for, kept so anime-api and
  // character-staff-sync keep working. Null on characters first seen in a
  // manga. The per-title fact is anime_character_anime_link.
  @Column({ name: 'anime_id', nullable: true })
  animeID: string

  @Column({ name: 'name', nullable: false })
  name: string

  @Column({ name: 'image', nullable: true })
  image: string

  // Legacy, like anime_id: the role in that one anime. The per-title role is
  // on the link tables.
  @Column({ name: 'role', nullable: false })
  role: string

  @Column({ name: 'birthday', nullable: true })
  birthday: string

  @Column({ name: 'zodiac', nullable: true })
  zodiac: string

  @Column({ name: 'gender', nullable: true })
  gender: string

  @Column({ name: 'race', nullable: true })
  race: string

  @Column({ name: 'height', nullable: true })
  height: string

  @Column({ name: 'weight', nullable: true })
  weight: string

  @Column({ name: 'title', nullable: true })
  title: string

  @Column({ name: 'martial_status', nullable: true })
  martial_status: string

  @Column({ name: 'summary', nullable: true })
  summary: string

  @CreateDateColumn({ name: 'created_at' })
  createdAt: Date

  @UpdateDateColumn({ name: 'updated_at' })
  updatedAt: Date
}
