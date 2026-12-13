export type AlertPreferences = { stories: boolean; activity: boolean; entities: string[] }
export type PreferenceRequest = AlertPreferences & { installation: string; token: string }
export type AlertTarget =
  | { kind: 'story'; slug: string }
  | { kind: 'activity'; mint: string }
  | { kind: 'calendar'; eventId: string; day: string }
  | { kind: 'latest'; updateId: string }
