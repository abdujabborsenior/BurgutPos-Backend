import { Injectable } from '@nestjs/common';
import { DataSource, IsNull } from 'typeorm';
import { BaseRepository } from '../../../database/base.repository';
import { SyncDevice } from '../entities/sync-device.entity';

@Injectable()
export class SyncDevicesRepository extends BaseRepository<SyncDevice> {
  constructor(dataSource: DataSource) {
    super(dataSource, SyncDevice);
  }

  list(): Promise<SyncDevice[]> {
    return this.repo
      .createQueryBuilder('d')
      .leftJoin('d.registeredBy', 'u')
      .addSelect(['u.id', 'u.fullName'])
      .orderBy('d.no', 'ASC')
      .getMany();
  }

  find(no: number): Promise<SyncDevice | null> {
    return this.repo.findOne({ where: { no } });
  }

  exists(no: number): Promise<boolean> {
    return this.repo.exists({ where: { no } });
  }

  findLive(no: number): Promise<SyncDevice | null> {
    return this.repo
      .createQueryBuilder('d')
      .addSelect('d.tokenHash')
      .where('d.no = :no AND d.revokedAt IS NULL', { no })
      .getOne();
  }

  /**
   * A new number, or the computer's own one again with a new token (under the
   * name it was given here). Numbers are never given to another computer: the
   * rows it made keep its ids.
   */
  async register(
    previousNo: number | null,
    data: Pick<
      SyncDevice,
      'name' | 'tokenHash' | 'platform' | 'appVersion' | 'registeredById'
    >,
  ): Promise<number> {
    const [row] = await this.query<{ no: number }>(
      `INSERT INTO sync_devices (no, name, token_hash, platform, app_version, registered_by_id)
       SELECT COALESCE($6::int, (SELECT MAX(no) FROM sync_devices) + 1, 1), $1, $2, $3, $4, $5
       ON CONFLICT (no) DO UPDATE
          SET token_hash = excluded.token_hash,
              platform = excluded.platform, app_version = excluded.app_version,
              registered_by_id = excluded.registered_by_id, revoked_at = NULL
       RETURNING no`,
      [
        data.name,
        data.tokenHash,
        data.platform,
        data.appVersion,
        data.registeredById,
        previousNo,
      ],
    );
    return row.no;
  }

  async seen(no: number, cursor: string | null): Promise<void> {
    await this.query(
      `UPDATE sync_devices SET last_seen_at = now(), last_cursor = COALESCE($2, last_cursor) WHERE no = $1`,
      [no, cursor],
    );
  }

  async update(
    no: number,
    patch: Partial<Pick<SyncDevice, 'name' | 'appVersion' | 'lastMergeAt'>>,
  ): Promise<void> {
    await this.repo.update({ no }, patch);
  }

  async revoke(no: number): Promise<boolean> {
    const result = await this.repo.update(
      { no, revokedAt: IsNull() },
      { revokedAt: new Date() },
    );
    return (result.affected ?? 0) > 0;
  }
}
