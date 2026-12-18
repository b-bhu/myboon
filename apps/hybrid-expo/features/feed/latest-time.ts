const dateFormat = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short' });
const pad = (n: number) => String(n).padStart(2, '0');

export function latestDay(ms: number) {
  return dateFormat.format(ms);
}

export function latestClock(ms: number) {
  const date = new Date(ms);
  return pad(date.getHours()) + ':' + pad(date.getMinutes());
}

// Include the offset at the report's instant, including across DST changes.
export function latestZone(ms: number) {
  const minutes = -new Date(ms).getTimezoneOffset();
  return 'GMT' + (minutes < 0 ? '-' : '+') + Math.floor(Math.abs(minutes) / 60) + ':' + pad(Math.abs(minutes) % 60);
}

export function latestStamp(ms: number) {
  return latestDay(ms) + ' · ' + latestClock(ms) + ' ' + latestZone(ms);
}
