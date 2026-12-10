/**
 * Uzbek Latin → Uzbek Cyrillic. The Cyrillic UI is not a second dictionary:
 * it is the Latin translation written in the other script, so the two can
 * never drift apart. The same file lives in the web app (src/i18n/translit.ts)
 * — keep them identical.
 *
 * Left as they are: {placeholders}, words with digits, acronyms (POS, QR,
 * PIN), words with a capital inside (BurgutPOS) and the brand names below.
 */

/** oʻ / gʻ and the tutuq belgisi, in every spelling people type them. */
const APOSTROPHES = "ʻʼ'‘’`";

const LETTERS: Record<string, string> = {
  a: 'а',
  b: 'б',
  c: 'ц',
  d: 'д',
  e: 'е',
  f: 'ф',
  g: 'г',
  h: 'ҳ',
  i: 'и',
  j: 'ж',
  k: 'к',
  l: 'л',
  m: 'м',
  n: 'н',
  o: 'о',
  p: 'п',
  q: 'қ',
  r: 'р',
  s: 'с',
  t: 'т',
  u: 'у',
  v: 'в',
  w: 'в',
  x: 'х',
  y: 'й',
  z: 'з',
};

const IOTATED: Record<string, string> = { a: 'я', o: 'ё', u: 'ю', e: 'е' };

const VOWELS = 'aeiouAEIOU';

/** Loanwords where «ts» is one letter: ofitsiant, protsent, pozitsiya, protsess. */
const TS_AS_TSE = /^(iya|ion|iant|ient|ent|ert|enz|ess|ikl|ifik|ial|ex|eh|irk)/;

const KEEP = new Set([
  'Excel',
  'Uzcard',
  'Humo',
  'Click',
  'Payme',
  'Uzum',
  'Visa',
  'Mastercard',
  'Apelsin',
  'Paynet',
  'Telegram',
  'Google',
  'Chrome',
  'Windows',
  'Android',
  'Bluetooth',
  'Wi',
  'Fi',
]);

/**
 * Latin acronyms that stay Latin in Cyrillic text. Any other word in capitals
 * is an Uzbek word written loud — «BEKOR QILINDI» on a receipt, «STIR» — and
 * is converted like the rest: БЕКОР ҚИЛИНДИ, СТИР.
 */
const ACRONYMS = new Set([
  'PIN',
  'QR',
  'ID',
  'IP',
  'VIP',
  'SMS',
  'USB',
  'POS',
  'API',
  'URL',
  'LAN',
  'TCP',
  'HTTP',
  'HTTPS',
  'GPS',
  'NFC',
  'ESC',
  'OK',
  'MB',
  'KB',
  'GB',
  'PNG',
  'JPG',
  'JPEG',
  'GIF',
  'WEBP',
  'SVG',
  'PDF',
  'CSV',
  'XLSX',
]);

/** Date and time format patterns: YYYY-MM-DD, DDTHH, MM. */
const FORMAT_PATTERN = /^[YMDHST]+$/;

const isApostrophe = (char: string | undefined) =>
  char !== undefined && APOSTROPHES.includes(char);

function keepLatin(word: string): boolean {
  return (
    KEEP.has(word) ||
    ACRONYMS.has(word) ||
    FORMAT_PATTERN.test(word) ||
    /\d/.test(word) ||
    /[a-z][A-Z]/.test(word)
  );
}

function convertWord(word: string): string {
  if (keepLatin(word)) return word;
  let out = '';
  let i = 0;
  while (i < word.length) {
    const char = word[i];
    const lower = char.toLowerCase();
    const next = (word[i + 1] ?? '').toLowerCase();
    let cyr: string;
    let length = 1;
    if ((lower === 'o' || lower === 'g') && isApostrophe(word[i + 1])) {
      cyr = lower === 'o' ? 'ў' : 'ғ';
      length = 2;
    } else if (lower === 's' && next === 'h') {
      cyr = 'ш';
      length = 2;
    } else if (lower === 'c' && next === 'h') {
      cyr = 'ч';
      length = 2;
    } else if (lower === 'y' && next === 'o' && isApostrophe(word[i + 2])) {
      // yoʻl → йўл: the «oʻ» is a letter of its own.
      cyr = 'й';
    } else if (lower === 'y' && next in IOTATED) {
      cyr = IOTATED[next];
      length = 2;
    } else if (
      lower === 't' &&
      next === 's' &&
      (i === 0 || TS_AS_TSE.test(word.slice(i + 2).toLowerCase()))
    ) {
      cyr = 'ц';
      length = 2;
    } else if (lower === 'e') {
      cyr = i === 0 || VOWELS.includes(word[i - 1]) ? 'э' : 'е';
    } else if (isApostrophe(char)) {
      cyr = 'ъ';
    } else {
      cyr = LETTERS[lower] ?? char;
    }
    out += char !== lower ? cyr.toUpperCase() : cyr;
    i += length;
  }
  return out;
}

/** A word: letters with apostrophes inside; a trailing one only after o / g (bogʻ). */
const WORD = /[A-Za-z](?:[A-Za-zʻʼ'‘’`]*[A-Za-z])?(?:(?<=[oOgG])[ʻ'‘’`])?/g;
const PLACEHOLDER = /(\{[^{}]+\})/;

export function latinToCyrillic(text: string): string {
  return text
    .split(PLACEHOLDER)
    .map((part) =>
      PLACEHOLDER.test(part) ? part : part.replace(WORD, convertWord),
    )
    .join('');
}
