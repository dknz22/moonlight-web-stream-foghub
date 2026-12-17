import { getCurrentLanguage } from "../i18n"

const ru = {
    all: "Все", saved: "Избранные", search: "Найти ПК по названию", regions: "Все регионы",
    filters: "Фильтры", refresh: "Обновить", title: "Фильтры компьютеров", any: "Без ограничений",
    columns: ["Компьютер", "Регион", "Видеокарта", "Процессор", "Возможности", "Пинг", "Рейтинг", "Цена"],
    limits: ["Максимальный пинг FogHub, мс", "Максимальная цена за час, ₽", "Минимальный рейтинг ПК"],
    sort: "Сортировка", orders: ["Порядок FogHub", "Сначала низкий пинг", "Сначала дешевле", "Сначала высокий рейтинг"],
    cancel: "Отмена", apply: "Применить", reset: "Сбросить", busy: "Занят", ms: "мс", mic: "Микрофон", booking: "Доступно бронирование",
    empty: "Подходящих компьютеров нет", none: "В избранном пока нет компьютеров", login: "Войдите в FogHub для работы с избранным",
    note: "Заметка (необязательно)", add: "Добавить в избранное", save: "Сохранить", remove: "Убрать из избранного",
    conflict: "Заметка изменилась. Обновите данные перед сохранением.", failed: "Не удалось подтвердить изменение. Обновите данные.",
    library: "Игры на этом ПК", find: "Найти игру на этом ПК", total: "ПК в списке", unavailable: "Не удалось загрузить избранное"
}
const en: typeof ru = {
    all: "All", saved: "Favorites", search: "Search PCs by name", regions: "All regions",
    filters: "Filters", refresh: "Refresh", title: "Computer filters", any: "Any",
    columns: ["Computer", "Region", "GPU", "CPU", "Features", "Ping", "Rating", "Price"],
    limits: ["Maximum FogHub ping, ms", "Maximum hourly price, ₽", "Minimum PC rating"],
    sort: "Sort by", orders: ["FogHub order", "Lowest ping first", "Lowest price first", "Highest rating first"],
    cancel: "Cancel", apply: "Apply", reset: "Reset", busy: "Busy", ms: "ms", mic: "Microphone", booking: "Booking supported",
    empty: "No matching computers", none: "No favorite computers yet", login: "Sign in to FogHub to use favorites",
    note: "Note (optional)", add: "Add to favorites", save: "Save", remove: "Remove from favorites",
    conflict: "The note has changed. Refresh before saving.", failed: "Couldn’t confirm the change. Refresh to check.",
    library: "Games on this PC", find: "Find a game on this PC", total: "PCs in list", unavailable: "Couldn’t load favorites"
}
export const pcLabels = getCurrentLanguage() === "ru" ? ru : en
