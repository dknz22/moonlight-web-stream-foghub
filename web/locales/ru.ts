import { en, type Translations } from "./en"

// Moonlight screens without a Russian translation retain their English labels.
export const ru: Translations = {
    ...en,
    common: { ...en.common, openFile: "Выбрать файл", notSelected: "Не выбран" },
    index: { ...en.index, back: "Назад", reload: "Обновить" },
    modal: { ok: "ОК", cancel: "Отмена", login: "Вход в Moonlight Web",
        username: "Имя пользователя", password: "Пароль", passwordAsFile: "Пароль из файла" },
    addHost: { header: "Добавить ПК", address: "Адрес", port: "Порт" }
}

export const fogRu = {
    home: "Главная", catalog: "Каталог FogHub", games: "Игры", computers: "Компьютеры",
    profile: "Профиль", mine: "Мои компьютеры", add: "Добавить ПК", login: "Войти",
    logout: "Выйти", admin: "Администрирование", settings: "Настройки трансляции",
    about: "О приложении", back: "Назад", cloud: "Выбрать облачный ПК",
    hint: "Для подключения своего ПК запустите на нём Apollo или Sunshine.",
    soon: "Раздел в разработке", offline: "Не в сети", online: "В сети",
    pair: "Создать пару", open: "Открыть приложения", local: "Свой компьютер",
    loading: "Загрузка…", error: "Не удалось получить данные. Обновите страницу.",
    info: "Веб-клиент FogHub на базе Moonlight Web. Для подключения своего ПК войдите в FogHub.",
    denied: "Добавление ПК недоступно для этой роли"
}
