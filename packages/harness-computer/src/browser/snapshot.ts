export interface SnapshotResult {
  readonly tree: string
  readonly count: number
}

/** Addresses a snapshot entry. `snapshotInPage` is serialized into the page, so it repeats the literal. */
export const REF_ATTRIBUTE = "data-deck-ref"

/**
 * Serialized into the page, so it may only use its argument. Interactive elements get a `data-deck-ref` attribute the
 * action tools address, which keeps a ref stable until the next snapshot renumbers the page.
 */
export const snapshotInPage = (input: { readonly limit: number }): SnapshotResult => {
  const REF = "data-deck-ref"
  const SKIP = new Set([
    "script",
    "style",
    "noscript",
    "template",
    "meta",
    "link",
    "head",
    "base",
    "title",
    "path",
    "g",
    "defs",
    "clippath",
    "svg",
    "canvas",
  ])
  const INTERACTIVE = new Set([
    "button",
    "link",
    "textbox",
    "searchbox",
    "checkbox",
    "radio",
    "combobox",
    "option",
    "menuitem",
    "menuitemcheckbox",
    "menuitemradio",
    "tab",
    "switch",
    "slider",
    "spinbutton",
  ])
  const ROLES: Record<string, string> = {
    a: "link",
    button: "button",
    select: "combobox",
    textarea: "textbox",
    h1: "heading",
    h2: "heading",
    h3: "heading",
    h4: "heading",
    h5: "heading",
    h6: "heading",
    img: "img",
    ul: "list",
    ol: "list",
    li: "listitem",
    table: "table",
    tr: "row",
    td: "cell",
    th: "columnheader",
    form: "form",
    nav: "navigation",
    main: "main",
    header: "banner",
    footer: "contentinfo",
    aside: "complementary",
    dialog: "dialog",
    label: "label",
    iframe: "iframe",
    video: "video",
    audio: "audio",
  }
  const MAX_DEPTH = 22
  const MAX_NAME = 120

  const lines = new Array<string>()
  let assigned = 0

  const clean = (value: string | null | undefined) =>
    (value ?? "").replace(/\s+/g, " ").trim().slice(0, MAX_NAME)

  const roleOf = (el: Element) => {
    const explicit = el.getAttribute("role")
    if (explicit) return explicit.trim().split(/\s+/)[0] ?? explicit
    const tag = el.tagName.toLowerCase()
    if (tag === "input") {
      const type = (el.getAttribute("type") ?? "text").toLowerCase()
      if (type === "checkbox") return "checkbox"
      if (type === "radio") return "radio"
      if (type === "submit" || type === "button" || type === "reset" || type === "image" || type === "file")
        return "button"
      if (type === "search") return "searchbox"
      if (type === "range") return "slider"
      if (type === "number") return "spinbutton"
      return "textbox"
    }
    if (tag === "a") return el.hasAttribute("href") ? "link" : "generic"
    return ROLES[tag] ?? "generic"
  }

  const nameOf = (el: Element, role: string) => {
    const labelledby = el.getAttribute("aria-labelledby")
    if (labelledby) {
      const joined = labelledby
        .split(/\s+/)
        .map((id) => document.getElementById(id)?.textContent ?? "")
        .join(" ")
      const value = clean(joined)
      if (value) return value
    }
    const aria = clean(el.getAttribute("aria-label"))
    if (aria) return aria
    if (el instanceof HTMLImageElement) return clean(el.alt)
    if (el instanceof HTMLInputElement) {
      if (role === "checkbox" || role === "radio") return el.checked ? "checked" : "unchecked"
      const placeholder = clean(el.getAttribute("placeholder")) || clean(el.getAttribute("title"))
      if (placeholder) return placeholder
      return clean(el.value) || clean(el.getAttribute("name"))
    }
    if (el instanceof HTMLTextAreaElement) return clean(el.getAttribute("placeholder")) || clean(el.value)
    if (el instanceof HTMLSelectElement) return clean(el.getAttribute("name"))
    const title = clean(el.getAttribute("title"))
    if (title) return title
    if (
      role === "link" ||
      role === "button" ||
      role === "heading" ||
      role === "cell" ||
      role === "columnheader" ||
      role === "option" ||
      role === "listitem" ||
      role === "tab" ||
      role === "menuitem"
    )
      return el instanceof HTMLElement ? clean(el.innerText) : clean(el.textContent)
    return ""
  }

  const fieldOf = (el: Element, role: string) => {
    if (role !== "textbox" && role !== "searchbox" && role !== "combobox" && role !== "spinbutton") return ""
    if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement || el instanceof HTMLSelectElement) {
      const value = clean(el.value)
      return value ? ` value="${value}"` : ""
    }
    return ""
  }

  const walk = (el: Element, depth: number) => {
    if (lines.length >= input.limit || depth > MAX_DEPTH) return
    if (SKIP.has(el.tagName.toLowerCase())) return
    if (el.getAttribute("aria-hidden") === "true") return
    const style = getComputedStyle(el)
    if (style.display === "none" || style.visibility === "hidden") return
    const rect = el.getBoundingClientRect()
    if (rect.width === 0 && rect.height === 0 && el.tagName.toLowerCase() !== "option") return

    const role = roleOf(el)
    const label = nameOf(el, role)
    const actionable = INTERACTIVE.has(role) || role === "img" || role === "iframe" || role === "video"
    const worth = actionable || (label !== "" && role !== "generic")
    let ref: string | undefined
    if (worth && actionable) {
      assigned += 1
      ref = `e${assigned}`
      el.setAttribute(REF, ref)
    }
    if (worth) {
      const line = `${"  ".repeat(depth)}- ${role}${label ? ` "${label}"` : ""}${fieldOf(el, role)}${ref ? ` [ref=${ref}]` : ""}`
      lines.push(line)
    }
    for (const child of Array.from(el.children)) walk(child, depth + (worth ? 1 : 0))
    if (el.shadowRoot) for (const child of Array.from(el.shadowRoot.children)) walk(child, depth + 1)
  }

  for (const child of Array.from(document.body?.children ?? [])) walk(child, 0)

  return { tree: lines.join("\n"), count: assigned }
}
