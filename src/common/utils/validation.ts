import { BadRequestException, type ValidationError } from '@nestjs/common';
import { t } from '../i18n/t';

const MESSAGES: Record<string, (field: string, constraint: string) => string> =
  {
    isNotEmpty: (f) => t('Поле «{field}» обязательно', { field: f }),
    isDefined: (f) => t('Поле «{field}» обязательно', { field: f }),
    isString: (f) => t('Поле «{field}» должно быть строкой', { field: f }),
    isInt: (f) => t('Поле «{field}» должно быть целым числом', { field: f }),
    isNumber: (f) => t('Поле «{field}» должно быть числом', { field: f }),
    isPositive: (f) =>
      t('Поле «{field}» должно быть больше нуля', { field: f }),
    isBoolean: (f) =>
      t('Поле «{field}» должно быть логическим значением', { field: f }),
    isArray: (f) => t('Поле «{field}» должно быть списком', { field: f }),
    isEnum: (f) => t('Недопустимое значение поля «{field}»', { field: f }),
    isIn: (f) => t('Недопустимое значение поля «{field}»', { field: f }),
    isDateString: (f) => t('Поле «{field}» должно быть датой', { field: f }),
    isISO8601: (f) => t('Поле «{field}» должно быть датой', { field: f }),
    matches: (f) => t('Неверный формат поля «{field}»', { field: f }),
    whitelistValidation: (f) =>
      t('Поле «{field}» не поддерживается', { field: f }),
    arrayMinSize: (f) =>
      t('Список «{field}» не может быть пустым', { field: f }),
    arrayMaxSize: (f) => t('Список «{field}» слишком длинный', { field: f }),
    arrayUnique: (f) => t('Список «{field}» содержит повторы', { field: f }),
    min: (f, c) =>
      t('Поле «{field}»: минимум {value}', {
        field: f,
        value: c.replace(/^.*must not be less than\s*/, ''),
      }),
    max: (f, c) =>
      t('Поле «{field}»: максимум {value}', {
        field: f,
        value: c.replace(/^.*must not be greater than\s*/, ''),
      }),
    minLength: (f, c) =>
      t('Поле «{field}»: минимум {count} символов', {
        field: f,
        count: c.replace(
          /^.*longer than or equal to (\d+) characters.*$/,
          '$1',
        ),
      }),
    maxLength: (f, c) =>
      t('Поле «{field}»: максимум {count} символов', {
        field: f,
        count: c.replace(
          /^.*shorter than or equal to (\d+) characters.*$/,
          '$1',
        ),
      }),
  };

/**
 * The order a field's problems are told in: a missing value first, then a
 * wrong type, then limits — «Введите логин» rather than «максимум 64 символов»
 * for an empty login, since the first message is the one people see.
 */
const PRIORITY: Record<string, number> = {
  isDefined: 0,
  isNotEmpty: 0,
  isString: 1,
  isInt: 1,
  isNumber: 1,
  isBoolean: 1,
  isArray: 1,
  isEnum: 1,
  isIn: 1,
  isDateString: 1,
  isISO8601: 1,
};

const byPriority = ([a]: [string, string], [b]: [string, string]) =>
  (PRIORITY[a] ?? 2) - (PRIORITY[b] ?? 2);

function flatten(errors: ValidationError[], parent = ''): string[] {
  const messages: string[] = [];
  for (const error of errors) {
    const path = parent ? `${parent}.${error.property}` : error.property;
    const constraints = Object.entries(error.constraints ?? {}).sort(
      byPriority,
    );
    for (const [key, raw] of constraints) {
      // Custom messages written in DTOs (Russian) are fixed texts: the
      // exception filter translates them.
      if (/[А-Яа-яЁё]/.test(raw)) messages.push(raw);
      else messages.push(MESSAGES[key]?.(path, raw) ?? raw);
    }
    if (error.children?.length) messages.push(...flatten(error.children, path));
  }
  return messages;
}

export function validationExceptionFactory(
  errors: ValidationError[],
): BadRequestException {
  const messages = flatten(errors);
  return new BadRequestException({
    message: messages[0] ?? t('Некорректные данные'),
    errors: messages,
  });
}
