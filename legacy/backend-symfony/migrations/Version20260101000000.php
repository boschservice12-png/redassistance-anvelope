<?php

declare(strict_types=1);

namespace DoctrineMigrations;

use Doctrine\DBAL\Schema\Schema;
use Doctrine\Migrations\AbstractMigration;

/**
 * Schema inițială — Modul Anvelope.
 * tenant · app_user · gum_sets · gum_meta · gum_log
 */
final class Version20260101000000 extends AbstractMigration
{
    public function getDescription(): string
    {
        return 'Schema inițială: tenant, app_user, gum_sets, gum_meta, gum_log (INSERT-only)';
    }

    public function up(Schema $schema): void
    {
        $this->addSql(<<<'SQL'
            CREATE TABLE tenant (
                id UUID NOT NULL,
                name VARCHAR(160) NOT NULL,
                phone VARCHAR(32) DEFAULT NULL,
                created_at TIMESTAMP(0) WITH TIME ZONE NOT NULL,
                PRIMARY KEY(id)
            )
        SQL);

        $this->addSql(<<<'SQL'
            CREATE TABLE app_user (
                id UUID NOT NULL,
                tenant_id UUID NOT NULL,
                username VARCHAR(180) NOT NULL,
                password VARCHAR(255) NOT NULL,
                roles JSON NOT NULL,
                PRIMARY KEY(id)
            )
        SQL);
        $this->addSql('CREATE UNIQUE INDEX uniq_username ON app_user (username)');
        $this->addSql('CREATE INDEX idx_user_tenant ON app_user (tenant_id)');
        $this->addSql('ALTER TABLE app_user ADD CONSTRAINT fk_user_tenant FOREIGN KEY (tenant_id) REFERENCES tenant (id)');

        $this->addSql(<<<'SQL'
            CREATE TABLE gum_sets (
                id VARCHAR(64) NOT NULL,
                tenant_id UUID NOT NULL,
                plate VARCHAR(16) DEFAULT NULL,
                status VARCHAR(16) DEFAULT NULL,
                data JSON NOT NULL,
                updated_at TIMESTAMP(0) WITH TIME ZONE NOT NULL,
                PRIMARY KEY(id)
            )
        SQL);
        $this->addSql('CREATE INDEX idx_tenant_plate ON gum_sets (tenant_id, plate)');
        $this->addSql('ALTER TABLE gum_sets ADD CONSTRAINT fk_sets_tenant FOREIGN KEY (tenant_id) REFERENCES tenant (id)');

        $this->addSql(<<<'SQL'
            CREATE TABLE gum_meta (
                id VARCHAR(32) NOT NULL,
                tenant_id UUID NOT NULL,
                data JSON NOT NULL,
                updated_at TIMESTAMP(0) WITH TIME ZONE NOT NULL,
                PRIMARY KEY(id, tenant_id)
            )
        SQL);
        $this->addSql('ALTER TABLE gum_meta ADD CONSTRAINT fk_meta_tenant FOREIGN KEY (tenant_id) REFERENCES tenant (id)');

        // INSERT-only: nu creăm niciodată trigger de UPDATE/DELETE; app-ul nu le expune.
        $this->addSql(<<<'SQL'
            CREATE TABLE gum_log (
                id BIGSERIAL NOT NULL,
                tenant_id UUID NOT NULL,
                set_id VARCHAR(64) NOT NULL,
                ev VARCHAR(40) NOT NULL,
                by_user VARCHAR(120) NOT NULL,
                role VARCHAR(40) NOT NULL,
                detail TEXT DEFAULT NULL,
                flag VARCHAR(40) DEFAULT NULL,
                created_at TIMESTAMP(0) WITH TIME ZONE NOT NULL,
                PRIMARY KEY(id)
            )
        SQL);
        $this->addSql('CREATE INDEX idx_log_set ON gum_log (tenant_id, set_id)');
        $this->addSql('ALTER TABLE gum_log ADD CONSTRAINT fk_log_tenant FOREIGN KEY (tenant_id) REFERENCES tenant (id)');
    }

    public function down(Schema $schema): void
    {
        $this->addSql('DROP TABLE gum_log');
        $this->addSql('DROP TABLE gum_meta');
        $this->addSql('DROP TABLE gum_sets');
        $this->addSql('DROP TABLE app_user');
        $this->addSql('DROP TABLE tenant');
    }
}
