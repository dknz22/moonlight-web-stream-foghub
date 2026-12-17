import { getCurrentLanguage } from "../i18n"

const ru = {
    login: "Логин", password: "Пароль", signIn: "Войти", title: "Вход в FogHub",
    signup: "Создать аккаунт", register: "Регистрация", forgot: "Забыли пароль?",
    back: "Вернуться ко входу", agree: "Принимаю пользовательское соглашение, оферту и политику обработки персональных данных FogHub",
    terms: "Условия регистрации", optional: "Дополнительные данные", region: "ID региона",
    referral: "Реферальный код или промоник", only: "Скрыть МТС Fogplay",
    length: "От 8 до 20 символов", code: "Код подтверждения", confirm: "Подтвердить",
    second: "Подтверждение входа", expired: "Код устарел. Войдите заново.",
    sent: "Введите код, полученный от FogHub.", incorrect: "Неверный код. Попробуйте ещё раз.",
    credentials: "Неверный логин или пароль.", invalid: "Проверьте введённые данные.",
    checkPassword: "FogHub отклонил пароль. Проверьте раскладку и автозаполнение.",
    checkLogin: "FogHub отклонил логин. Проверьте, какой аккаунт выбран.",
    rejected: "FogHub отклонил запрос на вход. Проверьте данные аккаунта.",
    limit: "Слишком много попыток. Попробуйте позже.", unavailable: "Не удалось связаться с FogHub. Попробуйте позже.",
    restore: "Восстановление пароля", send: "Получить ссылку", token: "Ссылка или токен восстановления",
    delivery: "FogHub отправит ссылку в Telegram или VK, привязанный к аккаунту.",
    have: "У меня есть ссылка или токен", check: "Проверьте сообщения в Telegram или VK.",
    reset: "Сменить пароль", newPassword: "Новый пароль", changed: "Пароль изменён. Войдите с новым паролем.",
    registered: "Аккаунт создан. Теперь можно войти.", wait: "Подождите…",
    balance: "Баланс", refresh: "Обновить профиль", logout: "Выйти на этом устройстве",
    denied: "Доступ к профилю ограничен.", retry: "Повторить", session: "Сессия истекла. Войдите заново.",
    show: "Показать пароль", hide: "Скрыть пароль"
}

const en: typeof ru = {
    login: "Username", password: "Password", signIn: "Sign in", title: "Sign in to FogHub",
    signup: "Create account", register: "Registration", forgot: "Forgot password?",
    back: "Back to sign in", agree: "I accept the FogHub user agreement, offer and personal data policy",
    terms: "Registration terms", optional: "Optional details", region: "Region ID",
    referral: "Referral code or promo nickname", only: "Hide MTS Fogplay",
    length: "Use 8 to 20 characters", code: "Confirmation code", confirm: "Confirm",
    second: "Confirm sign in", expired: "Code expired. Sign in again.",
    sent: "Enter the code you received from FogHub.", incorrect: "Incorrect code. Try again.",
    credentials: "Incorrect username or password.", invalid: "Check your details.",
    checkPassword: "FogHub rejected the password. Check your keyboard layout and autofill.",
    checkLogin: "FogHub rejected the username. Check the selected account.",
    rejected: "FogHub rejected the sign-in request. Check your account details.",
    limit: "Too many attempts. Try again later.", unavailable: "Could not reach FogHub. Try again later.",
    restore: "Reset password", send: "Send reset link", token: "Reset link or token",
    delivery: "FogHub will send a link to the Telegram or VK account linked to your profile.",
    have: "Use a reset link or token", check: "Check your messages in Telegram or VK.",
    reset: "Set new password", newPassword: "New password", changed: "Password changed. Sign in with your new password.",
    registered: "Account created. You can now sign in.", wait: "Please wait…",
    balance: "Balance", refresh: "Refresh profile", logout: "Sign out on this device",
    denied: "Profile access is restricted.", retry: "Retry", session: "Session expired. Sign in again.",
    show: "Show password", hide: "Hide password"
}

export const accountLabels = getCurrentLanguage() === "ru" ? ru : en
