import { normalizeLanguage } from "../i18n"

const ru = {
    pad:"Экранный геймпад", padUnavailable:"Геймпад недоступен", touchpad:"Тачпад", title:"Трансляция", display:"Изображение и звук", input:"Управление", session:"Сеанс",
    bitrate:"Битрейт", unit:"Мбит/с", volume:"Громкость", apply:"Применить и переподключиться",
    retry:"Переподключиться", disconnect:"Отключиться", finish:"Завершить аренду",
    billing:"При отключении оплата аренды продолжится.", confirm:"Завершить аренду и остановить игру? Несохранённые данные могут быть потеряны.",
    cancel:"Отмена", pending:"Проверяем завершение аренды…", ended:"Аренда завершена",
    unknown:"Завершение не подтверждено. Проверьте статус аренды и историю.", status:"К аренде",
    preparing:"Подключаемся к компьютеру…", starting:"Запускаем приложение…", video:"Настраиваем видео и звук…",
    failed:"Не удалось подключиться", lost:"Соединение прервано", check:"Проверьте сеть и доступность ПК.",
    codec:"Браузер не поддерживает выбранный видеорежим. Попробуйте H.264.",
    endedStream:"ПК завершил трансляцию.", close:"Свернуть меню", open:"Меню трансляции",
    audioOff:"Звук недоступен", leave:"Выйти", wait:"Переподключение…"
}
const en:typeof ru = {
    pad:"On-screen gamepad", padUnavailable:"Gamepad unavailable", touchpad:"Touchpad", title:"Stream", display:"Video and audio", input:"Controls", session:"Session",
    bitrate:"Bitrate", unit:"Mbps", volume:"Volume", apply:"Apply and reconnect",
    retry:"Reconnect", disconnect:"Disconnect", finish:"End rental",
    billing:"Billing continues when you disconnect.", confirm:"End the rental and stop the game? Unsaved progress may be lost.",
    cancel:"Cancel", pending:"Checking rental status…", ended:"Rental ended",
    unknown:"Could not confirm the end of the rental. Check your rental status and history.", status:"View rental",
    preparing:"Connecting to the computer…", starting:"Starting the application…", video:"Setting up video and audio…",
    failed:"Could not connect", lost:"Connection lost", check:"Check your network and PC availability.",
    codec:"Your browser does not support this video mode. Try H.264.",
    endedStream:"The PC ended the stream.", close:"Collapse menu", open:"Stream menu",
    audioOff:"Audio unavailable", leave:"Exit", wait:"Reconnecting…"
}
export const playerLabels = () => normalizeLanguage(document.documentElement.lang)==="ru" ? ru : en
