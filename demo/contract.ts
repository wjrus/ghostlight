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
