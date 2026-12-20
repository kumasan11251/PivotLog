// Calendar columns stay Monday-first in both languages.
export const EN_WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
export const EN_MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export function monthYear(year: number, month: number, locale: string) {
  return new Date(year, month - 1, 1).toLocaleDateString(locale, { year: 'numeric', month: 'short' });
}

// Treat YYYY-MM-DD as a calendar date, not a UTC instant.
export function periodLabel(start: string, end: string, locale: string) {
  const shortDate = (date: string) => new Date(date + 'T12:00:00').toLocaleDateString(locale, {
    month: 'short', day: 'numeric',
  });
  return shortDate(start) + ' – ' + shortDate(end);
}
