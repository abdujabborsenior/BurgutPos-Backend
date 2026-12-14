import {
  Column,
  CreateDateColumn,
  Entity,
  JoinColumn,
  ManyToOne,
  PrimaryColumn,
} from 'typeorm';
import { User } from '../../users/entities/user.entity';

/**
 * A desktop computer that keeps its own copy of the database and works on
 * without the internet. Its number gives it a block of ids and the letter of
 * its order numbers; a number is never given to another computer.
 */
@Entity('sync_devices')
export class SyncDevice {
  @PrimaryColumn({ type: 'int' })
  no: number;

  @Column({ type: 'varchar', length: 120 })
  name: string;

  /** SHA-256 of the token; the token itself is kept by the computer only. */
  @Column({ type: 'varchar', length: 64, select: false })
  tokenHash: string;

  @Column({ type: 'varchar', length: 32, nullable: true })
  platform: string | null;

  @Column({ type: 'varchar', length: 32, nullable: true })
  appVersion: string | null;

  @Column({ type: 'int', nullable: true })
  registeredById: number | null;

  @ManyToOne(() => User, { nullable: true, onDelete: 'SET NULL' })
  @JoinColumn({ name: 'registered_by_id' })
  registeredBy: User | null;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date;

  @Column({ type: 'timestamptz', nullable: true })
  lastSeenAt: Date | null;

  /** How far its copy has come (a `commit_seq`). */
  @Column({ type: 'bigint', nullable: true })
  lastCursor: string | null;

  @Column({ type: 'timestamptz', nullable: true })
  lastMergeAt: Date | null;

  @Column({ type: 'timestamptz', nullable: true })
  revokedAt: Date | null;
}
