import type { Dict } from '../t';

/** Russian → Uzbek (Latin). Cyrillic is derived from it (../translit.ts). */
export default {
  // Expenses: errors
  'Недостаточно прав': 'Huquq yetarli emas',
  'Способ оплаты не найден': 'Toʻlov usuli topilmadi',
  'Расход не найден': 'Xarajat topilmadi',
  'Расход уже отменён': 'Xarajat allaqachon bekor qilingan',
  'Смена №{id} уже закрыта — расход из закрытой смены отменить нельзя':
    'Smena №{id} allaqachon yopilgan — yopilgan smenadagi xarajatni bekor qilib boʻlmaydi',
  'Питание уже закрыто выплатой зарплаты №{id} — сначала отмените выплату':
    'Ovqat allaqachon №{id} ish haqi toʻlovi bilan yopilgan — avval toʻlovni bekor qiling',
  'Сотрудник не найден или деактивирован':
    'Xodim topilmadi yoki oʻchirib qoʻyilgan',
  'Зарплата за {period} уже выплачена (выплата №{id}) — выберите другие дни':
    '{period} uchun ish haqi allaqachon toʻlangan (toʻlov №{id}) — boshqa kunlarni tanlang',
  'Способ выплаты не найден': 'Toʻlov usuli topilmadi',
  'Выгрузка расходов в Excel доступна только суперадмину':
    'Xarajatlarni Excel faylga yuklab olish faqat superadmin uchun mavjud',
  'Зарплату можно выплатить не более чем на месяц вперёд':
    'Ish haqini koʻpi bilan bir oy oldindan toʻlash mumkin',
  'Укажите обе даты периода — с и по':
    'Davrning ikkala sanasini kiriting — boshlanishi va tugashi',
  'Некорректная дата периода': 'Davr sanasi notoʻgʻri',
  'Дата начала периода позже даты окончания':
    'Davr boshlanish sanasi tugash sanasidan keyin',
  'Период — не более {days} дней': 'Davr — koʻpi bilan {days} kun',
  'Расход шефа оформляет сотрудник с правом «Финансы»':
    'Rahbar xarajatini «Moliya» huquqiga ega xodim rasmiylashtiradi',
  'Выберите сотрудника': 'Xodimni tanlang',
  'Расход другого сотрудника оформляет сотрудник с правом «Финансы»':
    'Boshqa xodimning xarajatini «Moliya» huquqiga ega xodim rasmiylashtiradi',
  'Руководитель не найден среди активных сотрудников':
    'Rahbar faol xodimlar orasida topilmadi',
  // Expenses: Excel export
  'Период: {period}': 'Davr: {period}',
  'По дням': 'Kunlar boʻyicha',
  'Расходы по дням': 'Kunlar boʻyicha xarajatlar',
  Дата: 'Sana',
  'Расход компании': 'Kompaniya xarajati',
  'Товаром со склада': 'Ombordan tovar bilan',
  'Питание сотрудников': 'Xodimlar ovqati',
  'Выплата зарплаты': 'Ish haqi toʻlovi',
  'Расход шефа': 'Rahbar xarajati',
  Итого: 'Jami',
  'В т.ч. наличными из кассы': 'Shu jumladan kassadan naqd pulda',
  Записей: 'Yozuvlar',
  'Все расходы': 'Barcha xarajatlar',
  'отменённые — со статусом «Отменён», в итоги не входят':
    'bekor qilinganlar — «Bekor qilingan» holatida, jamiga kirmaydi',
  'Дата и время': 'Sana va vaqt',
  Вид: 'Turi',
  Сотрудник: 'Xodim',
  Сумма: 'Summa',
  Способ: 'Usul',
  Период: 'Davr',
  Содержание: 'Mazmuni',
  Оформил: 'Rasmiylashtirgan',
  Смена: 'Smena',
  Статус: 'Holat',
  'Товар со склада': 'Ombordan tovar',
  'Отменён: {reason}': 'Bekor qilingan: {reason}',
  'Закрыто выплатой №{id}': '№{id} toʻlov bilan yopilgan',
  'Ждёт выплаты зарплаты': 'Ish haqi toʻlovi kutilmoqda',
  'До начала учёта зарплаты': 'Ish haqi hisobi boshlanishidan oldin',
  Действует: 'Amalda',
  Сотрудники: 'Xodimlar',
  'Питание и зарплата сотрудников': 'Xodimlar ovqati va ish haqi',
  Питание: 'Ovqat',
  'Из них ждёт выплаты': 'Shundan toʻlov kutilmoqda',
  'Выплачено зарплаты': 'Toʻlangan ish haqi',
  Выплат: 'Toʻlovlar',
  'Заказ #{number}: {dishes}': 'Buyurtma #{number}: {dishes}',
  'Закрыто питание: {count} на {amount}':
    'Yopilgan ovqat: {count}, jami {amount}',
  // Expenses: validation
  'Дата — в формате ГГГГ-ММ-ДД': 'Sana — YYYY-MM-DD formatida',
  'Укажите вид расхода': 'Xarajat turini koʻrsating',
  'Сумма должна быть числом': 'Summa son boʻlishi kerak',
  'Сумма должна быть больше нуля': 'Summa noldan katta boʻlishi kerak',
  'Слишком большая сумма': 'Summa juda katta',
  'Выберите способ оплаты': 'Toʻlov usulini tanlang',
  'Укажите, кто взял деньги': 'Pulni kim olganini koʻrsating',
  'Укажите, на что взяты деньги': 'Pul nimaga olinganini koʻrsating',
  'Комментарий — не более 500 символов': 'Izoh — koʻpi bilan 500 ta belgi',
  'Сумма не может быть отрицательной': 'Summa manfiy boʻlishi mumkin emas',
  'Выберите способ выплаты': 'Toʻlov usulini tanlang',
  'Некорректная позиция склада': 'Ombor pozitsiyasi notoʻgʻri',
  'Выберите товар': 'Tovarni tanlang',
  'Некорректное место хранения': 'Saqlash joyi notoʻgʻri',
  'Количество — число (до 3 знаков после запятой)':
    'Miqdor — son (verguldan keyin 3 tagacha xona)',
  'Количество должно быть больше нуля': 'Miqdor noldan katta boʻlishi kerak',
  'Слишком большое количество': 'Miqdor juda katta',
  'Укажите, кто взял товар': 'Tovarni kim olganini koʻrsating',
  'Укажите, на что взят товар': 'Tovar nimaga olinganini koʻrsating',
  'Добавьте хотя бы один товар': 'Kamida bitta tovar qoʻshing',
  'Слишком много позиций за один раз': 'Bir martada pozitsiyalar juda koʻp',
  'Некорректный вид расхода': 'Xarajat turi notoʻgʻri',
  'Добавьте хотя бы одно блюдо': 'Kamida bitta taom qoʻshing',
  'Укажите причину отмены (минимум 3 символа)':
    'Bekor qilish sababini kiriting (kamida 3 ta belgi)',
  'Причина — не более 500 символов': 'Sabab — koʻpi bilan 500 ta belgi',
  // Stock
  'Для перемещения включите учёт остатка':
    'Koʻchirish uchun qoldiq hisobini yoqing',
  'Недостаточно {location}: доступно {quantity} {unit}':
    'Yetarli emas: {location} {quantity} {unit} mavjud',
  'Нельзя списать больше остатка: {location} {quantity} {unit}':
    'Qoldiqdan koʻp hisobdan chiqarib boʻlmaydi: {location} {quantity} {unit}',
  'Укажите остаток': 'Qoldiqni kiriting',
  'Недостаточно прав: можно менять только количество в продаже':
    'Huquq yetarli emas: faqat sotuvdagi miqdorni oʻzgartirish mumkin',
  'Для «{name}» не ведётся учёт остатка':
    '«{name}» uchun qoldiq hisobi yuritilmaydi',
  'Нельзя списать больше остатка: {quantity} {unit}':
    'Qoldiqdan koʻp hisobdan chiqarib boʻlmaydi: {quantity} {unit}',
  'Для ингредиентов не указываются место хранения и цена продажи':
    'Masalliqlar uchun saqlash joyi va sotish narxi koʻrsatilmaydi',
  'Приход не найден': 'Kirim topilmadi',
  'Приход уже в архиве': 'Kirim allaqachon arxivda',
  'Недостаточно остатка для отмены прихода «{name}»: {location} {quantity} {unit}':
    '«{name}» kirimini bekor qilish uchun qoldiq yetarli emas: {location} {quantity} {unit}',
  'Недостаточно остатка «{name}»: в продаже {quantity} {unit}':
    '«{name}» qoldigʻi yetarli emas: sotuvda {quantity} {unit}',
  '«{name}» без учёта остатка — взять его со склада нельзя':
    '«{name}» qoldiq hisobisiz — uni ombordan olib boʻlmaydi',
  'Недостаточно «{name}»: {location} {quantity} {unit}':
    '«{name}» yetarli emas: {location} {quantity} {unit}',
  'Недостаточно «{name}» на складе: {quantity} {unit}':
    'Omborda «{name}» yetarli emas: {quantity} {unit}',
  'Позиция не найдена': 'Pozitsiya topilmadi',
  'Ингредиент не найден': 'Masalliq topilmadi',
  'Позиция «{name}» находится в архиве': 'Pozitsiya «{name}» arxivda',
  'Ингредиент «{name}» находится в архиве': 'Masalliq «{name}» arxivda',
  '«{name}» учитывается поштучно — укажите целое количество':
    '«{name}» donalab hisoblanadi — butun miqdorni kiriting',
  'Нельзя убрать больше остатка: {location} {quantity} {unit}':
    'Qoldiqdan koʻp olib tashlab boʻlmaydi: {location} {quantity} {unit}',
  'Количество должно быть числом (до 3 знаков после запятой)':
    'Miqdor son boʻlishi kerak (verguldan keyin 3 tagacha xona)',
  'Укажите, откуда переместить': 'Qayerdan koʻchirishni koʻrsating',
  'Укажите, откуда списать': 'Qayerdan hisobdan chiqarishni koʻrsating',
  'Укажите причину списания': 'Hisobdan chiqarish sababini kiriting',
  'Некорректное действие с остатком': 'Qoldiq bilan notoʻgʻri amal',
  'Остаток не может быть отрицательным': 'Qoldiq manfiy boʻlishi mumkin emas',
  'Укажите тип позиции': 'Pozitsiya turini koʻrsating',
  'Выберите позицию': 'Pozitsiyani tanlang',
  'Выберите ингредиент': 'Masalliqni tanlang',
  'Цена закупки должна быть числом': 'Xarid narxi son boʻlishi kerak',
  'Цена закупки не может быть отрицательной':
    'Xarid narxi manfiy boʻlishi mumkin emas',
  'Слишком большая цена': 'Narx juda katta',
  'Цена продажи должна быть числом': 'Sotish narxi son boʻlishi kerak',
  'Цена продажи не может быть отрицательной':
    'Sotish narxi manfiy boʻlishi mumkin emas',
  'Добавьте хотя бы одну позицию': 'Kamida bitta pozitsiya qoʻshing',
  'Не более 50 позиций за раз': 'Bir martada koʻpi bilan 50 ta pozitsiya',
  // Shifts
  'Смена уже открыта': 'Smena allaqachon ochiq',
  'Нет открытой смены': 'Ochiq smena yoʻq',
  'Есть незакрытые заказы ({count}). Закройте или отмените их перед закрытием смены':
    'Yopilmagan buyurtmalar bor ({count}). Smenani yopishdan oldin ularni yoping yoki bekor qiling',
  'Смена не открыта. Откройте смену, чтобы продолжить':
    'Smena ochilmagan. Davom etish uchun smenani oching',
  'В кассе недостаточно наличных: ожидается {amount}':
    'Kassada naqd pul yetarli emas: {amount} kutilmoqda',
  'Смена не найдена': 'Smena topilmadi',
  'Выберите тип операции': 'Amal turini tanlang',
  'Укажите комментарий к операции': 'Amalga izoh kiriting',
  // Dashboard
  'Некорректная дата': 'Sana notoʻgʻri',
  'Дата не может быть в будущем': 'Sana kelajakda boʻlishi mumkin emas',
  'Дата должна быть в формате ГГГГ-ММ-ДД':
    'Sana YYYY-MM-DD formatida boʻlishi kerak',
  // Menu: categories and dishes
  'Категория не найдена': 'Kategoriya topilmadi',
  'Категория «{name}» находится в архиве': 'Kategoriya «{name}» arxivda',
  'Категория с таким названием уже существует':
    'Bunday nomli kategoriya allaqachon mavjud',
  'В категории есть блюда ({count}). Перенесите их в другую категорию или оставьте категорию в архиве':
    'Kategoriyada taomlar bor ({count}). Ularni boshqa kategoriyaga koʻchiring yoki kategoriyani arxivda qoldiring',
  'Блюдо не найдено': 'Taom topilmadi',
  'Блюдо с таким названием уже есть в этой категории':
    'Bu kategoriyada bunday nomli taom allaqachon bor',
  'Нельзя перевести блюдо в штучный учёт: остаток содержит дробное количество. Сначала проведите инвентаризацию':
    'Taomni donalab hisobga oʻtkazib boʻlmaydi: qoldiqda kasr miqdor bor. Avval inventarizatsiya oʻtkazing',
  'Блюдо использовалось в заказах или приходах — его можно только архивировать':
    'Taom buyurtmalarda yoki kirimlarda ishlatilgan — uni faqat arxivlash mumkin',
  'Количество ингредиента — число': 'Masalliq miqdori — son',
  'Количество ингредиента должно быть больше нуля':
    'Masalliq miqdori noldan katta boʻlishi kerak',
  'Слишком большое количество ингредиента': 'Masalliq miqdori juda katta',
  'Укажите название блюда': 'Taom nomini kiriting',
  'Название — не более 150 символов': 'Nomi — koʻpi bilan 150 ta belgi',
  'Выберите категорию': 'Kategoriyani tanlang',
  'Некорректный принтер': 'Printer notoʻgʻri',
  'Цена должна быть числом': 'Narx son boʻlishi kerak',
  'Цена не может быть отрицательной': 'Narx manfiy boʻlishi mumkin emas',
  'Некорректная единица измерения': 'Oʻlchov birligi notoʻgʻri',
  'Порядок должен быть целым числом': 'Tartib butun son boʻlishi kerak',
  'Порядок не может быть отрицательным': 'Tartib manfiy boʻlishi mumkin emas',
  'В техкарте не более 100 ингредиентов':
    'Texnologik kartada koʻpi bilan 100 ta masalliq',
  'Укажите название категории': 'Kategoriya nomini kiriting',
  'Название — не более 100 символов': 'Nomi — koʻpi bilan 100 ta belgi',
  // Ingredients
  'Ингредиент с таким названием уже существует':
    'Bunday nomli masalliq allaqachon mavjud',
  'Единицу измерения нельзя изменить: ингредиент уже используется. Создайте новый ингредиент':
    'Oʻlchov birligini oʻzgartirib boʻlmaydi: masalliq allaqachon ishlatilmoqda. Yangi masalliq yarating',
  'Ингредиент используется в техкартах ({count}). Сначала уберите его из блюд':
    'Masalliq texnologik kartalarda ishlatilmoqda ({count}). Avval uni taomlardan olib tashlang',
  'По ингредиенту есть движения на складе — его можно только архивировать':
    'Masalliq boʻyicha omborda harakatlar bor — uni faqat arxivlash mumkin',
  'Ингредиент используется в техкартах блюд':
    'Masalliq taomlarning texnologik kartalarida ishlatilmoqda',
  'Ингредиент указан в техкарте несколько раз':
    'Masalliq texnologik kartada bir necha marta koʻrsatilgan',
  'Укажите название ингредиента': 'Masalliq nomini kiriting',
  'Выберите единицу измерения': 'Oʻlchov birligini tanlang',
  'Начальный остаток — число': 'Boshlangʻich qoldiq — son',
  'Минимальный остаток — число': 'Minimal qoldiq — son',
  'Минимальный остаток не может быть отрицательным':
    'Minimal qoldiq manfiy boʻlishi mumkin emas',
  'Цена — число': 'Narx — son',
  // Halls and tables
  'Зал не найден': 'Zal topilmadi',
  'Зал с таким названием уже существует': 'Bunday nomli zal allaqachon mavjud',
  'В зале есть открытые заказы ({count}). Закройте их перед архивированием':
    'Zalda ochiq buyurtmalar bor ({count}). Arxivlashdan oldin ularni yoping',
  'В зале есть столы ({count}). Удалите или перенесите их, либо архивируйте зал':
    'Zalda stollar bor ({count}). Ularni oʻchiring yoki koʻchiring yoxud zalni arxivlang',
  'Стол не найден': 'Stol topilmadi',
  'Стол с таким названием уже есть в этом зале':
    'Bu zalda bunday nomli stol allaqachon bor',
  'Начальный номер не может быть больше конечного':
    'Boshlangʻich raqam oxirgisidan katta boʻlishi mumkin emas',
  'За один раз можно создать не более {count} столов':
    'Bir martada koʻpi bilan {count} ta stol yaratish mumkin',
  'На столе открыт заказ. Закройте его перед архивированием':
    'Stolda ochiq buyurtma bor. Arxivlashdan oldin uni yoping',
  'У стола есть история заказов — его можно только архивировать':
    'Stolning buyurtmalar tarixi bor — uni faqat arxivlash mumkin',
  'Стол недоступен для заказов': 'Stol buyurtmalar uchun mavjud emas',
  'Укажите название зала': 'Zal nomini kiriting',
  'Название зала — не более 100 символов':
    'Zal nomi — koʻpi bilan 100 ta belgi',
  'Процент должен быть числом': 'Foiz son boʻlishi kerak',
  'Процент не может быть отрицательным': 'Foiz manfiy boʻlishi mumkin emas',
  'Процент не может быть больше 100': 'Foiz 100 dan katta boʻlishi mumkin emas',
  'Выберите зал': 'Zalni tanlang',
  'Укажите название стола': 'Stol nomini kiriting',
  'Название стола — не более 60 символов':
    'Stol nomi — koʻpi bilan 60 ta belgi',
  'Количество мест должно быть целым числом':
    'Oʻrinlar soni butun son boʻlishi kerak',
  'Мест должно быть не меньше 1': 'Oʻrinlar kamida 1 ta boʻlishi kerak',
  'Мест должно быть не больше 100':
    'Oʻrinlar koʻpi bilan 100 ta boʻlishi kerak',
  'Укажите префикс названия': 'Nom prefiksini kiriting',
  'Префикс — не более 50 символов': 'Prefiks — koʻpi bilan 50 ta belgi',
  'Начальный номер — не меньше 1': 'Boshlangʻich raqam — kamida 1',
  'Конечный номер — не меньше 1': 'Oxirgi raqam — kamida 1',
} satisfies Dict;
