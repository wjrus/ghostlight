export interface StageChannel {
  name: string
  topic: string
  members: { nick: string; prefix: string }[]
}

export interface StageNetwork {
  id: string
  name: string
  host: string
  port: number
  nick: string
  online: boolean
  connecting: boolean
  error?: string
  channels: StageChannel[]
  queries: string[]
}

export interface StageLine {
  id: number
  networkId: string
  target: string
  nick: string
  text: string
  at: number
  action: boolean
  self: boolean
  system?: boolean
}

export interface StageState {
  nick: string
  online: boolean
  members: string[]
  account?: string
  networks: StageNetwork[]
  messages: StageLine[]
}
