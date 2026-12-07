import { MigrationInterface, QueryRunner } from "typeorm";

/**
 * Gives a character one identity across every title it appears in.
 *
 * Until now a character was a per-anime row: anime_character carries anime_id
 * and role, and the scraper keys it on (anime_id, name). Alucard in Hellsing
 * and Alucard in Hellsing Ultimate are two rows, and a manga has nothing to
 * point at at all. But it is one character -- only the appearance differs.
 *
 * So:
 *
 *   anime_character.mal_character_id   the identity. MAL's /character/<id>,
 *                                      unique, the same id on anime and manga
 *                                      pages. Nullable: existing rows get it
 *                                      when their anime's characters are next
 *                                      scraped -- the id was never stored, so
 *                                      it cannot be derived here.
 *
 *   anime_character_anime_link         anime  <-> character, with the role
 *   work_character_link                work   <-> character, with the role
 *
 * Role lives on the link because it is a fact about the appearance: a
 * character can be Main in the manga and Supporting in a spin-off anime.
 *
 * anime_character.anime_id and .role stay, still written by the anime scrape,
 * so anime-api and character-staff-sync keep working unchanged. They are the
 * legacy path; the links are the path forward. anime_id becomes nullable
 * because a character first seen in a manga has no anime -- downstream copies
 * a null as '', which no anime-scoped query matches.
 *
 * Ids are varchar, not uuid, to match anime_character.anime_id and
 * anime_character_staff_link -- the conventions the sync services already
 * read. No foreign keys, for the reason given on work: scrape order is not
 * dependency order, and CDC makes no ordering promise across tables.
 */
export class CharacterIdentityAndTitleLinks1787788800000 implements MigrationInterface {
    name = 'CharacterIdentityAndTitleLinks1787788800000'

    public async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TABLE "anime_character" ADD "mal_character_id" integer`);
        // Nullable and unique coexist in postgres: rows not yet re-scraped do
        // not collide with each other.
        await queryRunner.query(`CREATE UNIQUE INDEX "IDX_anime_character_mal_character_id" ON "anime_character" ("mal_character_id")`);
        await queryRunner.query(`ALTER TABLE "anime_character" ALTER COLUMN "anime_id" DROP NOT NULL`);

        await queryRunner.query(`
            CREATE TABLE "anime_character_anime_link" (
                "id" uuid NOT NULL DEFAULT uuid_generate_v4(),
                "anime_id" character varying NOT NULL,
                "character_id" character varying NOT NULL,
                "character_name" character varying NOT NULL,
                "role" character varying NOT NULL,
                "created_at" TIMESTAMP NOT NULL DEFAULT now(),
                "updated_at" TIMESTAMP NOT NULL DEFAULT now(),
                CONSTRAINT "PK_anime_character_anime_link_id" PRIMARY KEY ("id")
            )
        `);
        await queryRunner.query(`CREATE UNIQUE INDEX "IDX_anime_character_anime_link_anime_character" ON "anime_character_anime_link" ("anime_id", "character_id")`);
        await queryRunner.query(`CREATE INDEX "IDX_anime_character_anime_link_character" ON "anime_character_anime_link" ("character_id")`);

        await queryRunner.query(`
            CREATE TABLE "work_character_link" (
                "id" uuid NOT NULL DEFAULT uuid_generate_v4(),
                "work_id" character varying NOT NULL,
                "character_id" character varying NOT NULL,
                "character_name" character varying NOT NULL,
                "role" character varying NOT NULL,
                "created_at" TIMESTAMP NOT NULL DEFAULT now(),
                "updated_at" TIMESTAMP NOT NULL DEFAULT now(),
                CONSTRAINT "PK_work_character_link_id" PRIMARY KEY ("id")
            )
        `);
        await queryRunner.query(`CREATE UNIQUE INDEX "IDX_work_character_link_work_character" ON "work_character_link" ("work_id", "character_id")`);
        await queryRunner.query(`CREATE INDEX "IDX_work_character_link_character" ON "work_character_link" ("character_id")`);

        // Every existing per-anime row is already an appearance, so the anime
        // links can be filled now. Each points at its own row; when that anime
        // is re-scraped and the character resolves to a canonical row
        // elsewhere, the scraper repoints the link.
        await queryRunner.query(`
            INSERT INTO "anime_character_anime_link" ("anime_id", "character_id", "character_name", "role")
            SELECT "anime_id", "id"::text, "name", "role"
            FROM "anime_character"
            WHERE "anime_id" IS NOT NULL AND "anime_id" <> ''
            ON CONFLICT DO NOTHING
        `);
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`DROP INDEX "IDX_work_character_link_character"`);
        await queryRunner.query(`DROP INDEX "IDX_work_character_link_work_character"`);
        await queryRunner.query(`DROP TABLE "work_character_link"`);
        await queryRunner.query(`DROP INDEX "IDX_anime_character_anime_link_character"`);
        await queryRunner.query(`DROP INDEX "IDX_anime_character_anime_link_anime_character"`);
        await queryRunner.query(`DROP TABLE "anime_character_anime_link"`);
        // Characters only ever seen in a manga have no anime and cannot satisfy
        // NOT NULL again; they go with the links that gave them meaning.
        await queryRunner.query(`DELETE FROM "anime_character" WHERE "anime_id" IS NULL`);
        await queryRunner.query(`ALTER TABLE "anime_character" ALTER COLUMN "anime_id" SET NOT NULL`);
        await queryRunner.query(`DROP INDEX "IDX_anime_character_mal_character_id"`);
        await queryRunner.query(`ALTER TABLE "anime_character" DROP COLUMN "mal_character_id"`);
    }
}
