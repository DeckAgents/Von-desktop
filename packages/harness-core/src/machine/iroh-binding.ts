export interface IrohBuilder {
  applyMinimal(): void
  bindAddr(addr: string): void
  applyN0DisableRelay(): void
  applyN0(): void
  relayMode(mode: unknown): void
  secretKey(seed: number[]): void
  alpns(alpns: number[][]): void
  bind(): Promise<IrohEndpoint>
}

export interface IrohPathInfo {
  readonly isSelected: boolean
  readonly isRelay: boolean
  readonly rttMs: number
}

export interface IrohBiStream {
  readonly send: {
    writeAll(data: number[]): Promise<void>
    finish(): Promise<void>
    stopped(): Promise<void>
  }
  readonly recv: {
    read(chunk: number): Promise<Uint8Array | number[]>
  }
}

export interface IrohConnection {
  close(code: bigint, reason: number[]): void
  acceptBi(): Promise<IrohBiStream>
  paths(): IrohPathInfo[]
}

export interface IrohIncoming {
  accept(): Promise<{ connect(): Promise<IrohConnection> }>
  refuse(): Promise<void>
}

export interface IrohEndpoint {
  acceptNext(): Promise<IrohIncoming | null | undefined>
  close(): Promise<void>
}

export interface Binding {
  readonly Endpoint: {
    builder(): IrohBuilder
  }
  readonly EndpointAddr: unknown
  readonly EndpointId: unknown
  readonly RelayMode: {
    customFromUrls(urls: string[]): unknown
  }
}

export default async (): Promise<Binding | undefined> => undefined
