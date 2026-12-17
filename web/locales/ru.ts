import { en, type Translations } from "./en"

// Moonlight screens without a Russian translation retain their English labels.
export const ru: Translations = {
    ...en,
    stream: {
        ...en.stream, connecting:"Подключение", connectionComplete:"Соединение установлено",
        showLogs:"Диагностика", hideLogs:"Скрыть детали", close:"Закрыть", sendKeycode:"Отправить клавишу",
        lockMouse:"Захват мыши", keyboard:"Клавиатура", hideKeyboard:"Скрыть клавиатуру",
        fullscreen:"На весь экран", stats:"Статистика", exit:"Выйти", mouseMode:"Мышь", touchMode:"Касания",
        relative:"Относительно", follow:"Следование", pointAndDrag:"Перетаскивание", touch:"Касание",
        localCursor:"Локальный курсор", selectKeycode:"Выберите клавишу",
        fullscreenUnsupported:"Браузер не поддерживает полноэкранный режим.",
        fullscreenEscapeHint:"Для выхода из полноэкранного режима удерживайте Esc.",
        pointerLockUnsupported:"Браузер не поддерживает захват мыши.",
        autoFullscreenPrompt:"Перейти в полноэкранный режим?"
    },
    common: { ...en.common, openFile: "Выбрать файл", notSelected: "Не выбран" },
    index: { ...en.index, back: "Назад", reload: "Обновить" },
    modal: { ok: "ОК", cancel: "Отмена", login: "Вход в Moonlight Web",
        username: "Имя пользователя", password: "Пароль", passwordAsFile: "Пароль из файла" },
    addHost: { header: "Добавить ПК", address: "Адрес", port: "Порт" }
}

export const fogRu = {
    modes: ["Все", "Популярные", "Новинки", "Экшен", "RPG", "Стратегии", "Гонки", "Приключения", "Казуальные", "Бесплатные", "Мультиплеер", "На двоих"],
    searchGames: "Поиск игр", shortQuery: "Введите хотя бы 3 символа", noGames: "Игры не найдены",
    noPCs: "Для этой игры пока нет компьютеров", reset: "Сбросить фильтры", retry: "Повторить",
    more: "Показать ещё", catalogError: "Не удалось загрузить данные FogHub", gameDetails: "Об игре",
    findPCs: "Найти компьютеры", pcs: "ПК", available: (n: number) => `Доступно на ${n} ПК`, hourly: "/ч",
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
