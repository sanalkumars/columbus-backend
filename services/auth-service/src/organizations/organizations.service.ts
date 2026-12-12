import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { randomBytes } from 'node:crypto';
import { EntityManager, Repository } from 'typeorm';
import { Organization, OrganizationStatus } from './organization.entity.js';

@Injectable()
export class OrganizationsService {
  constructor(
    @InjectRepository(Organization) private readonly repo: Repository<Organization>,
  ) {}

  private repoFor(manager?: EntityManager): Repository<Organization> {
    return manager ? manager.getRepository(Organization) : this.repo;
  }

  create(name: string, manager?: EntityManager): Promise<Organization> {
    const repo = this.repoFor(manager);
    return repo.save(repo.create({ name: name.trim(), slug: this.makeSlug(name) }));
  }

  findById(id: string): Promise<Organization | null> {
    return this.repo.findOneBy({ id });
  }

  async setStatus(
    id: string,
    status: OrganizationStatus,
    manager?: EntityManager,
  ): Promise<void> {
    await this.repoFor(manager).update({ id }, { status });
  }

  // "Café Müller & Sons" -> "cafe-muller-sons-3fa91c" (random suffix keeps slugs unique)
  private makeSlug(name: string): string {
    const base =
      name
        .normalize('NFKD')
        .replace(/[\u0300-\u036f]/g, '')
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '')
        .slice(0, 40) || 'org';
    return `${base}-${randomBytes(3).toString('hex')}`;
  }
}