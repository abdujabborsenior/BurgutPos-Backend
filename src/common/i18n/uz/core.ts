import type { Dict } from '../t';

/** Russian → Uzbek (Latin). Cyrillic is derived from it (../translit.ts). */
export default {
  // Errors: the exception filter, database constraints, guards
  'Этот логин уже занят': 'Bu login allaqachon band',
  'Роль с таким названием уже существует': 'Bunday nomli rol allaqachon mavjud',
  'Этот стол уже занят другим заказом': 'Bu stol boshqa buyurtma bilan band',
  'Смена уже открыта': 'Smena allaqachon ochiq',
  'Ингредиент уже добавлен в техкарту':
    'Masalliq texnologik kartaga allaqachon qoʻshilgan',
  'Стол с таким названием уже есть в этом зале':
    'Bu zalda bunday nomli stol allaqachon bor',
  'Недостаточно остатка на складе': 'Omborda qoldiq yetarli emas',
  'Этот заказ уже списан на расход':
    'Bu buyurtma allaqachon xarajat sifatida rasmiylashtirilgan',
  'Такая запись уже существует': 'Bunday yozuv allaqachon mavjud',
  'Запись связана с другими данными и не может быть изменена':
    'Yozuv boshqa maʼlumotlar bilan bogʻliq va uni oʻzgartirib boʻlmaydi',
  'Некорректные данные': 'Maʼlumotlar notoʻgʻri',
  'Некорректное значение в запросе': 'Soʻrovdagi qiymat notoʻgʻri',
  'Данные изменились одновременно с вашим действием. Повторите попытку':
    'Maʼlumotlar sizning amalingiz bilan bir vaqtda oʻzgardi. Qayta urinib koʻring',
  'Внутренняя ошибка сервера': 'Serverning ichki xatosi',
  'Ресурс не найден': 'Resurs topilmadi',
  'Требуется авторизация': 'Avtorizatsiya talab qilinadi',
  'Недостаточно прав': 'Huquq yetarli emas',
  'Не найдено': 'Topilmadi',
  'Слишком много попыток. Повторите позже':
    'Urinishlar juda koʻp. Keyinroq qayta urinib koʻring',
  'Файл слишком большой': 'Fayl juda katta',
  'Неожиданное поле файла': 'Kutilmagan fayl maydoni',
  'Некорректный идентификатор': 'Identifikator notoʻgʻri',
  'Недостаточно прав для этого действия': 'Bu amal uchun huquq yetarli emas',

  // Report periods
  'Дата должна быть в формате ГГГГ-ММ-ДД или ГГГГ-ММ-ДДTЧЧ:ММ':
    'Sana YYYY-MM-DD yoki YYYY-MM-DDTHH:MM formatida boʻlishi kerak',
  'Некорректная дата начала': 'Boshlanish sanasi notoʻgʻri',
  'Некорректная дата окончания': 'Tugash sanasi notoʻgʻri',
  'Некорректное время начала': 'Boshlanish vaqti notoʻgʻri',
  'Некорректное время окончания': 'Tugash vaqti notoʻgʻri',
  'Дата начала не может быть позже даты окончания':
    'Boshlanish sanasi tugash sanasidan keyin boʻlishi mumkin emas',
  'Период не может превышать {days} дней':
    'Davr {days} kundan oshmasligi kerak',
  'Дата «from» должна быть в формате ГГГГ-ММ-ДД':
    '«from» sanasi YYYY-MM-DD formatida boʻlishi kerak',
  'Дата «to» должна быть в формате ГГГГ-ММ-ДД':
    '«to» sanasi YYYY-MM-DD formatida boʻlishi kerak',

  // DTO validation (common/utils/validation.ts)
  'Поле «{field}» обязательно': '«{field}» maydoni majburiy',
  'Поле «{field}» должно быть строкой': '«{field}» maydoni matn boʻlishi kerak',
  'Поле «{field}» должно быть целым числом':
    '«{field}» maydoni butun son boʻlishi kerak',
  'Поле «{field}» должно быть числом': '«{field}» maydoni son boʻlishi kerak',
  'Поле «{field}» должно быть больше нуля':
    '«{field}» maydoni noldan katta boʻlishi kerak',
  'Поле «{field}» должно быть логическим значением':
    '«{field}» maydoni mantiqiy qiymat boʻlishi kerak',
  'Поле «{field}» должно быть списком':
    '«{field}» maydoni roʻyxat boʻlishi kerak',
  'Недопустимое значение поля «{field}»':
    '«{field}» maydonining qiymati yaroqsiz',
  'Поле «{field}» должно быть датой': '«{field}» maydoni sana boʻlishi kerak',
  'Неверный формат поля «{field}»': '«{field}» maydonining formati notoʻgʻri',
  'Поле «{field}» не поддерживается':
    '«{field}» maydoni qoʻllab-quvvatlanmaydi',
  'Список «{field}» не может быть пустым':
    '«{field}» roʻyxati boʻsh boʻlishi mumkin emas',
  'Список «{field}» слишком длинный': '«{field}» roʻyxati juda uzun',
  'Список «{field}» содержит повторы': '«{field}» roʻyxatida takrorlar bor',
  'Поле «{field}»: минимум {value}': '«{field}» maydoni: kamida {value}',
  'Поле «{field}»: максимум {value}': '«{field}» maydoni: koʻpi bilan {value}',
  'Поле «{field}»: минимум {count} символов':
    '«{field}» maydoni: kamida {count} ta belgi',
  'Поле «{field}»: максимум {count} символов':
    '«{field}» maydoni: koʻpi bilan {count} ta belgi',

  // The role editor: the 27 permissions
  Столы: 'Stollar',
  'Видеть столы и список заказов': 'Stollar va buyurtmalar roʻyxatini koʻrish',
  'Создание заказа': 'Buyurtma yaratish',
  'Открывать пустой стол и создавать новый заказ':
    'Boʻsh stolni ochish va yangi buyurtma yaratish',
  'Управление чужими столами': 'Boshqalarning stollarini boshqarish',
  'Открывать и редактировать заказы других официантов':
    'Boshqa ofitsiantlarning buyurtmalarini ochish va tahrirlash',
  'Просмотр заказа': 'Buyurtmani koʻrish',
  'Смотреть содержимое заказа, не открывая его':
    'Buyurtma tarkibini uni ochmasdan koʻrish',
  'Снять блокировку стола': 'Stol blokirovkasini olib tashlash',
  'Принудительно снимать блокировку чужого стола':
    'Boshqa xodim stolining blokirovkasini majburan olib tashlash',
  'Сменить стол': 'Stolni almashtirish',
  'Переносить заказ на другой стол': 'Buyurtmani boshqa stolga koʻchirish',
  'Отменить заказ': 'Buyurtmani bekor qilish',
  'Отменять открытые заказы': 'Ochiq buyurtmalarni bekor qilish',
  'Сменить тип заказа': 'Buyurtma turini oʻzgartirish',
  'Менять тип заказа (стол ⇄ собой/доставка)':
    'Buyurtma turini oʻzgartirish (stol ⇄ olib ketish/yetkazib berish)',
  'Печать чека': 'Chekni chop etish',
  'Печатать чеки по заказам': 'Buyurtmalar boʻyicha cheklarni chop etish',
  'Закрыть стол': 'Stolni yopish',
  'Закрывать стол после оплаты': 'Toʻlovdan keyin stolni yopish',
  'Восстановить заказ': 'Buyurtmani tiklash',
  'Восстанавливать оплаченные/отменённые заказы':
    'Toʻlangan/bekor qilingan buyurtmalarni tiklash',
  Скидка: 'Chegirma',
  'Давать скидку на заказ': 'Buyurtmaga chegirma berish',
  'Отменить блюдо': 'Taomni bekor qilish',
  'Отменять отправленные блюда с указанием причины':
    'Yuborilgan taomlarni sababini koʻrsatib bekor qilish',
  Заказы: 'Buyurtmalar',
  'Создавать и редактировать заказы': 'Buyurtmalarni yaratish va tahrirlash',
  Администрирование: 'Administrlash',
  'Управление столами, меню, принтерами, сотрудниками':
    'Stollar, menyu, printerlar va xodimlarni boshqarish',
  Дашборд: 'Dashbord',
  'Видеть дашборд с показателями': 'Koʻrsatkichlar dashbordini koʻrish',
  Отчёты: 'Hisobotlar',
  'Просматривать отчёты': 'Hisobotlarni koʻrish',
  Смены: 'Smenalar',
  'Открывать и закрывать смены': 'Smenalarni ochish va yopish',
  Аудит: 'Audit',
  'Просматривать журнал событий и историю входов':
    'Hodisalar jurnali va kirishlar tarixini koʻrish',
  Настройки: 'Sozlamalar',
  'Изменять настройки заведения и шаблоны чеков':
    'Muassasa sozlamalari va chek shablonlarini oʻzgartirish',
  Финансы: 'Moliya',
  'Кассовые операции, приход и расход': 'Kassa amallari, kirim va chiqim',
  Склад: 'Ombor',
  'Просматривать остатки и оформлять приходы':
    'Qoldiqlarni koʻrish va kirimlarni rasmiylashtirish',
  'Права доступа': 'Kirish huquqlari',
  'Управлять ролями и правами доступа':
    'Rollar va kirish huquqlarini boshqarish',
  Управление: 'Boshqaruv',
  'Доступ к расширенному управлению': 'Kengaytirilgan boshqaruvga kirish',
  'Отображение заработка официанта': 'Ofitsiant daromadini koʻrsatish',
  'Видеть свой заработок (свой процент от продаж) на странице «Я»':
    '«Men» sahifasida oʻz daromadini (sotuvlardan oʻz foizini) koʻrish',
  'Управление остатками': 'Qoldiqlarni boshqarish',
  'Изменять количество назначенных товаров на складе':
    'Ombordagi biriktirilgan tovarlar miqdorini oʻzgartirish',
  'Только дашборд': 'Faqat dashbord',
  'Видит только страницу «Дашборд», без меню и других разделов':
    'Faqat «Dashbord» sahifasini koʻradi, menyu va boshqa boʻlimlarsiz',

  // Shared labels (common/constants/labels.ts)
  '{amount} сум': '{amount} soʻm',
  ежедневно: 'har kuni',
  'раз в {days} дн.': '{days} kunda bir marta',
  'раз в месяц': 'oyiga bir marta',
  шт: 'dona',
  'порц.': 'porsiya',
  кг: 'kg',
  л: 'l',
  г: 'g',
  мл: 'ml',
  'в продаже': 'sotuvda',
  'на складе': 'omborda',
  Стол: 'Stol',
  'С собой': 'Olib ketish',
  Доставка: 'Yetkazib berish',
  Зал: 'Zal',
  Открыт: 'Ochiq',
  Оплачен: 'Toʻlangan',
  Отменён: 'Bekor qilingan',
  Объединён: 'Birlashtirilgan',
  'Расход сотрудника': 'Xodim xarajati',
  Наличные: 'Naqd pul',
  Карта: 'Karta',
  Онлайн: 'Onlayn',
  Другое: 'Boshqa',
  'Расход компании': 'Kompaniya xarajati',
  'Расход шефа': 'Rahbar xarajati',
  'Выплата зарплаты': 'Ish haqi toʻlovi',

  // Receipt editor: the lines of the guest bill and the kitchen ticket
  'Название ресторана': 'Restoran nomi',
  'Берётся из настроек заведения': 'Muassasa sozlamalaridan olinadi',
  'Номер стола': 'Stol raqami',
  Официант: 'Ofitsiant',
  Напечатал: 'Chop etdi',
  'Сотрудник, который печатает чек': 'Chekni chop etayotgan xodim',
  'Номер заказа': 'Buyurtma raqami',
  'Дата / время': 'Sana / vaqt',
  'Промежуточный итог': 'Oraliq jami',
  'Сумма позиций, скидка, обслуживание и доставка':
    'Pozitsiyalar summasi, chegirma, xizmat haqi va yetkazib berish',
  'Итого к оплате': 'Jami toʻlov',
  Позиции: 'Pozitsiyalar',
  'Печатаются всегда': 'Har doim chop etiladi',
  'Заголовок (тип / стол)': 'Sarlavha (tur / stol)',
  '«СТОЛ 5», «С СОБОЙ», «ДОСТАВКА»':
    '«STOL 5», «OLIB KETISH», «YETKAZIB BERISH»',
  'Выполнен (кто сделал)': 'Bajardi (kim tayyorlagan)',
  'Сотрудник, который отправил позиции на кухню':
    'Pozitsiyalarni oshxonaga yuborgan xodim',
  'Официант (хозяин стола)': 'Ofitsiant (stol egasi)',
  'ОТМЕНЕНО (при отмене)': 'BEKOR QILINDI (bekor qilinganda)',
  'Печатается на талоне отмены': 'Bekor qilish talonida chop etiladi',
  'С СОБОЙ (заголовок)': 'OLIB KETISH (sarlavha)',
  'Печатается для заказов с собой и доставки':
    'Olib ketish va yetkazib berish buyurtmalari uchun chop etiladi',

  // Employees
  'Сотрудник не найден': 'Xodim topilmadi',
  'Нельзя деактивировать собственную учётную запись':
    'Oʻz hisob qaydnomangizni nofaol qilib boʻlmaydi',
  'Процент официанта может изменить только суперадмин':
    'Ofitsiant foizini faqat superadmin oʻzgartira oladi',
  'Укажите, раз в сколько дней выплачивается зарплата':
    'Ish haqi necha kunda bir marta toʻlanishini kiriting',
  'Некорректная дата начала учёта': 'Hisob boshlanish sanasi notoʻgʻri',
  'Условия оплаты сотрудника может изменить только суперадмин':
    'Xodimning ish haqi shartlarini faqat superadmin oʻzgartira oladi',
  'Нельзя удалить собственную учётную запись':
    'Oʻz hisob qaydnomangizni oʻchirib boʻlmaydi',
  'Сотрудник связан с заказами или операциями. Деактивируйте его вместо удаления':
    'Xodim buyurtmalar yoki amallar bilan bogʻliq. Uni oʻchirish oʻrniga nofaol qiling',
  Суперадмин: 'Superadmin',
  'Выберите, как часто выплачивается зарплата':
    'Ish haqi qanchalik tez-tez toʻlanishini tanlang',
  'Период выплаты — целое число дней': 'Toʻlov davri — butun kunlar soni',
  'Период выплаты — от 2 дней': 'Toʻlov davri — kamida 2 kun',
  'Период выплаты — не более 90 дней': 'Toʻlov davri — koʻpi bilan 90 kun',
  'Ставка — число': 'Stavka — son',
  'Ставка не может быть отрицательной': 'Stavka manfiy boʻlishi mumkin emas',
  'Слишком большая ставка': 'Stavka juda katta',
  'Дата начала учёта — в формате ГГГГ-ММ-ДД':
    'Hisob boshlanish sanasi — YYYY-MM-DD formatida',
  'Укажите имя сотрудника': 'Xodimning ismini kiriting',
  'Имя — не более 120 символов': 'Ism — koʻpi bilan 120 ta belgi',
  'Логин — минимум 3 символа': 'Login — kamida 3 ta belgi',
  'Логин — не более 64 символов': 'Login — koʻpi bilan 64 ta belgi',
  'Логин может содержать только латинские буквы, цифры, точку, дефис и подчёркивание':
    'Login faqat lotin harflari, raqamlar, nuqta, defis va pastki chiziqdan iborat boʻlishi mumkin',
  'Пароль — минимум 6 символов': 'Parol — kamida 6 ta belgi',
  'Пароль — не более 128 символов': 'Parol — koʻpi bilan 128 ta belgi',
  'Некорректный номер телефона': 'Telefon raqami notoʻgʻri',
  'Выберите роль': 'Rolni tanlang',
  'Процент официанта — число': 'Ofitsiant foizi — son',
  'Процент официанта не может быть отрицательным':
    'Ofitsiant foizi manfiy boʻlishi mumkin emas',
  'Процент официанта — не более 100': 'Ofitsiant foizi — koʻpi bilan 100',

  // Printers
  'Принтер не найден': 'Printer topilmadi',
  'Выбранный принтер находится в архиве': 'Tanlangan printer arxivda',
  'Укажите IP-адрес сетевого принтера':
    'Tarmoq printerining IP-manzilini kiriting',
  'Принтер с таким названием уже существует':
    'Bunday nomli printer allaqachon mavjud',
  'Принтер назначен блюдам ({count}). Переназначьте их или архивируйте принтер':
    'Printer taomlarga biriktirilgan ({count}). Ularni boshqa printerga biriktiring yoki printerni arxivlang',
  'Принтер «{name}» находится в архиве': '«{name}» printeri arxivda',
  '«{name}» подключён по USB — он печатает через браузер терминала':
    '«{name}» USB orqali ulangan — u terminal brauzeri orqali chop etadi',
  'Нет страниц для печати': 'Chop etish uchun sahifalar yoʻq',
  'Страницы печати принимаются в формате PNG':
    'Chop etish sahifalari PNG formatida qabul qilinadi',
  'Не удалось прочитать страницу печати':
    'Chop etish sahifasini oʻqib boʻlmadi',
  'Проверьте, что он включён и подключён к сети.':
    'Printer yoqilgani va tarmoqqa ulanganini tekshiring.',
  'Принтер «{name}» ({address}) не отвечает.':
    '«{name}» printeri ({address}) javob bermayapti.',
  'Принтер «{name}» ({address}) отклонил подключение.':
    '«{name}» printeri ({address}) ulanishni rad etdi.',
  'Принтер «{name}» ({address}) недоступен в сети.':
    '«{name}» printeri ({address}) tarmoqda mavjud emas.',
  'Принтер «{name}» ({address}) недоступен ({code}).':
    '«{name}» printeriga ({address}) ulanib boʻlmadi ({code}).',
  'Принтер «{name}» ({address}) не успел принять задание.':
    '«{name}» printeri ({address}) vazifani oʻz vaqtida qabul qilmadi.',
  'Укажите название принтера': 'Printer nomini kiriting',
  'Название — не более 60 символов': 'Nomi — koʻpi bilan 60 ta belgi',
  'Выберите тип подключения': 'Ulanish turini tanlang',
  'Укажите IP-адрес или имя принтера':
    'Printerning IP-manzili yoki nomini kiriting',
  'Порт — целое число': 'Port — butun son',
  'Порт — от 1 до 65535': 'Port — 1 dan 65535 gacha',
  'Описание — не более 255 символов': 'Tavsif — koʻpi bilan 255 ta belgi',

  // Audit log: event kinds
  'Отмена заказа': 'Buyurtmani bekor qilish',
  'Отмена блюда': 'Taomni bekor qilish',
  'Восстановление заказа': 'Buyurtmani tiklash',
  'Перенос на другой стол': 'Boshqa stolga koʻchirish',
  'Объединение заказов': 'Buyurtmalarni birlashtirish',
  'Смена официанта': 'Ofitsiantni almashtirish',
  'Смена типа заказа': 'Buyurtma turini oʻzgartirish',
  'Снятие блокировки стола': 'Stol blokirovkasini olib tashlash',
  'Открытие смены': 'Smenani ochish',
  'Закрытие смены': 'Smenani yopish',
  'Приход в кассу': 'Kassaga kirim',
  'Расход из кассы': 'Kassadan chiqim',
  Расход: 'Xarajat',
  'Отмена расхода': 'Xarajatni bekor qilish',
  Списание: 'Hisobdan chiqarish',
  Инвентаризация: 'Inventarizatsiya',
  'Изменение цены': 'Narxni oʻzgartirish',
  'Новый сотрудник': 'Yangi xodim',
  'Изменение сотрудника': 'Xodimni tahrirlash',
  'Смена пароля сотрудника': 'Xodim parolini oʻzgartirish',
  'Удаление сотрудника': 'Xodimni oʻchirish',
  'Новая роль': 'Yangi rol',
  'Изменение роли': 'Rolni tahrirlash',
  'Удаление роли': 'Rolni oʻchirish',
  'Изменение настроек': 'Sozlamalarni oʻzgartirish',
  'Удаление навсегда': 'Butunlay oʻchirish',
  'Некорректное событие': 'Hodisa notoʻgʻri',

  // Settings
  'Настройки чека — объект': 'Chek sozlamalari — obyekt',
  'Укажите название заведения': 'Muassasa nomini kiriting',
  'Название — не более 120 символов': 'Nomi — koʻpi bilan 120 ta belgi',
  'Адрес — не более 255 символов': 'Manzil — koʻpi bilan 255 ta belgi',
  'Шапка чека — не более 500 символов':
    'Chek sarlavhasi — koʻpi bilan 500 ta belgi',
  'Подвал чека — не более 500 символов':
    'Chekning pastki qismi — koʻpi bilan 500 ta belgi',
  'Процент обслуживания — число': 'Xizmat haqi foizi — son',
  'Процент обслуживания не может быть отрицательным':
    'Xizmat haqi foizi manfiy boʻlishi mumkin emas',
  'Процент обслуживания — не более 100': 'Xizmat haqi foizi — koʻpi bilan 100',
  'Неизвестный тип заказа': 'Nomaʼlum buyurtma turi',

  // Payment methods
  'Способ оплаты не найден': 'Toʻlov usuli topilmadi',
  'Способ оплаты «{name}» в архиве': '«{name}» toʻlov usuli arxivda',
  'Нет активного способа оплаты «Наличные» — добавьте его в настройках':
    '«Naqd pul» turidagi faol toʻlov usuli yoʻq — uni sozlamalarda qoʻshing',
  'Способ оплаты с таким названием уже существует':
    'Bunday nomli toʻlov usuli allaqachon mavjud',
  'Тип нельзя изменить: способом уже принимались оплаты. Создайте новый способ оплаты':
    'Turini oʻzgartirib boʻlmaydi: bu usulda toʻlovlar qabul qilingan. Yangi toʻlov usulini yarating',
  'Должен остаться хотя бы один активный способ оплаты':
    'Kamida bitta faol toʻlov usuli qolishi kerak',
  'Способом оплаты уже принимались оплаты или проводились расходы — его можно только архивировать':
    'Bu toʻlov usulida toʻlovlar qabul qilingan yoki xarajatlar oʻtkazilgan — uni faqat arxivlash mumkin',
  'Укажите название способа оплаты': 'Toʻlov usuli nomini kiriting',
  'Выберите тип способа оплаты': 'Toʻlov usuli turini tanlang',

  // Roles
  '«{label}» несовместимо с другими правами — выбирается отдельно':
    '«{label}» boshqa huquqlar bilan birga tanlanmaydi — u alohida tanlanadi',
  'Роль не найдена': 'Rol topilmadi',
  'Роль назначена сотрудникам ({count}). Сначала назначьте им другую роль':
    'Rol xodimlarga tayinlangan ({count}). Avval ularga boshqa rol tayinlang',
  'Укажите название роли': 'Rol nomini kiriting',
  'Название роли — не более 64 символов': 'Rol nomi — koʻpi bilan 64 ta belgi',
  'Неизвестное право доступа': 'Nomaʼlum kirish huquqi',

  // Sign-in and sessions
  'Сессия истекла. Войдите снова': 'Sessiya muddati tugadi. Qaytadan kiring',
  'Неверный логин или пароль': 'Login yoki parol notoʻgʻri',
  'Пароль суперадмина задаётся в файле окружения (.env)':
    'Superadmin paroli muhit faylida (.env) belgilanadi',
  'Текущий пароль указан неверно': 'Joriy parol notoʻgʻri kiritilgan',
  'Новый пароль должен отличаться от текущего':
    'Yangi parol joriy paroldan farq qilishi kerak',
  'Учётная запись отключена. Обратитесь к администратору':
    'Hisob qaydnomasi oʻchirilgan. Administratorga murojaat qiling',
  'Сотруднику не назначена роль. Обратитесь к администратору':
    'Xodimga rol tayinlanmagan. Administratorga murojaat qiling',
  'Введите логин': 'Loginni kiriting',
  'Введите пароль': 'Parolni kiriting',
  'Введите текущий пароль': 'Joriy parolni kiriting',
  'Новый пароль — минимум 6 символов': 'Yangi parol — kamida 6 ta belgi',

  // Images and health check
  'Хранилище изображений недоступно. Попробуйте ещё раз':
    'Rasmlar saqlanadigan xizmat ishlamayapti. Qayta urinib koʻring',
  'Не удалось сохранить изображение в хранилище':
    'Rasmni xizmatga saqlab boʻlmadi',
  'Выберите файл изображения': 'Rasm faylini tanlang',
  'Поддерживаются изображения JPG, PNG и WebP':
    'JPG, PNG va WebP rasmlari qoʻllab-quvvatlanadi',
  'Размер изображения — не более 5 МБ': 'Rasm hajmi — koʻpi bilan 5 MB',
  'Файл повреждён или не является изображением':
    'Fayl shikastlangan yoki rasm emas',
  'База данных недоступна': 'Maʼlumotlar bazasiga ulanib boʻlmadi',
} satisfies Dict;
