import type { PerspectiveMessage } from '../constants/perspectives';

// Keep selection, history, icons and display rules in the original catalog.
export const englishPerspectives: Record<string, readonly [string, string]> = {
  'weekends': [
    'Weekends still to come: about {remainingWeekends}',
    'Even a Saturday with no plans is yours to enjoy.',
  ],
  'countdown-meetings': [
    'Two visits a year could mean {remainingTravels} more chances to meet.',
    'Who would you like to see soon?',
  ],
  'countdown-tea': [
    'A cup of tea a day could add up to {remainingDays} cups.',
    'Give the next one your full attention.',
  ],
  'countdown-sunrise': [
    'Sunrises still to come: {remainingDays}',
    'What would you like to wake up to?',
  ],
  'countdown-cooking': [
    'One shared meal a day could mean {remainingDays} meals together.',
    'Who would you invite tonight?',
  ],
  'countdown-deep-talks': [
    'How many more conversations will end in helpless laughter?',
    'Who makes you laugh like that?',
  ],
  'countdown-songs': [
    'What song will stop you in your tracks next?',
    'Leave room for something you haven’t heard.',
  ],
  'sleeps': [
    'Nights still to come: {remainingDays}',
    'How would you like this one to end?',
  ],
  'days-value': [
    'Days still to come: {remainingDays}',
    'This is the only one called today.',
  ],
  'weeks': [
    'Weeks until your target age: {remainingWeeks}',
    'What would make this week special?',
  ],
  'springs': [
    'Springs still to come: {remainingSprings}',
    'Where would you go to see the first blossoms?',
  ],
  'summers': [
    'Summers still to come: {remainingSummers}',
    'What does your perfect summer day feel like?',
  ],
  'autumns': [
    'Autumns still to come: {remainingAutumns}',
    'Which colors would you like to see again?',
  ],
  'winters': [
    'Winters still to come: {remainingWinters}',
    'What keeps you warm on a cold day?',
  ],
  'newyears': [
    'New years still to come: {remainingYears}',
    'What tradition would you like to keep?',
  ],
  'birthdays': [
    'Birthdays still to come: {remainingYears}',
    'How do you want to celebrate this year?',
  ],
  'christmases': [
    'Holiday seasons still to come: about {remainingYears}',
    'Who makes the holidays feel like home?',
  ],
  'countdown-rain': [
    'Rainy seasons still to come: {remainingYears}',
    'What do you enjoy about a day indoors?',
  ],
  'sunsets': [
    'Sunsets still to come: {remainingDays}',
    'Where could you watch the sky change tonight?',
  ],
  'books': [
    'One book a month could mean {remainingMonths} books.',
    'What would you pick up first?',
  ],
  'full-moons': [
    'Full moons still to come: about {remainingMonths}',
    'Can you see the moon tonight?',
  ],
  'heartbeats': [
    'Your heart has been beating all day.',
    'Pause for a moment and feel its rhythm.',
  ],
  'walks': [
    'A daily walk could add up to {remainingDays} walks.',
    'Where would half an hour take you?',
  ],
  'laughs': [
    'Think of the last time you laughed out loud.',
    'Who was there with you?',
  ],
  'one-day-percent': [
    'Today is a drop in an ocean of days.',
    'What would you like to remember about it?',
  ],
  'reframe-breaths': [
    'How many breaths have you noticed today?',
    'Here’s a chance to notice one.',
  ],
  'travels': [
    'Two trips a year could mean {remainingTravels} adventures.',
    'What’s a place you’d love to explore?',
  ],
  'reframe-photos': [
    'One photo a day could give you an album of {remainingDays} pictures.',
    'What belongs on today’s page?',
  ],
  'seasons-total': [
    'Seasons still to come: {remainingSeasons}',
    'What’s changing outside your window?',
  ],
  'reframe-time-scarcity': [
    'Imagine your last week in a place you love.',
    'What would you make time for?',
  ],
  'reframe-cells': [
    'Your body is always changing.',
    'What has stayed with you through the years?',
  ],
  'reframe-spring-growth': [
    'A spring flower begins long before you see it.',
    'What have you been quietly working on?',
  ],
  'reframe-fireflies': [
    'A firefly’s light is easy to miss.',
    'What fleeting moment caught your eye?',
  ],
  'reframe-autumn-colors': [
    'The leaves will turn again, in a different pattern.',
    'Which shade would you remember?',
  ],
  'reframe-snow': [
    'Watch a snowflake settle and melt.',
    'What made today unlike any other day?',
  ],
  'reflection-mirror': [
    'What would the you of ten years ago say about today?',
    'What might surprise them most?',
  ],
  'reflection-letter': [
    'Write a line to your future self.',
    'What do you hope you’ll remember?',
  ],
  'reflection-important': [
    'What deserves more of your time?',
    'Think of one thing you could make room for.',
  ],
  'reflection-regret': [
    'What might you wish you’d done by tomorrow?',
    'There may still be time for a first step.',
  ],
  'reflection-legacy': [
    'What would you like to leave behind?',
    'It could be something someone remembers you saying.',
  ],
  'reflection-now': [
    'Where are you headed right now?',
    'Does that direction still feel right?',
  ],
  'reflection-regret-research': [
    'Is there something you wish you’d tried?',
    'What would make it easier to begin?',
  ],
  'reflection-child': [
    'What would your childhood self think of you today?',
    'Which hopes do you still share?',
  ],
  'reflection-today': [
    'What might you remember about today a year from now?',
    'Save a detail while it’s fresh.',
  ],
  'reflection-hands': [
    'Look at your hands. What did they make today?',
    'Think of something they helped you do.',
  ],
  'reflection-spring': [
    'What’s beginning to grow in you?',
    'It might be an idea you kept through winter.',
  ],
  'reflection-autumn': [
    'What are you ready to let go of?',
    'Picture a leaf drifting to the ground.',
  ],
  'reflection-monday': [
    'How do you want to show up this week?',
    'Choose a word to come back to.',
  ],
  'reflection-wednesday': [
    'You’re halfway through the week.',
    'What would you say to yourself so far?',
  ],
  'reflection-friday': [
    'What stands out from this week?',
    'Give that moment a sentence.',
  ],
  'reflection-weekend': [
    'Weekends still to come: {remainingWeekends}',
    'What would you like to do for yourself today?',
  ],
  'wisdom-seneca': [
    'A day can feel spacious when you spend it well.',
    'Which hour felt that way today?',
  ],
  'wisdom-aurelius': [
    'The present is the part of life in your hands.',
    'What do you want to do with it?',
  ],
  'wisdom-buddha': [
    'Let yesterday rest and tomorrow wait a moment.',
    'What’s right here?',
  ],
  'wisdom-ichigo': [
    'Even familiar faces meet in a new moment each time.',
    'What did you notice about someone today?',
  ],
  'wisdom-dogen': [
    'Where did your time go today?',
    'Which part would you gladly repeat?',
  ],
  'wisdom-kenko': [
    'Think of the different lifetimes all around you.',
    'What might a tree remember about this place?',
  ],
  'wisdom-socrates': [
    'What does living well mean to you?',
    'Look for one example from today.',
  ],
  'wisdom-basho': [
    'Even when you’re resting, your mind can travel.',
    'Where did it take you today?',
  ],
  'wisdom-ryokan': [
    'A falling leaf shows both sides as it turns.',
    'Which side of yourself did you show today?',
  ],
  'wisdom-thich': [
    'A small joy can be easy to overlook.',
    'What did you notice when you slowed down?',
  ],
  'wisdom-okakura': [
    'An ordinary cup can be beautiful.',
    'What familiar object caught your eye?',
  ],
  'wisdom-thoreau': [
    'What makes you feel fully alive?',
    'When did you last do it?',
  ],
  'wisdom-proust': [
    'Try looking at a familiar place with fresh eyes.',
    'What would a visitor notice?',
  ],
  'wisdom-manyoshu': [
    'A boat moves on and its wake fades.',
    'What traces of today are still with you?',
  ],
  'wisdom-juko': [
    'A cloud passing over the moon makes you look twice.',
    'What did you appreciate after a pause?',
  ],
  'wisdom-unmon': [
    'Even a difficult day can hold something worth keeping.',
    'Was there a moment of relief?',
  ],
  'wisdom-nikon': [
    'Come back to this instant.',
    'What can you feel beneath your fingers?',
  ],
  'wisdom-kankyakka': [
    'Look at what’s right at your feet.',
    'What have you walked past lately?',
  ],
  'wisdom-issa': [
    'Dew disappears, and we still care about it.',
    'What do you treasure even though it won’t last?',
  ],
  'wisdom-santoka': [
    'Beyond each green hill lies another.',
    'What keeps you curious about the path ahead?',
  ],
  'wisdom-chomei': [
    'A river keeps its name as the water changes.',
    'What has changed in you lately?',
  ],
  'wisdom-kenko-flowers': [
    'A flower is worth seeing before and after it blooms.',
    'What unfinished thing do you enjoy?',
  ],
  'wisdom-heraclitus': [
    'Return to a familiar stream and the water is new.',
    'How has a familiar routine changed?',
  ],
  'wisdom-jobs': [
    'Knowing time is limited can clarify a choice.',
    'What feels important now?',
  ],
  'wisdom-epictetus': [
    'What happened, and what did you tell yourself about it?',
    'Try writing each in a separate sentence.',
  ],
  'wisdom-montaigne': [
    'There’s an art to living an ordinary day well.',
    'What did you do with care?',
  ],
  'wisdom-shiki': [
    'A bite of fruit, a bell in the distance.',
    'Which two sensations belong together in your memory?',
  ],
  'wisdom-tanizaki': [
    'Shadows give a room its shape.',
    'Where did light fall today?',
  ],
  'awareness-now': [
    'You’re here, reading these words.',
    'Take a second to feel what that’s like.',
  ],
  'awareness-body': [
    'Where are you holding tension?',
    'See if you can soften it a little.',
  ],
  'awareness-sound': [
    'What can you hear right now?',
    'Listen for the quietest sound.',
  ],
  'awareness-breath': [
    'Notice the breath you’re taking.',
    'Let it come and go in its own time.',
  ],
  'awareness-sky': [
    'Look up at the sky.',
    'What shape are the clouds making?',
  ],
  'awareness-age': [
    'You’re {currentAge} today.',
    'What feels possible at this age?',
  ],
  'awareness-everyday': [
    'Today comes around just once.',
    'What’s one thing you’d like to notice?',
  ],
  'awareness-halfway': [
    'You’ve traveled {progressPercent}% of the way to your target age.',
    'What are you proud of along the way?',
  ],
  'awareness-choices': [
    'Small choices shape a day.',
    'Which choice felt most like you?',
  ],
  'awareness-morning': [
    'If today were a page, how far down would you be?',
    'What might the next line say?',
  ],
  'awareness-season-change': [
    'Can you feel the air changing?',
    'Look for a first sign of the next season.',
  ],
  'awareness-summer-night': [
    'On a summer evening, the world can feel close.',
    'What sounds carry through an open window?',
  ],
  'awareness-autumn-light': [
    'Autumn light makes long shadows.',
    'Where do they reach this afternoon?',
  ],
  'awareness-winter-warmth': [
    'Hold a warm drink on a cold day.',
    'Feel the heat in your hands.',
  ],
  'gratitude-morning': [
    'Think back to your first waking moment.',
    'What greeted you this morning?',
  ],
  'gratitude-people': [
    'Whose face comes to mind today?',
    'What do you appreciate about them?',
  ],
  'gratitude-ordinary': [
    'An uneventful day can be a gift.',
    'Which quiet routine would you miss?',
  ],
  'gratitude-body': [
    'What did your body help you do today?',
    'Give it a moment of appreciation.',
  ],
  'gratitude-meal': [
    'Take your time with the next bite.',
    'Which flavor comes through first?',
  ],
  'gratitude-thanks': [
    'Is there a thank-you you haven’t said yet?',
    'Who would you like to hear it?',
  ],
  'gratitude-home': [
    'Where can you put your shoulders down?',
    'What makes that place feel safe?',
  ],
  'gratitude-connection': [
    'Everyone you meet has a story.',
    'Whose story would you like to hear?',
  ],
  'gratitude-learn': [
    'What do you know today that you didn’t know yesterday?',
    'Where did you learn it?',
  ],
  'gratitude-water': [
    'Think of the last glass of water you drank.',
    'How did it feel to quench your thirst?',
  ],
  'gratitude-health': [
    'What felt comfortable today?',
    'Even a short break counts.',
  ],
  'gratitude-quiet': [
    'Did you find a quiet moment today?',
    'What made it possible?',
  ],
  'gratitude-aging': [
    'Which small pleasure means more to you now than it used to?',
    'How did you come to appreciate it?',
  ],
  'gratitude-spring-warmth': [
    'Remember the first warm day after a long winter.',
    'What helped you through the colder days?',
  ],
  'gratitude-summer-life': [
    'What comes to life in the summer sun?',
    'Where do you feel that energy?',
  ],
  'gratitude-autumn-harvest': [
    'What have you tended this year?',
    'Look for a small sign of growth.',
  ],
  'gratitude-winter-lights': [
    'A little light stands out on a dark evening.',
    'What brightened your day?',
  ],
  'action-diary-invite': [
    'Try capturing today in three lines.',
    'One line is a fine place to start.',
  ],
  'action-diary-one-word': [
    'What single word describes your day?',
    'You could leave it at that.',
  ],
  'action-contact': [
    'Send a quick hello to someone you miss.',
    'A simple “How are you?” can open a door.',
  ],
  'action-pause': [
    'Leave five minutes unplanned today.',
    'What happens when you let them be empty?',
  ],
  'action-walk': [
    'Try a short walk without looking at your phone.',
    'What do you notice along the way?',
  ],
  'action-thanks-today': [
    'Say one thank-you out loud today.',
    'Tell someone exactly what helped.',
  ],
  'action-tidy': [
    'Put one small thing in order.',
    'A clear corner of a desk is enough.',
  ],
  'action-listen': [
    'Listen to someone all the way through.',
    'Leave a little space before you answer.',
  ],
  'action-diary-done': [
    'You made time to reflect today.',
    'Let that be enough.',
  ],
  'action-photo': [
    'Take a photo of something that moved you today.',
    'It can be just for you.',
  ],
  'action-peak-end': [
    'How would you like to close the day?',
    'Choose one small thing to end on.',
  ],
  'action-gratitude-research': [
    'Write down something that went well.',
    'What helped it happen?',
  ],
  'action-monday': [
    'Choose one thing you’d like to do this week.',
    'When might you start?',
  ],
  'action-friday': [
    'Give yourself credit for this week.',
    'What took effort, even if nobody noticed?',
  ],
  'action-saturday': [
    'Make a little time for something you’ve been curious about.',
    'How could you try it today?',
  ],
  'action-sunday': [
    'Do something kind for next week’s you.',
    'What would make Monday a little easier?',
  ],
  'action-streak-start': [
    'There’s no right way to start a journal.',
    'Write the first thing that comes to mind.',
  ],
  'action-streak-restart': [
    'Welcome back.',
    'You can pick up right here.',
  ],
  'action-streak-early': [
    'You wrote yesterday and you’re here again.',
    'What’s different today?',
  ],
  'action-streak-3': [
    'You’ve written for {streakDays} days in a row.',
    'What’s helping you come back?',
  ],
  'action-streak-week': [
    'You’ve kept a journal for {streakDays} days straight.',
    'Read an earlier entry and see what’s changed.',
  ],
  'action-streak-2week': [
    'You’ve made time to write for {streakDays} days in a row.',
    'What do you enjoy about the habit?',
  ],
  'action-streak-month': [
    'Your last {streakDays} days have a story.',
    'Which page would you revisit?',
  ],
  'action-streak-100': [
    'You’ve collected {streakDays} days of entries.',
    'What can you see now that you couldn’t at the start?',
  ],
};

export function localizePerspective(message: PerspectiveMessage, english: boolean): PerspectiveMessage {
  const copy = english && englishPerspectives[message.id];
  return copy ? { ...message, template: copy[0], subtext: copy[1] } : message;
}
