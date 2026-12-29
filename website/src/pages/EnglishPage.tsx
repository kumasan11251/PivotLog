import { useEffect, useState } from 'react';
import { ArrowRight } from 'lucide-react';
import { StoreBadge } from '../components/common';
import { faq, guides, guidePath, languagePairs } from '../data/english';
import { SITE_PATHS as paths } from '../lib/site';
import { calculateLifeCountdown } from './tools/LifeCountdownToolPage';
import './english.css';

function Downloads() {
  return (
    <div className="flex flex-wrap gap-3 my-6">
      <StoreBadge platform="ios" english />
      <StoreBadge platform="android" english />
    </div>
  );
}

function Calculator() {
  const [birthday, setBirthday] = useState('');
  const [age, setAge] = useState('80');
  const [now, setNow] = useState<Date | null>(null);
  useEffect(() => {
    if (!birthday) return;
    const timer = window.setInterval(() => setNow(new Date()), 1000);
    return () => window.clearInterval(timer);
  }, [birthday]);
  const result =
    birthday && now && age
      ? calculateLifeCountdown({
          birthdayValue: birthday,
          targetAge: Number(age),
          now,
        })
      : null;
  const messages = {
    incomplete: 'Enter your date of birth and target age to see your countdown.',
    'invalid-age': 'Choose a whole number from 1 to 120.',
    'future-birthday': 'Enter a date of birth no later than today.',
    reached: 'You’ve reached this birthday. Try a later one.',
  };
  const days = (result?.remainingMs ?? 0) / 86400000;
  return (
    <section className="reading">
      <p className="eyebrow">Free life countdown calculator</p>
      <h1>How many weeks do I have left?</h1>
      <p>Choose a birthday to count down to. This is a planning tool. It cannot predict your lifespan.</p>
      <div className="calculation">
        <div className="grid gap-4 sm:grid-cols-2">
          <label>
            Date of birth
            <input type="date" value={birthday} onChange={(e) => { setBirthday(e.target.value); setNow(new Date()); }} />
          </label>
          <label>
            Target age
            <input type="number" min="1" max="120" value={age} onChange={(e) => setAge(e.target.value)} />
          </label>
        </div>
        <button
          className="underline"
          onClick={() => {
            setNow(new Date());
            setBirthday('1990-01-01');
            setAge('80');
          }}
        >
          Try an example
        </button>
        <div role="status">
          {result?.status === 'ok' ? (
            <>
              <h2>{Math.floor(days / 7).toLocaleString('en-US')} full weeks</h2>
              <p>
                {Math.floor(days).toLocaleString('en-US')} full days until{' '}
                {result.targetDate?.toLocaleDateString('en-US', { dateStyle: 'long' })}
              </p>
              <progress aria-label="Time elapsed" max="100" value={result.progress} />
              <p>
                {result.progress.toFixed(2)}% of the time from birth to age {age} has passed.
              </p>
            </>
          ) : (
            <p>{messages[result?.status ?? 'incomplete']}</p>
          )}
        </div>
        {result?.status === 'ok' && (
          <p role="timer">
            {Math.floor(result.remainingMs / 1000).toLocaleString('en-US')} seconds remaining
          </p>
        )}
        <small>Your inputs stay in this browser. PivotLog never saves or sends them.</small>
      </div>
      <h2>How the calculation works</h2>
      <p>
        We count down to midnight in your local time zone on your target birthday. Each full week is seven
        24-hour days. For February 29 birthdays we use February 28 in years without a leap day.
      </p>
      <p>
        What would you like to do with the next seven days? Add a PivotLog widget to see your countdown and
        choose one goal for this week.
      </p>
      <Downloads />
    </section>
  );
}

const features = [
  [
    '02-journal',
    'What made today worth remembering?',
    'Answer three questions in a line each. What went well today? What would you do differently? What matters tomorrow?',
    'A journal entry about calling Mom and putting the phone away',
  ],
  [
    '03-ai',
    'Pick up a thread in your journal.',
    'With your permission, AI can read your entry and offer an observation and a question. You can also look back over the week together.',
    'An optional AI reflection on giving a conversation your full attention',
  ],
  [
    '04-wish',
    'Give a wish a place in your week.',
    'Save a wish in Life Notes, choose one next step and make it a weekly goal. Track up to three goals a week and three habits a day.',
    'A wish to see the northern lights with Mom and a first step of asking about travel dates',
  ],
];

