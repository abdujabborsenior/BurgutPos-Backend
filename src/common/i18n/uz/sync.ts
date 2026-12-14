import type { Dict } from '../t';

/** Russian → Uzbek (Latin): computers that work without the internet. */
export default {
  'Подключение компьютера': 'Kompyuterni ulash',
  'Отключение компьютера': 'Kompyuterni uzish',
  'Компьютер не найден': 'Kompyuter topilmadi',
  Компьютер: 'Kompyuter',
  'Укажите название компьютера': 'Kompyuter nomini kiriting',
  'Название компьютера — не более 60 символов':
    'Kompyuter nomi — koʻpi bilan 60 ta belgi',
  'Запись не найдена': 'Yozuv topilmadi',
  'Связь восстанавливается. Повторите через несколько секунд':
    'Aloqa tiklanmoqda. Bir necha soniyadan keyin takrorlang',
  'Нет интернета. Меню, цены, сотрудников и настройки можно менять, когда связь появится':
    'Internet yoʻq. Menyu, narxlar, xodimlar va sozlamalarni aloqa tiklangach oʻzgartirish mumkin',
  // What two computers did differently
  'отменить блюда: {items}': 'taomlarni bekor qilish: {items}',
  'изменить скидку': 'chegirmani oʻzgartirish',
  'отменить заказ': 'buyurtmani bekor qilish',
  'объединить с другим заказом': 'boshqa buyurtma bilan birlashtirish',
  'восстановить заказ': 'buyurtmani tiklash',
  'изменить заказ': 'buyurtmani oʻzgartirish',
  'Два заказа за одним столом': 'Bitta stolda ikkita buyurtma',
  'Стол {table}: заказы #{other} и #{number} открыты на разных компьютерах. Сохранены оба':
    'Stol {table}: #{other} va #{number} buyurtmalar turli kompyuterlarda ochilgan. Ikkalasi ham saqlandi',
  'Если это одни и те же гости, объедините заказы; если заказ введён дважды, отмените лишний':
    'Mehmonlar bir xil boʻlsa, buyurtmalarni birlashtiring; buyurtma ikki marta kiritilgan boʻlsa, ortiqchasini bekor qiling',
  'Заказ закрыт дважды': 'Buyurtma ikki marta yopilgan',
  'Заказ #{number} закрыт на двух компьютерах. Учтена первая оплата: {total}, {by}. Вторая не учтена: {payments}, {otherBy}':
    '#{number} buyurtma ikkita kompyuterda yopilgan. Birinchi toʻlov hisobga olindi: {total}, {by}. Ikkinchisi hisobga olinmadi: {payments}, {otherBy}',
  'Проверьте, не взяли ли деньги дважды: лишнее верните гостю или внесите в кассу':
    'Pul ikki marta olinmaganini tekshiring: ortiqchasini mehmonga qaytaring yoki kassaga kirim qiling',
  'Отменённый заказ оплачен': 'Bekor qilingan buyurtma toʻlangan',
  'Заказ #{number} отменил(а) {by}, а на другом компьютере его оплатили: {total}, {otherBy}. Учтена оплата':
    '#{number} buyurtmani {by} bekor qilgan, boshqa kompyuterda esa u toʻlangan: {total}, {otherBy}. Toʻlov hisobga olindi',
  'Если заказ отменили правильно, восстановите и отмените его':
    'Buyurtma toʻgʻri bekor qilingan boʻlsa, uni tiklang va bekor qiling',
  'Блюда добавлены в закрытый заказ': 'Yopilgan buyurtmaga taom qoʻshilgan',
  'Заказ #{number} уже был закрыт на другом компьютере, когда в него добавили: {items}. Для этих блюд открыт заказ #{late}, {total}':
    '#{number} buyurtmaga {items} qoʻshilganda, u boshqa kompyuterda yopilgan edi. Bu taomlar uchun #{late} buyurtma ochildi, {total}',
  'Возьмите оплату за новый заказ или отмените его':
    'Yangi buyurtma uchun toʻlov oling yoki uni bekor qiling',
  'Изменение закрытого заказа': 'Yopilgan buyurtmaga oʻzgartirish',
  'Заказ #{number} ({status}) закрыли на одном компьютере, а на другом хотели {action}. Изменение не внесено':
    '#{number} buyurtma ({status}) bitta kompyuterda yopilgan, boshqasidagi amal esa bajarilmadi: {action}',
  'Если изменение нужно, восстановите заказ и внесите его':
    'Oʻzgartirish kerak boʻlsa, buyurtmani tiklang va uni kiriting',
  'Сумма заказа не сходится с блюдами':
    'Buyurtma summasi taomlarga toʻgʻri kelmaydi',
  'Заказ #{number}: оплачено блюд на {paid}, в заказе блюд на {lines}':
    '#{number} buyurtma: toʻlangan taomlar {paid}, buyurtmadagi taomlar {lines}',
  'Откройте заказ и проверьте список блюд':
    'Buyurtmani oching va taomlar roʻyxatini tekshiring',
  'Смена открыта дважды': 'Smena ikki marta ochilgan',
  'На двух компьютерах открыли по смене. Осталась одна: открыл(а) {by}, в кассе {cash}. Продажи второй ({otherBy}, в кассе {otherCash}) вошли в неё':
    'Ikkita kompyuterda alohida smena ochilgan. Bittasi qoldi: {by} ochgan, kassada {cash}. Ikkinchisining savdolari ({otherBy}, kassada {otherCash}) unga qoʻshildi',
  'Если во второй кассе были свои деньги, внесите их приходом в кассу':
    'Ikkinchi kassada alohida pul boʻlgan boʻlsa, uni kassaga kirim qiling',
  'Закрытие смены не учтено': 'Smena yopilishi hisobga olinmadi',
  'На одном компьютере закрыли смену ({by}, в кассе {cash}), но остальные ещё работают в ней. Смена открыта':
    'Bitta kompyuterda smena yopilgan ({by}, kassada {cash}), lekin qolganlar hali unda ishlamoqda. Smena ochiq',
  'Закройте смену в конце дня, как обычно':
    'Smenani odatdagidek kun oxirida yoping',
  'Смена закрыта дважды': 'Smena ikki marta yopilgan',
  'Смену закрыли на двух компьютерах. Учтён первый пересчёт кассы: {cash}, {by}. Второй: {otherCash}, {otherBy}':
    'Smena ikkita kompyuterda yopilgan. Kassaning birinchi sanogʻi hisobga olindi: {cash}, {by}. Ikkinchisi: {otherCash}, {otherBy}',
  'Сверьте деньги в кассе с отчётом по смене':
    'Kassadagi pulni smena hisoboti bilan solishtiring',
  'Закрытая смена пересчитана': 'Yopilgan smena qayta hisoblandi',
  'После закрытия смены пришли продажи другого компьютера. Выручка: было {revenue}, стало {newRevenue}. В кассе должно быть: было {cash}, стало {newCash}':
    'Smena yopilgach, boshqa kompyuterning savdolari keldi. Tushum: {revenue} edi, {newRevenue} boʻldi. Kassada boʻlishi kerak: {cash} edi, {newCash} boʻldi',
  'Зарплата выдана дважды': 'Ish haqi ikki marta berilgan',
  '{employee}: {amount} за {from} — {to} и {otherAmount} за {otherFrom} — {otherTo}. Выплаты сделаны на разных компьютерах':
    '{employee}: {from} — {to} uchun {amount} va {otherFrom} — {otherTo} uchun {otherAmount}. Toʻlovlar turli kompyuterlarda qilingan',
  'Если деньги выдали один раз, отмените лишнюю выплату':
    'Pul bir marta berilgan boʻlsa, ortiqcha toʻlovni bekor qiling',
  'Действие не удалось перенести': 'Amalni koʻchirib boʻlmadi',
  'Одно действие этого компьютера не записалось на сервер. Его данные сохранены':
    'Bu kompyuterdagi bitta amal serverga yozilmadi. Uning maʼlumotlari saqlangan',
  'Сообщите разработчику и проверьте заказы этого времени':
    'Dasturchiga xabar bering va shu vaqtdagi buyurtmalarni tekshiring',
} satisfies Dict;
