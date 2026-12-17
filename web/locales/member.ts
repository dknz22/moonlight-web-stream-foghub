import { getCurrentLanguage } from "../i18n"

const ru = {
    settings: "Редактировать профиль", notifications: "Уведомления", recent: "Последние сессии", history: "История сессий",
    all: "Вся история", session: "Сессия", start: "Начало", end: "Окончание", cost: "Стоимость", status: "Статус",
    time: "Время", computer: "Компьютер", game: "Игра", statuses: ["Любой", "Активна", "Завершена"],
    review: "Отзыв о сессии", rate: "Оценить сессию", rating: "Ваша оценка", comment: "Комментарий", answer: "Ответ",
    saveReview: "Сохранить отзыв", changed: "Отзыв изменился на другом устройстве. Обновите страницу перед сохранением.",
    save: "Сохранить изменения", saved: "Сохранено", uncertain: "Не удалось подтвердить сохранение. Обновите данные.",
    interval: "Интервал обновления плагина, мин", resume: "Разрешить продолжение в Moonlight",
    factor: "Запрашивать код входа при привязанном Telegram или VK", optional: "необязательно",
    groups: ["Избранное", "Сохранения", "Сессии и компьютеры"],
    flags: ["Избранные компьютеры", "Избранные игры", "Проверка сохранений", "Облачные сохранения", "Начало и конец сессии", "Статус ПК в FogHub"],
    operations: "Операции", types: ["Любой", "Пополнение", "Оплата сессии"], type: "Тип операции", date: "Дата операции",
    available: "На счёте", topup: "Пополнить баланс", plans: "Пополнение", amount: "К зачислению", choose: "Выберите тариф",
    bonus: "Бонус", receipt: "Email для чека", due: "К оплате", pay: "Перейти к оплате", provider: "Открыть страницу оплаты",
    check: "Проверить баланс", verify: "После оплаты проверьте зачисление в операциях.",
    mismatch: "Сумма счёта отличается от выбранной. Проверьте сумму перед переходом.",
    paymentUnknown: "Создание счёта не подтверждено. Проверьте операции перед новой попыткой.",
    page: (n:number, total:number) => `Страница ${n} из ${total}`, next: "Далее", empty: "Нет данных", from: "Дата начала", to: "Дата окончания"
}
const en: typeof ru = {
    settings: "Edit profile", notifications: "Notifications", recent: "Recent sessions", history: "Session history",
    all: "All sessions", session: "Session", start: "Started", end: "Ended", cost: "Cost", status: "Status",
    time: "Time", computer: "Computer", game: "Game", statuses: ["Any", "Active", "Completed"],
    review: "Session review", rate: "Rate session", rating: "Your rating", comment: "Comment", answer: "Reply",
    saveReview: "Save review", changed: "This review changed on another device. Refresh before saving.",
    save: "Save changes", saved: "Saved", uncertain: "Couldn’t confirm the changes. Refresh to check.",
    interval: "Plugin refresh interval, min", resume: "Enable Resume in Moonlight",
    factor: "Require a sign-in code when Telegram or VK is linked", optional: "optional",
    groups: ["Favorites", "Saves", "Sessions and PCs"],
    flags: ["Favorite PCs", "Favorite games", "Save checks", "Cloud saves", "Session starts and ends", "PC status reports to FogHub"],
    operations: "Transactions", types: ["Any", "Top-up", "Session payment"], type: "Transaction type", date: "Transaction date",
    available: "Available balance", topup: "Top up balance", plans: "Top up", amount: "Amount to be credited", choose: "Choose an amount",
    bonus: "Bonus", receipt: "Email for receipt", due: "Amount to pay", pay: "Continue to payment", provider: "Open payment page",
    check: "Check balance", verify: "Check your transactions after payment to confirm the credit.",
    mismatch: "The invoice differs from your selection. Check the amount before continuing.",
    paymentUnknown: "Couldn’t confirm invoice creation. Check transactions before trying again.",
    page: (n,total) => `Page ${n} of ${total}`, next: "Next", empty: "No records", from: "Start date", to: "End date"
}
export const memberLabels = getCurrentLanguage() === "ru" ? ru : en
