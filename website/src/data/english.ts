import { SITE_PATHS } from '../lib/site';

export const faq = [
  [
    'What does the life clock count down to?',
    'You choose a target age. PivotLog uses your birthday to show the time until that birthday in years, weeks or days. It does not predict how long you will live.',
  ],
  [
    'Can I use PivotLog for free?',
    'Yes. You can write daily entries, use the life clock and widgets, and save up to three wishes and three insights in Life Notes. The free plan includes three daily AI insights and one weekly AI reflection per month.',
  ],
  [
    'What does Premium add?',
    'Premium includes monthly reflections, more AI reflections, unlimited Life Notes, one photo per journal day and cover photos for wishes. Check your local App Store or Google Play listing for subscription prices.',
  ],
  [
    'Can I journal without AI?',
    'Yes. AI is optional. If you opt in and request a reflection, PivotLog sends journal text, age and target age information to Anthropic. Weekly reflections also use habits, weekly goals and completion status. See the Privacy Policy for details and how to withdraw consent.',
  ],
  [
    'Can I see the countdown on my Home Screen?',
    'Yes. Add a PivotLog widget to keep the time to your target age in view between journal entries.',
  ],
  [
    'Which devices and languages are supported?',
    'PivotLog is available for iPhone and Android. Switch between English and Japanese in Settings. Your existing entries stay in the language you wrote them in.',
  ],
];

export const guides = [
  {
    slug: 'life-in-weeks',
    title: 'How many weeks do I have left?',
    description:
      'Count the weeks to a birthday you choose, then use a life calendar to plan something you want to do together.',
    sections: [
      [
        'Count to a birthday',
        'Choose a birthday that gives you a useful perspective. It could be your 40th, your 80th or simply your next one. Subtract today’s date from that date and divide the number of days by seven. Round down for complete weeks.',
      ],
      [
        'A worked example',
        'From January 1, 2026 to January 1, 2036 there are 3,652 days, including two leap days. That gives you 521 full weeks and five days. Multiplying ten years by 52 would miss nearly two weeks. The calculator uses the actual time between now and local midnight on the target birthday.',
      ],
      [
        'Read a life calendar',
        'In a typical life calendar, each row represents a year and each square represents a week. A 52-square row covers 364 days, so treat the grid as a sketch. For a specific date, use the countdown.',
      ],
      [
        'Count the occasions you care about',
        'Suppose your family meets for a long lunch every other month. In ten years that gives you around 60 lunches. If that feels surprisingly small, pick a date for the next one. In PivotLog, save “Sunday lunch with everyone” as a wish and “Send two dates to the group” as this week’s goal.',
      ],
    ],
  },
  {
    slug: 'memento-mori-app',
    title: 'A gentle memento mori practice for your phone',
    description: 'Use a life countdown as a quiet reminder to notice what deserves your attention today.',
    sections: [
      [
        'What is a memento mori app?',
        'Memento mori means “remember that you will die.” A memento mori app brings that reminder into ordinary moments. In PivotLog, a clock counts down to an age you choose, and a short journal gives you a place to decide what to do with today.',
      ],
      [
        'Choose when to look',
        'Try checking the clock once, just before you open your calendar on Monday. PivotLog blurs the numbers the first time you open the app each day. Tap when you want to see them. If a distant birthday feels overwhelming, choose a nearer milestone.',
      ],
      [
        'Give one ordinary moment a place',
        'Imagine you keep putting off a call to an old friend. Looking at the weeks ahead, you realize that the call matters more to you than another evening of scrolling. Write “Call Sam on the walk home” under tomorrow’s question. Put the call on your calendar while the idea is fresh.',
      ],
      [
        'Review the reminder after a week',
        'Look back through your entries. Did seeing the clock change a decision you made? If you liked the reminder, try a Home Screen widget. If the numbers were distracting, leave the widget off and keep the evening question.',
      ],
    ],
  },
  {
    slug: 'daily-reflection-questions',
    title: 'Three daily reflection questions with journal examples',
    description:
      'Try a one-line answer to each of three prompts, even on days when it feels like nothing happened.',
    sections: [
      [
        'What went well today?',
        '“I ate lunch outside and listened to the rain under the awning.” A small detail gives you something specific to remember. If you feel stuck, think of a moment you would happily repeat.',
      ],
      [
        'What would you do differently?',
        '“I checked messages before breakfast and rushed through the morning. I’d leave my phone charging until I’ve eaten.” Describe a choice you can change the next time the same situation comes up.',
      ],
      [
        'What matters tomorrow?',
        '“I want an unhurried breakfast with my daughter.” Give your answer a time or a place. In this example, putting two bowls on the table tonight makes tomorrow’s plan easier.',
      ],
      [
        'How to review seven entries',
        'Read only your answers to the first question. Underline something that appears twice. If both moments involved eating away from your desk, choose one lunch break to protect next week. You can do this yourself or opt into a weekly AI reflection in PivotLog.',
      ],
    ],
  },
  {
    slug: 'bucket-list-to-action',
    title: 'Turn a bucket list idea into a goal for this week',
    description: 'Follow one wish from a blank page to a small, concrete action you can finish by Sunday.',
    sections: [
      [
        'Start with the experience',
        '“Learn Spanish” can sit on a list for years. Try writing the scene you want instead. “Order breakfast in Spanish and understand the reply on my trip next spring.” Save that scene as a wish in Life Notes.',
      ],
      [
        'Find the first unknown',
        'What would the server ask you? Write down one next step, such as “Find a short café conversation with a transcript.” You can finish that step without choosing a course or planning the whole trip.',
      ],
      [
        'Separate a goal from a habit',
        'A weekly goal has a finish line. “Record myself ordering breakfast by Sunday” is a goal. “Listen to the conversation while making coffee” is a habit. PivotLog lets you track up to three weekly goals and three daily habits. Start with one of each.',
      ],
      [
        'Decide what to carry forward',
        'On Sunday, play the recording. If you can order comfortably, try answering a follow-up question next week. If you never pressed record, shrink the task to one sentence. If your plans changed, let the goal end and choose another wish.',
      ],
    ],
  },
];

export const guidePath = (slug: string) => SITE_PATHS.articlesEn + '/' + slug;
export const languagePairs = [
  [SITE_PATHS.home, SITE_PATHS.homeEn],
  [SITE_PATHS.lifeCountdownTool, SITE_PATHS.toolEn],
  [SITE_PATHS.articles, SITE_PATHS.articlesEn],
] as const;
