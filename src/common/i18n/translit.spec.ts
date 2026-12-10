import { t, withLang } from './t';
import { latinToCyrillic } from './translit';

describe('latinToCyrillic', () => {
  it.each([
    ['Yangi xarajat', 'Янги харажат'],
    ['Boʻlim', 'Бўлим'],
    ["bo'lim", 'бўлим'],
    ['Ogʻirlik', 'Оғирлик'],
    ['Maʼlumot', 'Маълумот'],
    ['Shu kun', 'Шу кун'],
    ['Choy', 'Чой'],
    ['yoʻq', 'йўқ'],
    ['Yetkazib berish', 'Етказиб бериш'],
    ['Yopish', 'Ёпиш'],
    ['Yuborish', 'Юбориш'],
    ['Eslatma', 'Эслатма'],
    ['Ofitsiant', 'Официант'],
    ['Protsent', 'Процент'],
    ['Pozitsiya', 'Позиция'],
    ['Tsex', 'Цех'],
    ['ketsa', 'кетса'],
    ['Qarz', 'Қарз'],
    ['Hisobot', 'Ҳисобот'],
    ['Ish haqi', 'Иш ҳақи'],
    ['bogʻ', 'боғ'],
    ['Shaxsiy', 'Шахсий'],
  ])('%s → %s', (latin, cyrillic) => {
    expect(latinToCyrillic(latin)).toBe(cyrillic);
  });

  it('keeps placeholders, numbers, acronyms and brand names', () => {
    expect(latinToCyrillic('Smena №{id} yopilgan')).toBe('Смена №{id} ёпилган');
    expect(latinToCyrillic('Excel yuklab olish')).toBe('Excel юклаб олиш');
    expect(latinToCyrillic('PIN va QR')).toBe('PIN ва QR');
    expect(latinToCyrillic('BurgutPOS, Uzcard, Payme')).toBe(
      'BurgutPOS, Uzcard, Payme',
    );
    expect(latinToCyrillic('Visa yoki Mastercard')).toBe('Visa ёки Mastercard');
    expect(latinToCyrillic('Rasm: PNG yoki JPG, 5 MB gacha')).toBe(
      'Расм: PNG ёки JPG, 5 MB гача',
    );
    expect(latinToCyrillic('Sana: YYYY-MM-DDTHH:MM')).toBe(
      'Сана: YYYY-MM-DDTHH:MM',
    );
  });

  it('converts Uzbek words written in capitals', () => {
    expect(latinToCyrillic('BEKOR QILINDI')).toBe('БЕКОР ҚИЛИНДИ');
    expect(latinToCyrillic('OLIB KETISH')).toBe('ОЛИБ КЕТИШ');
    expect(latinToCyrillic('Masalan: KASSA, OSHXONA, BAR')).toBe(
      'Масалан: КАССА, ОШХОНА, БАР',
    );
    expect(latinToCyrillic('STIR')).toBe('СТИР');
    expect(latinToCyrillic('SHASHLIK, CHOY, OʻRAMA, GʻIJDUVON')).toBe(
      'ШАШЛИК, ЧОЙ, ЎРАМА, ҒИЖДУВОН',
    );
    expect(latinToCyrillic('YAKUNIY HISOBOT')).toBe('ЯКУНИЙ ҲИСОБОТ');
    expect(latinToCyrillic('«Saqlash» — 10%')).toBe('«Сақлаш» — 10%');
  });
});

describe('t', () => {
  it('is Russian outside a request and keeps an unknown text as it is', () => {
    expect(t('Нет такого текста')).toBe('Нет такого текста');
    expect(withLang('uz', () => t('Нет такого текста {n}', { n: 2 }))).toBe(
      'Нет такого текста 2',
    );
  });
});
