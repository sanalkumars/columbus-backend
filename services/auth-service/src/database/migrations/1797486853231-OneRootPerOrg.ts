import { MigrationInterface, QueryRunner } from "typeorm";

export class OneRootPerOrg1797486853231 implements MigrationInterface {
    name = 'OneRootPerOrg1797486853231'

    public async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`CREATE UNIQUE INDEX "UQ_users_one_root_per_org" ON "users"  ("organization_id") WHERE "is_root" = true`);
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`DROP INDEX "public"."UQ_users_one_root_per_org"`);
    }

}
