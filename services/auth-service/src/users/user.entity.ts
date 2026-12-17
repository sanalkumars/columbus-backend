import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
} from 'typeorm';
import { Organization } from '../organizations/organization.entity.js';

export enum Role {
  Admin = 'admin',
  Manager = 'manager',
  Hr = 'hr',
  Employee = 'employee',
}

export enum UserStatus {
  Invited = 'invited',
  Active = 'active',
  Deactivated = 'deactivated',
}

@Index('UQ_users_one_root_per_org', ['organizationId'], {
  unique: true,
  where: '"is_root" = true',
})
@Entity('users')
export class User {
  @PrimaryGeneratedColumn('uuid') id!: string;

  @Index()
  @Column({ name: 'organization_id', type: 'uuid' })
  organizationId!: string;

  @ManyToOne(() => Organization, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'organization_id' })
  organization!: Organization;

  @Column({ type: 'varchar', unique: true }) email!: string; // always stored lowercase

  @Column({ type: 'varchar', unique: true, nullable: true })
  username!: string | null; // optional, lowercase, globally unique

  @Column({ type: 'varchar', name: 'full_name' }) fullName!: string;

  // select:false keeps the hash out of normal queries; the login query adds it explicitly
  @Column({
    name: 'password_hash',
    type: 'varchar',
    nullable: true,
    select: false,
  })
  passwordHash!: string | null;

  @Column({ type: 'enum', enum: Role, default: Role.Employee }) role!: Role;

  @Column({ type: 'enum', enum: UserStatus, default: UserStatus.Invited })
  status!: UserStatus;

  @Column({ name: 'is_root', type: 'boolean', default: false })
  isRoot!: boolean;
  
  @Column({ name: 'email_verified_at', type: 'timestamptz', nullable: true })
  emailVerifiedAt!: Date | null;

  @Column({ name: 'invited_by', type: 'uuid', nullable: true })
  invitedBy!: string | null;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt!: Date;
}
