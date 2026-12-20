
import type { WeeklyInsightDataV3 } from '../types/weeklyInsight';
import type { MonthlyInsightData } from '../types/monthlyInsight';

export const SAMPLE_MONTHLY_INSIGHT: MonthlyInsightData = {
  monthStartDate: '2026-06-01',
  monthEndDate: '2026-06-30',
  entryCount: 24,
  lifeContextSummary:
    'June was busy at work, but you made more room for yourself. By the end of the month, walks and books had found their way back into your days.',
  storyline: {
    beginning: {
      period: 'June 1–10',
      summary: 'Deadlines left little room to write.',
      keyQuote: 'It was evening before I knew it.',
      mood: 'busy',
    },
    middle: {
      period: 'June 11–20',
      summary: 'A weekend walk gave you some time to yourself.',
      keyQuote: 'My head feels so much clearer after just half an hour outside.',
      mood: 'reflective',
    },
    end: {
      period: 'June 21–30',
      summary: 'You spent more evenings reading or taking a walk.',
      keyQuote: 'I finally finished a book. I want to remember this feeling.',
      mood: 'growing',
    },
  },
  valueDiscovery: {
    primaryValue: {
      name: 'Time at your own pace',
      evidence: [
        'My head feels so much clearer after just half an hour outside.',
        'I made coffee without rushing and felt good all day.',
      ],
      insight:
        'Having little say over your schedule seems to have been especially tiring.',
    },
    secondaryValues: [
      {
        name: 'Everyday conversations with family',
        briefEvidence: 'You mentioned dinner six times in your highlights.',
      },
      {
        name: 'Small accomplishments',
        briefEvidence: 'You wrote about finishing things more often later in June.',
      },
    ],
    hiddenInsight:
      'A short break seems to help you recharge. Could you keep half an hour to yourself each day?',
  },
  highlights: [
    {
      date: '2026-06-14',
      type: 'turning_point',
      title: 'A walk that cleared your head',
      description:
        'You found a way to unwind in the middle of a busy week. Your entries sounded more hopeful after that.',
      quote: 'My head feels so much clearer after just half an hour outside.',
    },
    {
      date: '2026-06-28',
      type: 'achievement',
      title: 'The evening you finished a book',
      description:
        'Early in June you wondered where the time went. By the end you had made room to read.',
      quote: 'I finally finished a book. I want to remember this feeling.',
    },
  ],
  letterToFutureSelf:
    'Dear future me,\nDo you remember that half-hour walk in June? I was juggling deadlines and wondering how to make time for myself. If things feel hectic again, maybe start with another walk.\nWith love, June 2026',
  growth: {
    improvements: [
      'You made appointments with yourself.',
      'You found ideas for tomorrow in things you wished had gone differently.',
    ],
    challenges: [
      'On busy days, try writing just one line.',
      'Try choosing a time to wind down each evening.',
    ],
    transformation:
      'At the start of June you wrote about having no time. By the end you were describing how you made time.',
  },
  question:
    'Where could you set aside time for yourself next month?',
  generatedAt: '2026-07-01T08:00:00+09:00',
};

export const SAMPLE_WEEKLY_INSIGHT_V3: WeeklyInsightDataV3 = {
  weekStartDate: '2026-07-06',
  weekEndDate: '2026-07-12',
  entryCount: 6,
  good: {
    headline: 'Following through',
    body: 'You left your phone in another room and fell asleep before 11. You also read on four mornings. A quieter routine seems to be taking shape.',
    quotes: [
      { date: '2026-07-06', quote: 'Leave my phone in another room before bed.' },
      { date: '2026-07-07', quote: 'I left my phone in another room and fell asleep before 11.' },
    ],
  },
  change: {
    headline: 'Leaving work at work',
    body: 'A message you put off was on your mind all evening. Could a quick acknowledgment help you switch off?',
    quotes: [{ date: '2026-07-10', quote: 'I put off replying to a work message and thought about it all evening.' }],
  },
  nextWeek: {
    body: 'Pick one idea that feels right for next week.',
    candidates: [
      { title: 'Read for 15 minutes on three mornings', reason: 'Build on the quiet mornings you enjoyed this week.' },
      { title: 'Reply to one pending message in the morning', reason: 'An early reply might help you leave work behind at night.' },
      { title: 'Go for a run on Wednesday', reason: 'You wrote about wanting to run again. Start with one outing.' },
    ],
  },
  generatedAt: '2026-07-13T08:00:00+09:00',
  modelVersion: 'sample',
  schemaVersion: 3,
};