function Home() {
  return (
    <>
      <section className="english-hero">
        <div>
          <p className="eyebrow">Life clock &amp; journal · iPhone &amp; Android</p>
          <h1>
            See the time you have left.
            <br />
            <em>Make today count.</em>
          </h1>
          <p>
            PivotLog pairs a countdown to an age you choose with a three-question journal. See your weeks
            ahead, reflect on today and decide what matters tomorrow.
          </p>
          <Downloads />
          <a className="more" href={paths.toolEn}>
            Try the free life countdown calculator <ArrowRight size={18} />
          </a>
        </div>
        <img
          className="screen"
          src="/images/en/01-weeks.png"
          alt="PivotLog life clock showing 2,245 weeks remaining and a life progress grid"
          width="1122"
          height="1326"
        />
      </section>
      <section className="features-en">
        {features.map(([file, title, description, alt]) => (
          <div key={file}>
            <img loading="lazy" src={'/images/en/' + file + '.png'} alt={alt} />
            <h2>{title}</h2>
            <p>{description}</p>
          </div>
        ))}
      </section>
      <section className="reading" id="faq">
        <h2>Frequently asked questions</h2>
        {faq.map(([question, answer]) => (
          <details key={question}>
            <summary>{question}</summary>
            <p>{answer}</p>
          </details>
        ))}
        <a className="more" href={paths.privacyEn}>
          Privacy Policy <ArrowRight size={16} />
        </a>
      </section>
    </>
  );
}

export function EnglishPage({ path }: { path: string }) {
  const article = guides.find((item) => guidePath(item.slug) === path);
  const japanese = languagePairs.find((pair) => pair[1] === path)?.[0] ?? paths.articles;
  const Heading = path === paths.articlesEn ? 'h1' : 'h2';
  return (
    <div className="english" lang="en">
      <header>
        <a className="wordmark" href={paths.homeEn}>
          <img src="/images/app/mark.png" alt="" width="36" height="36" />
          PivotLog
        </a>
        <nav>
          <a href={paths.toolEn}>Calculator</a>
          <a href={paths.articlesEn}>Guides</a>
          <a href={japanese} lang="ja">
            日本語
          </a>
        </nav>
      </header>
      <main>
        {path === paths.homeEn && <Home />}
        {path === paths.toolEn && <Calculator />}
        {article && (
          <article className="reading">
            <a className="eyebrow" href={paths.articlesEn}>
              PivotLog guides
            </a>
            <h1>{article.title}</h1>
            <p>{article.description}</p>
            {article.sections.map(([title, body]) => (
              <section key={title}>
                <h2>{title}</h2>
                <p>{body}</p>
              </section>
            ))}
            <a className="more" href={paths.toolEn}>
              Calculate your weeks <ArrowRight size={18} />
            </a>
            <Downloads />
          </article>
        )}
        <section className="reading">
          <Heading>{article ? 'Keep reading' : 'PivotLog guides'}</Heading>
          {guides
            .filter((item) => item !== article)
            .map((item) => (
              <a className="guide" key={item.slug} href={guidePath(item.slug)}>
                {item.title}
                <ArrowRight size={20} />
              </a>
            ))}
        </section>
      </main>
      <footer>
        <a href={paths.homeEn}>PivotLog</a>
        <a href={paths.homeEn + '#faq'}>FAQ</a>
        <a href={paths.privacyEn}>Privacy Policy</a>
        <a href={paths.termsEn}>Terms of Use</a>
        <a href={paths.accountDeletionEn}>Delete account</a>
        <small className="block w-full text-center text-xs">We count page views and store clicks by traffic source. We use no visitor IDs and keep only the source category in this tab.</small>
      </footer>
    </div>
  );
}
