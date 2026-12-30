import { InjectionToken } from '@angular/core';
import type { Day } from '../../../shared/day.ts';

// Keeps a number and what it counts on one line.
export const NBSP = ' ';

export const MONTHS: readonly string[] = [
  'януари',
  'февруари',
  'март',
  'април',
  'май',
  'юни',
  'юли',
  'август',
  'септември',
  'октомври',
  'ноември',
  'декември',
];

export const SHORT_MONTHS: readonly string[] = [
  'ян',
  'фев',
  'март',
  'апр',
  'май',
  'юни',
  'юли',
  'авг',
  'сеп',
  'окт',
  'ное',
  'дек',
];

const WEEKDAYS: readonly string[] = [
  'неделя',
  'понеделник',
  'вторник',
  'сряда',
  'четвъртък',
  'петък',
  'събота',
];

// The reader's own calendar date.
export const TODAY = new InjectionToken<() => Day>('TODAY', {
  providedIn: 'root',
  factory: () => () => {
    const now = new Date();
    const two = (number: number): string => String(number).padStart(2, '0');
    return `${now.getFullYear()}-${two(now.getMonth() + 1)}-${two(now.getDate())}`;
  },
});

// From 0 for January.
export function monthOf(day: Day): number {
  return Number(day.slice(5, 7)) - 1;
}

export function dayWords(day: Day, months = MONTHS): string {
  return `${Number(day.slice(8))}${NBSP}${months[monthOf(day)]}`;
}

export function weekdayOf(day: Day): string {
  return WEEKDAYS[new Date(`${day}T00:00:00Z`).getUTCDay()] ?? '';
}
