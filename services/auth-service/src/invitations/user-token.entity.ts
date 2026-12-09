import {
  Column, CreateDateColumn, Entity, JoinColumn, ManyToOne, PrimaryGeneratedColumn,
} from 'typeorm';
import { User } from '../users/user.entity.js';

export enum TokenPurpose {
  SetPassword = 'set_password',
  ResetPassword = 'reset_password',
}

@Entity('user_tokens')
export class UserToken {
  @PrimaryGeneratedColumn('uuid') id!: string;

  @Column({ name: 'user_id', type: 'uuid' }) userId!: string;

  @ManyToOne(() => User, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'user_id' })
  user!: User;

  @Column({ name: 'token_hash', type: 'varchar', unique: true }) tokenHash!: string;

  @Column({ type: 'enum', enum: TokenPurpose }) purpose!: TokenPurpose;

  @Column({ name: 'expires_at', type: 'timestamptz' }) expiresAt!: Date;

  @Column({ name: 'used_at', type: 'timestamptz', nullable: true })
  usedAt!: Date | null;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' }) createdAt!: Date;
}