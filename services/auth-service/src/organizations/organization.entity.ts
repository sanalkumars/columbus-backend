import { Column, CreateDateColumn, Entity, PrimaryGeneratedColumn } from 'typeorm';

export enum OrganizationStatus {
  PendingVerification = 'pending_verification',
  Active = 'active',
  Suspended = 'suspended',
}

@Entity('organizations')
export class Organization {
  @PrimaryGeneratedColumn('uuid') id!: string;

  @Column({ type:'varchar'}) name!: string;

  @Column({ unique: true , type:'varchar' }) slug!: string;

  @Column({
    type: 'enum',
    enum: OrganizationStatus,
    default: OrganizationStatus.PendingVerification,
  })
  status!: OrganizationStatus;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' }) createdAt!: Date;
}