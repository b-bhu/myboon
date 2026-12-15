export type PriceRule = {
  id: string
  asset: 'BTC' | 'SOL'
  direction: 'above' | 'below'
  usd: number
  armed: boolean
}
export type AlertPreferences = {
  stories: boolean
  activity: boolean
  entities: string[]
  general?: boolean
  prices?: boolean
  rules?: PriceRule[]
  timezone?: string
}
export type PreferenceRequest = AlertPreferences & { installation: string; token: string }
export type NotificationHistoryItem = {
  id: string
  title: string
  body: string
  at: number
  data: Record<string, string>
}
export type AlertTarget =
  | { kind: 'story'; slug: string }
  | { kind: 'activity'; mint: string }
  | { kind: 'calendar'; eventId: string; day: string }
  | { kind: 'latest'; updateId: string }
