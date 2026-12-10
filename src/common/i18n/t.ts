import { AsyncLocalStorage } from 'node:async_hooks';
import type { NextFunction, Request, Response } from 'express';
import { latinToCyrillic } from './translit';
import dictionary from './uz';

/**
 * The language of the request — the web app sends it in `X-Lang`. Texts the
 * API sends to people (errors, exported files) follow it; stored records
 * (the audit log) and background jobs stay in Russian.
 */
export type Lang = 'ru' | 'uz' | 'uz-Cyrl';

/** Russian text → its Uzbek (Latin) translation; the Russian text is the key. */
export type Dict = Record<string, string>;

export type Params = Record<string, string | number>;

const LANGS: readonly Lang[] = ['ru', 'uz', 'uz-Cyrl'];

const langStorage = new AsyncLocalStorage<Lang>();

export const currentLang = (): Lang => langStorage.getStore() ?? 'ru';

const isLang = (value: unknown): value is Lang => LANGS.includes(value as Lang);

/** Express middleware: the rest of the request runs in its language. */
export function langMiddleware(
  request: Request,
  _response: Response,
  next: NextFunction,
): void {
  const header = request.headers['x-lang'];
  const lang = isLang(header) ? header : 'ru';
  langStorage.run(lang, next);
}

/** Runs `work` in the given language (tests, jobs acting for a person). */
export const withLang = <T>(lang: Lang, work: () => T): T =>
  langStorage.run(lang, work);

const cyrillic = new Map<string, string>();

function interpolate(text: string, params: Params): string {
  return text.replace(/\{(\w+)\}/g, (match, name: string) =>
    name in params ? String(params[name]) : match,
  );
}

/**
 * The text in the request's language.
 *
 *   t('Расход не найден')
 *   t('Смена №{id} уже закрыта', { id: shift.id })
 *
 * The key is a literal Russian string with {named} placeholders; values are
 * inserted after the translation and are never translated themselves. A text
 * that is already translated, or has no translation, comes back unchanged.
 */
export function t(text: string, params?: Params): string {
  const out = lookup(text) ?? text;
  return params ? interpolate(out, params) : out;
}

/**
 * A Russian text with two meanings — «Открыт» is an order status and a column
 * of opening times. Its key is `context|text`; in Russian the text itself.
 *
 *   tc('время', 'Открыт')   // dictionary: 'время|Открыт': 'Ochilgan'
 */
export function tc(context: string, text: string, params?: Params): string {
  const out = lookup(`${context}|${text}`) ?? text;
  return params ? interpolate(out, params) : out;
}

/** The translation of a key in the request's language, if there is one. */
function lookup(key: string): string | undefined {
  const lang = currentLang();
  if (lang === 'ru') return undefined;
  const uz = dictionary[key];
  if (uz === undefined || lang !== 'uz-Cyrl') return uz;
  let cyr = cyrillic.get(key);
  if (cyr === undefined) {
    cyr = latinToCyrillic(uz);
    cyrillic.set(key, cyr);
  }
  return cyr;
}

/**
 * Marks a Russian text as a translation key without translating it — for a
 * text fixed at load time (a decorator message, a module constant), which is
 * translated where it reaches a person: the exception filter, or t(value).
 */
export const tk = (text: string): string => text;

/**
 * A label map built once, at load, and read in the request's language:
 * `ORDER_TYPE_LABELS[type]`, `Object.values(...)` and spreads all translate.
 */
export function labels<T extends Record<string, string>>(map: T): T {
  return new Proxy(map, {
    get(target, key, receiver) {
      const value: unknown = Reflect.get(target, key, receiver);
      return typeof value === 'string' ? t(value) : value;
    },
  });
}

/**
 * Runs `work` in Russian whatever the request's language: for text that is
 * stored rather than shown — the audit log is one journal, read by everyone.
 */
export const inRussian = <T>(work: () => T): T => withLang('ru', work);
