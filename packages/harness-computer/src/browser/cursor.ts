/**
 * Runs before any page script and keeps a Deck-owned cursor in a closed shadow root. The page cannot style,
 * re-parent, or read it, so nothing it draws competes with the page's own pointer and the visitor's real mouse
 * never moves.
 */
export const CURSOR_SCRIPT = `(() => {
  if (window.__deckAI) return
  const ACCENT = "#2f6df6"
  let host
  let pointer
  let ripple
  let pill
  let labelTimer

  const mount = () => {
    if (host && host.isConnected) return true
    const root = document.documentElement
    if (!root) return false
    host = document.createElement("div")
    host.id = "deck-ai-cursor"
    host.dataset.clicks = "0"
    Object.assign(host.style, {
      position: "fixed",
      left: "0",
      top: "0",
      width: "0",
      height: "0",
      zIndex: "2147483647",
      pointerEvents: "none",
    })
    const shadow = host.attachShadow({ mode: "closed" })

    pointer = document.createElement("div")
    Object.assign(pointer.style, {
      position: "fixed",
      left: "0",
      top: "0",
      width: "26px",
      height: "26px",
      transform: "translate3d(-120px, -120px, 0)",
      transition: "transform 220ms cubic-bezier(0.22, 1, 0.36, 1)",
      willChange: "transform",
      filter: "drop-shadow(0 2px 4px rgba(6, 12, 30, 0.45))",
    })
    const ns = "http://www.w3.org/2000/svg"
    const svg = document.createElementNS(ns, "svg")
    svg.setAttribute("viewBox", "0 0 26 26")
    svg.setAttribute("width", "26")
    svg.setAttribute("height", "26")
    const path = document.createElementNS(ns, "path")
    path.setAttribute("d", "M4 2.5L20.5 12.2l-7.1 1.3-3.4 6.5L4 2.5z")
    path.setAttribute("fill", ACCENT)
    path.setAttribute("stroke", "#ffffff")
    path.setAttribute("stroke-width", "1.6")
    path.setAttribute("stroke-linejoin", "round")
    svg.appendChild(path)
    pointer.appendChild(svg)

    ripple = document.createElement("div")
    Object.assign(ripple.style, {
      position: "fixed",
      left: "0",
      top: "0",
      width: "34px",
      height: "34px",
      marginLeft: "-17px",
      marginTop: "-17px",
      borderRadius: "50%",
      border: "2px solid " + ACCENT,
      opacity: "0",
    })

    pill = document.createElement("div")
    Object.assign(pill.style, {
      position: "fixed",
      left: "50%",
      bottom: "18px",
      transform: "translateX(-50%)",
      maxWidth: "70vw",
      padding: "6px 12px",
      borderRadius: "999px",
      background: "rgba(12, 18, 34, 0.86)",
      color: "#f4f7ff",
      font: "500 12px/1.4 ui-sans-serif, system-ui, -apple-system, Segoe UI, sans-serif",
      letterSpacing: "0.01em",
      whiteSpace: "nowrap",
      overflow: "hidden",
      textOverflow: "ellipsis",
      opacity: "0",
      transition: "opacity 160ms ease-out",
    })

    shadow.append(pointer, ripple, pill)
    root.appendChild(host)
    return true
  }

  const say = (label) => {
    if (!label) return
    if (host) host.dataset.action = label
    pill.textContent = label
    pill.style.opacity = "1"
    clearTimeout(labelTimer)
    labelTimer = setTimeout(() => {
      pill.style.opacity = "0"
    }, 1800)
  }

  const place = (x, y) => {
    if (host) {
      host.dataset.x = String(Math.round(x))
      host.dataset.y = String(Math.round(y))
    }
    pointer.style.transform = "translate3d(" + (x - 3) + "px, " + (y - 2) + "px, 0)"
  }

  window.__deckAI = {
    move(x, y, label) {
      if (!mount()) return
      place(x, y)
      say(label)
    },
    click(x, y, label) {
      if (!mount()) return
      place(x, y)
      if (host) {
        host.dataset.clicks = String(Number(host.dataset.clicks || "0") + 1)
      }
      say(label)
      ripple.style.left = x + "px"
      ripple.style.top = y + "px"
      ripple.animate(
        [
          { transform: "scale(0.25)", opacity: 0.85 },
          { transform: "scale(1.7)", opacity: 0 },
        ],
        { duration: 520, easing: "cubic-bezier(0.22, 1, 0.36, 1)" },
      )
    },
    type(label) {
      if (!mount()) return
      say(label)
    },
    hide() {
      if (!pill) return
      pill.style.opacity = "0"
    },
  }
})()`
