import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  ServiceUnavailableException,
} from '@nestjs/common';
import { createConnection } from 'node:net';
import sharp from 'sharp';
import { PrinterConnection } from '../../common/constants/enums';
import { t } from '../../common/i18n/t';
import { PAPER_DOTS, rasterJob, toRaster, type RasterPage } from './escpos';
import { PrintersService } from './printers.service';

/** Most pages one request may carry (a long kitchen order is a handful). */
export const PRINT_MAX_PAGES = 20;
/** Largest page picture accepted, bytes. */
export const PRINT_MAX_PAGE_BYTES = 4 * 1024 * 1024;

/** A printer that does not answer within this time is reported as offline. */
const CONNECT_TIMEOUT_MS = 4000;
/** Sending a long job must still finish in a sane time. */
const SEND_TIMEOUT_MS = 20000;

/**
 * Sends paper to network (LAN) printers straight from the server: the pages
 * come as pictures drawn by the browser, go out as ESC/POS raster on port
 * 9100. A USB printer is attached to a terminal, so it keeps printing through
 * that terminal's browser — the server cannot reach it.
 */
@Injectable()
export class PrintingService {
  private readonly logger = new Logger(PrintingService.name);
  /** One job at a time per printer: a printer serves one connection. */
  private readonly queues = new Map<number, Promise<unknown>>();

  constructor(private readonly printers: PrintersService) {}

  async printImages(
    printerId: number,
    files: Express.Multer.File[],
  ): Promise<{ printer: string; pages: number }> {
    const printer = await this.printers.getById(printerId);
    if (!printer.isActive) {
      throw new ConflictException(
        t('Принтер «{name}» находится в архиве', { name: printer.name }),
      );
    }
    if (printer.connection === PrinterConnection.Usb || !printer.host) {
      throw new ConflictException(
        t('«{name}» подключён по USB — он печатает через браузер терминала', {
          name: printer.name,
        }),
      );
    }
    if (!files.length) {
      throw new BadRequestException(t('Нет страниц для печати'));
    }
    if (files.some((file) => file.mimetype !== 'image/png')) {
      throw new BadRequestException(
        t('Страницы печати принимаются в формате PNG'),
      );
    }

    const pages = await Promise.all(
      files.map((file) => this.rasterize(file.buffer)),
    );
    const host = printer.host;
    const port = printer.port ?? 9100;
    await this.enqueue(printer.id, () =>
      this.send(host, port, rasterJob(pages), printer.name),
    );
    return { printer: printer.name, pages: pages.length };
  }

  /** A page picture → black and white dots exactly as wide as the paper. */
  private async rasterize(png: Buffer): Promise<RasterPage> {
    try {
      const { data, info } = await sharp(png)
        .flatten({ background: '#ffffff' })
        .resize({ width: PAPER_DOTS })
        .greyscale()
        .raw()
        .toBuffer({ resolveWithObject: true });
      return toRaster(data, info.width, info.height, info.channels);
    } catch {
      throw new BadRequestException(t('Не удалось прочитать страницу печати'));
    }
  }

  private enqueue<T>(printerId: number, job: () => Promise<T>): Promise<T> {
    const previous = this.queues.get(printerId) ?? Promise.resolve();
    const next = previous.catch(() => undefined).then(job);
    this.queues.set(printerId, next);
    void next
      .catch(() => undefined)
      .finally(() => {
        if (this.queues.get(printerId) === next) this.queues.delete(printerId);
      });
    return next;
  }

  /** Opens port 9100, writes the job and waits until it is handed over. */
  private send(
    host: string,
    port: number,
    payload: Buffer,
    name: string,
  ): Promise<void> {
    return new Promise((resolve, reject) => {
      let settled = false;
      const socket = createConnection({ host, port });
      const where = { name, address: `${host}:${port}` };
      /** `log` goes to the server log (Russian), `message` to the person. */
      const finish = (failure?: { log: string; message: string }) => {
        if (settled) return;
        settled = true;
        socket.destroy();
        if (!failure) return resolve();
        this.logger.warn(
          `Печать на «${name}» (${where.address}): ${failure.log}`,
        );
        const hint = t('Проверьте, что он включён и подключён к сети.');
        reject(new ServiceUnavailableException(`${failure.message} ${hint}`));
      };
      socket.setTimeout(CONNECT_TIMEOUT_MS, () =>
        finish({
          log: 'не отвечает', // i18n-ignore — server log
          message: t('Принтер «{name}» ({address}) не отвечает.', where),
        }),
      );
      socket.on('error', (error: NodeJS.ErrnoException) => {
        const code = error.code ?? error.message;
        finish(
          error.code === 'ECONNREFUSED'
            ? {
                log: 'отклонил подключение', // i18n-ignore — server log
                message: t(
                  'Принтер «{name}» ({address}) отклонил подключение.',
                  where,
                ),
              }
            : error.code === 'EHOSTUNREACH' || error.code === 'ENETUNREACH'
              ? {
                  log: 'недоступен в сети', // i18n-ignore — server log
                  message: t(
                    'Принтер «{name}» ({address}) недоступен в сети.',
                    where,
                  ),
                }
              : {
                  log: `недоступен (${code})`, // i18n-ignore — server log
                  message: t(
                    'Принтер «{name}» ({address}) недоступен ({code}).',
                    { ...where, code },
                  ),
                },
        );
      });
      socket.once('connect', () => {
        socket.setTimeout(SEND_TIMEOUT_MS, () =>
          finish({
            log: 'не успел принять задание', // i18n-ignore — server log
            message: t(
              'Принтер «{name}» ({address}) не успел принять задание.',
              where,
            ),
          }),
        );
        socket.end(payload, () => finish());
      });
    });
  }
}
