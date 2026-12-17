export function element<K extends keyof HTMLElementTagNameMap>(tag: K, cls = "", text = "") {
    const node = document.createElement(tag)
    node.className = cls
    node.textContent = text
    return node
}

export function button(label: string, run: () => void, cls = "") {
    const node = element("button", cls, label)
    node.type = "button"
    node.onclick = run
    return node
}

export function link(href: string, label: string, cls = "") {
    const node = element("a", cls, label)
    node.href = href
    return node
}
