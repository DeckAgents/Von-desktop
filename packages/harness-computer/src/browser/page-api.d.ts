interface DeckAICursorApi {
  move(x: number, y: number, label?: string): void
  click(x: number, y: number, label?: string): void
  type(label: string): void
  hide(): void
}

declare global {
  interface Window {
    __deckAI?: DeckAICursorApi
  }
}

export {}
