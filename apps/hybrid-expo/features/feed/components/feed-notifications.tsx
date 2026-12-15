import type { CalendarEvent, CalendarResult } from '../calendar.types';

export function ReminderButton(_props: { event: CalendarEvent }) { return null; }
export function AlertSettings(_props: { slug?: string; name?: string; close?: () => void }) { return null; }
export async function disconnectAlerts(_id: string, _auth: () => Promise<string | null>) {}
export function NotificationListener() { return null; }
export function reconcileReminders(_month: CalendarResult) {}
