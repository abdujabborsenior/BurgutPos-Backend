import { Injectable } from '@nestjs/common';
import {
  defaultReceiptLayout,
  normalizeReceiptLayout,
  RECEIPT_LINES,
  type ReceiptKind,
  type ReceiptLineSpec,
} from '../../common/constants/receipt';
import { inRussian, t } from '../../common/i18n/t';
import type { AuthUser } from '../../common/types/auth-user';
import { ImageStorageService } from '../media/image-storage.service';
import { RealtimeService } from '../realtime/realtime.service';
import type { UpdateSettingsDto } from './dto/settings.dto';
import type { AppSettings } from './entities/app-settings.entity';
import { SettingsRepository } from './repo/settings.repository';
import { AuditAction } from '../audit/audit.actions';
import { AuditService } from '../audit/audit.service';

export type SettingsView = Omit<AppSettings, 'id' | 'updatedById'>;

/** How the log names a changed setting (the log stays in Russian). */
const SETTING_LABELS: Partial<Record<keyof UpdateSettingsDto, string>> = {
  restaurantName: 'название заведения', // i18n-ignore — audit log
  address: 'адрес', // i18n-ignore — audit log
  phone: 'телефон', // i18n-ignore — audit log
  receiptHeader: 'шапка чека', // i18n-ignore — audit log
  receiptFooter: 'подвал чека', // i18n-ignore — audit log
  serviceChargePercent: 'процент обслуживания', // i18n-ignore — audit log
  serviceChargeOrderTypes: 'типы заказов с обслуживанием', // i18n-ignore — audit log
  allowNegativeStock: 'продажа в минус', // i18n-ignore — audit log
  autoPrintKitchenTicket: 'автопечать на кухню', // i18n-ignore — audit log
  autoPrintReceipt: 'автопечать чека', // i18n-ignore — audit log
  orderCheck: 'шаблон «Чек стола»', // i18n-ignore — audit log
  dishCheck: 'шаблон «Чек блюда»', // i18n-ignore — audit log
};

@Injectable()
export class SettingsService {
  constructor(
    private readonly settings: SettingsRepository,
    private readonly images: ImageStorageService,
    private readonly realtime: RealtimeService,
    private readonly audit: AuditService,
  ) {}

  /** The lines each printed document can show, for the editor. */
  receiptLines(): Record<ReceiptKind, ReceiptLineSpec[]> {
    const translate = (lines: ReceiptLineSpec[]) =>
      lines.map((line) => ({
        ...line,
        // i18n-ignore — label and hint are tk() keys (constants/receipt.ts)
        label: t(line.label),
        // i18n-ignore — a tk() key, as above
        hint: line.hint && t(line.hint),
      }));
    return {
      orderCheck: translate(RECEIPT_LINES.orderCheck),
      dishCheck: translate(RECEIPT_LINES.dishCheck),
    };
  }

  async get(): Promise<AppSettings> {
    let row = await this.settings.find();
    if (!row) {
      await this.settings.ensureRow();
      row = await this.settings.find();
    }
    if (!row) throw new Error('Settings row is missing');
    return row;
  }

  async view(): Promise<SettingsView> {
    const settings = await this.get();
    return {
      restaurantName: settings.restaurantName,
      address: settings.address,
      phone: settings.phone,
      logoUrl: settings.logoUrl,
      // Always answered against the catalog, whatever is in the column.
      orderCheck: normalizeReceiptLayout('orderCheck', settings.orderCheck),
      dishCheck: normalizeReceiptLayout('dishCheck', settings.dishCheck),
      receiptHeader: settings.receiptHeader,
      receiptFooter: settings.receiptFooter,
      serviceChargePercent: settings.serviceChargePercent,
      serviceChargeOrderTypes: settings.serviceChargeOrderTypes,
      allowNegativeStock: settings.allowNegativeStock,
      autoPrintKitchenTicket: settings.autoPrintKitchenTicket,
      autoPrintReceipt: settings.autoPrintReceipt,
      updatedAt: settings.updatedAt,
    };
  }

  async update(dto: UpdateSettingsDto, actor: AuthUser): Promise<SettingsView> {
    const before = await this.get();
    const patch: Partial<AppSettings> = { updatedById: actor.id };
    for (const [key, value] of Object.entries(dto) as [
      keyof UpdateSettingsDto,
      unknown,
    ][]) {
      if (value === undefined) continue;
      if (key === 'orderCheck' || key === 'dishCheck') {
        patch[key] = normalizeReceiptLayout(key, value);
        continue;
      }
      (patch as Record<string, unknown>)[key] = value === '' ? null : value;
    }
    await this.settings.update(patch);
    const changed = (Object.keys(dto) as (keyof UpdateSettingsDto)[]).filter(
      (key) =>
        dto[key] !== undefined &&
        JSON.stringify(patch[key]) !== JSON.stringify(before[key]),
    );
    if (changed.length) {
      await this.audit.record(
        actor,
        inRussian(() => ({
          action: AuditAction.SettingsUpdate,
          entityType: 'settings',
          summary: `Изменены настройки: ${changed
            .map((key) => SETTING_LABELS[key] ?? key)
            .join(', ')}`,
        })),
      );
    }
    this.realtime.invalidate(['settings']);
    return this.view();
  }

  /** Replaces the logo; the previous file is removed only after the new one sticks. */
  async setLogo(
    file: Express.Multer.File | undefined,
    actor: AuthUser,
  ): Promise<SettingsView> {
    const current = await this.get();
    const url = await this.images.saveImage(file, 'logo');
    try {
      await this.settings.update({ logoUrl: url, updatedById: actor.id });
    } catch (error) {
      await this.images.remove(url);
      throw error;
    }
    await this.images.remove(current.logoUrl);
    this.realtime.invalidate(['settings']);
    return this.view();
  }

  async removeLogo(actor: AuthUser): Promise<SettingsView> {
    const current = await this.get();
    await this.settings.update({ logoUrl: null, updatedById: actor.id });
    await this.images.remove(current.logoUrl);
    this.realtime.invalidate(['settings']);
    return this.view();
  }

  /** Factory look of one document, for the "reset" button of the editor. */
  defaults(kind: ReceiptKind) {
    return defaultReceiptLayout(kind);
  }

  ensureRow(): Promise<void> {
    return this.settings.ensureRow();
  }
}
