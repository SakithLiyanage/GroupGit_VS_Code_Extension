import { DeadlineInfo } from './types';

const DAY = 24 * 60 * 60 * 1000;
const HOUR = 60 * 60 * 1000;
/** Deadlines this close (or closer) get the warning colour and the "prepare now" nudge. */
export const DEADLINE_WARN_DAYS = 3;

/**
 * Parses "YYYY-MM-DD" (due at the end of that day) or "YYYY-MM-DD HH:MM" / "YYYY-MM-DDTHH:MM",
 * in local time. Returns undefined for anything else, including impossible dates (2027-02-30).
 */
export function parseDeadline(value: string): { date: Date; hasTime: boolean } | undefined {
  const m = /^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{2}):(\d{2}))?$/.exec(value.trim());
  if (!m) {
    return undefined;
  }
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const hasTime = m[4] !== undefined;
  const [h, mi] = hasTime ? [Number(m[4]), Number(m[5])] : [23, 59];
  if (h > 23 || mi > 59) {
    return undefined;
  }
  const date = new Date(y, mo - 1, d, h, mi, hasTime ? 0 : 59);
  if (date.getFullYear() !== y || date.getMonth() !== mo - 1 || date.getDate() !== d) {
    return undefined;
  }
  return { date, hasTime };
}

function plural(n: number, word: string): string {
  return `${n} ${word}${n === 1 ? '' : 's'}`;
}

/** Countdown text and colour for the sidebar. Undefined when no (valid) deadline is set. */
export function describeDeadline(value: string | undefined, now: Date = new Date()): DeadlineInfo | undefined {
  if (!value || !value.trim()) {
    return undefined;
  }
  const parsed = parseDeadline(value);
  if (!parsed) {
    return undefined;
  }
  const { date, hasTime } = parsed;
  const ms = date.getTime() - now.getTime();
  const dueText = date.toLocaleString(undefined, {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    ...(hasTime ? { hour: '2-digit', minute: '2-digit' } : {}),
  });

  if (ms < 0) {
    const late = -ms;
    const label = late < DAY ? `Overdue by ${plural(Math.max(1, Math.floor(late / HOUR)), 'hour')}` : `Overdue by ${plural(Math.floor(late / DAY), 'day')}`;
    return { value, label, dueText, tone: 'danger', overdue: true };
  }
  if (ms < DAY) {
    const hours = Math.floor(ms / HOUR);
    return { value, label: hours < 1 ? 'Due in under an hour' : `Due in ${plural(hours, 'hour')}`, dueText, tone: 'danger', overdue: false };
  }
  const days = Math.ceil(ms / DAY);
  return { value, label: `Due in ${plural(days, 'day')}`, dueText, tone: days <= DEADLINE_WARN_DAYS ? 'warn' : 'info', overdue: false };
}
