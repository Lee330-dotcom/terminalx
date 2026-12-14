/// <reference types="vite/client" />

declare module 'zmodem.js' {
  export interface ZmodemFileDetails {
    name: string
    size: number | null
    mode: number | null
    mtime: Date | null
    serial: number | null
    files_remaining: number | null
    bytes_remaining: number | null
  }

  export interface ZmodemOfferParams {
    name: string
    size: number
    mtime?: Date
    mode?: number
    files_remaining?: number
    bytes_remaining?: number
  }

  export interface ZmodemDetection {
    confirm(): ZmodemSession
    deny(): void
    get_session_role(): 'send' | 'receive'
    is_valid(): boolean
  }

  export interface ZmodemTransfer {
    send(bytes: number[] | Uint8Array): void
    end(bytes?: number[] | Uint8Array): Promise<void>
    get_offset(): number
    get_details(): ZmodemFileDetails
  }

  export interface ZmodemOffer {
    get_details(): ZmodemFileDetails
    accept(opts?: {
      on_input?: 'spool_uint8array' | 'spool_array' | ((octets: Uint8Array) => void)
    }): Promise<Uint8Array[]>
    skip(): void
    on(event: 'input' | 'complete', cb: (octets?: Uint8Array) => void): void
  }

  export interface ZmodemSession {
    type: 'send' | 'receive'
    on(event: 'offer', cb: (offer: ZmodemOffer) => void): void
    on(event: 'session_end' | 'garbage', cb: (...args: unknown[]) => void): void
    start(): Promise<ZmodemOffer | void>
    send_offer(params: ZmodemOfferParams): Promise<ZmodemTransfer | undefined>
    close(): Promise<void>
    abort(): void
    aborted(): boolean
  }

  export interface ZmodemSentryOptions {
    to_terminal(octets: ArrayLike<number>): void
    sender(octets: number[]): void
    on_detect(detection: ZmodemDetection): void
    on_retract(): void
  }

  export class Sentry {
    constructor(opts: ZmodemSentryOptions)
    consume(input: Uint8Array | number[]): void
    get_confirmed_session(): ZmodemSession | null
  }

  const Zmodem: { Sentry: typeof Sentry }
  export default Zmodem
}
