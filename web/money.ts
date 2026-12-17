import { getCurrentLanguage } from "./i18n"

const language = getCurrentLanguage()
const rubles = new Intl.NumberFormat(language, { style: "currency", currency: "RUB", minimumFractionDigits: 0 })
const withKopecks = new Intl.NumberFormat(language, { style: "currency", currency: "RUB", minimumFractionDigits: 2 })

export function money(kopecks?: number, fixed = false) {
    if (kopecks == null) return "—"
    const format = fixed || kopecks % 100 !== 0 ? withKopecks : rubles
    return format.format(kopecks / 100)
}
