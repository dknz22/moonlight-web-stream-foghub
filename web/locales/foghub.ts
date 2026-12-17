import { fogRu } from "./ru"
import { getCurrentLanguage } from "../i18n"

const fogEn: typeof fogRu = {
    modes: ["All", "Popular", "New releases", "Action", "RPG", "Strategy", "Racing", "Adventure", "Casual", "Free to play", "Multiplayer", "Two-player"],
    searchGames: "Search games", shortQuery: "Enter at least 3 characters", noGames: "No games found",
    noPCs: "No computers for this game yet", reset: "Reset filters", retry: "Retry",
    more: "Load more", catalogError: "Couldn’t load FogHub data", gameDetails: "Game details",
    findPCs: "Find computers", pcs: "PCs", available: n => `Available on ${n} PC${n === 1 ? "" : "s"}`, hourly: "/h",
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
