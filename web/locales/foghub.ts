import { fogRu } from "./ru"
import { getCurrentLanguage } from "../i18n"

const fogEn: typeof fogRu = {
    home: "Home", catalog: "FogHub catalog", games: "Games", computers: "Computers",
    profile: "Profile", mine: "My computers", add: "Add PC", login: "Sign in",
    logout: "Sign out", admin: "Administration", settings: "Stream settings",
    about: "About", back: "Back", cloud: "Choose a cloud PC",
    hint: "To connect your own PC, run Apollo or Sunshine on it.",
    soon: "Coming soon", offline: "Offline", online: "Online",
    pair: "Pair", open: "Open apps", local: "Personal computer",
    loading: "Loading…", error: "Could not load data. Refresh the page.",
    info: "FogHub is built on Moonlight Web. Sign in to FogHub to connect your own PC.",
    denied: "Your role cannot add computers"
}

export function fogLabels() {
    return getCurrentLanguage() === "ru" ? fogRu : fogEn
}
