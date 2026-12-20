import {
  CELEBRATION_MESSAGES, MILESTONE_MESSAGES, RESTART_MESSAGES, TOTAL_MILESTONE_MESSAGES,
} from '../constants/home';

interface ToastMessage { emoji: string; text: string; subtext: string }
interface MilestoneMessage { emoji: string; title: string; subtitle: string }

// Same order as the Japanese lists, so a message keeps its meaning and emoji in both languages.
export const EN_CELEBRATIONS: [string, string][] = [
  ['Today is on the page', 'One more page for your future self to read'],
  ['Today’s entry is saved', 'Well done for today'],
  ['You gave today a shape', 'Rest well tonight'],
  ['One more page', 'Each one shows you a little more of yourself'],
  ['Today is written down', 'Tomorrow may feel a little lighter'],
  ['A small day, now remembered', 'Over time, small days become a bigger picture'],
  ['You made time to look back', 'A few minutes can change tomorrow'],
  ['Another day added', 'See you here tomorrow'],
];

export const EN_RESTARTS: [string, string][] = [
  ['Welcome back', 'The days you rested are part of your time too'],
  ['Starting again, right here', 'You can begin as many times as you like'],
  ['Your journal is moving again', 'The quiet days are yours as well'],
  ['It’s been a while', 'A gap doesn’t erase what you’ve written'],
  ['Pick up where you left off', 'Breaks are part of the story'],
];

export const EN_STREAKS: Record<number, [string, string]> = {
  3: ['3 days in a row', 'Looking back is becoming part of your day'],
  7: ['7 days, every day', 'A whole week of you is on the page'],
  14: ['14 days in a row', 'Two weeks of making time for yourself'],
  30: ['30 days, every day', 'A month of days has gathered here'],
  100: ['100 days in a row', 'A hundred days of you live here'],
  365: ['365 days, every day', 'A full year of your life is in these pages'],
};

export const EN_TOTALS: Record<number, [string, string]> = {
  10: ['10 days recorded', 'Ten days of you are already here'],
  50: ['50 days recorded', 'Fifty days have quietly added up'],
  100: ['100 days recorded', 'A hundred days you took time to look at'],
  200: ['200 days recorded', 'Looking back has become part of you'],
  365: ['365 days recorded', 'A year’s worth of life is in this journal'],
  500: ['500 days recorded', 'Five hundred days of you live here'],
  1000: ['1,000 days recorded', 'A thousand days. That’s hard to put into words'],
};

/** Translate the message that was already drawn, so switching language never redraws it at random. */
export function localizeCelebration(message: ToastMessage, english: boolean): ToastMessage {
  if (!english) return message;
  const find = (list: readonly ToastMessage[], copy: [string, string][]) =>
    copy[list.findIndex(item => item.text === message.text)];
  const copy = find(CELEBRATION_MESSAGES, EN_CELEBRATIONS) ?? find(RESTART_MESSAGES, EN_RESTARTS);
  return copy ? { emoji: message.emoji, text: copy[0], subtext: copy[1] } : message;
}

export function milestoneMessageFor(
  streak: number | null, total: number | null, english: boolean
): MilestoneMessage | null {
  const days = streak || total;
  if (!days) return null;
  const message = (streak ? MILESTONE_MESSAGES : TOTAL_MILESTONE_MESSAGES)[days];
  if (!message) return null;
  const copy = english ? (streak ? EN_STREAKS : EN_TOTALS)[days] : undefined;
  return copy ? { emoji: message.emoji, title: copy[0], subtitle: copy[1] } : message;
}
