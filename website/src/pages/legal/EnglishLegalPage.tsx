import { SITE_PATHS } from '../../lib/site';
import { LegalSection as Section, LegalParagraph as P, LegalLink as Link } from './LegalLayout';

const email = 'kumasan.11251@gmail.com';
const contact = <Link href={`mailto:${email}`}>{email}</Link>;
const privacy = <Link href={SITE_PATHS.privacyEn}>Privacy Policy</Link>;
const disclosures = <Link href={SITE_PATHS.tokushoho}>Commercial disclosures (Japanese)</Link>;

function Privacy() {
  return <>
    <P>PivotLog respects your privacy. This policy explains what information we collect, how we use it and how you can manage it.</P>
    <Section title="1. Information we collect">
      <P>We use your email address or the identifier of your linked Google or Apple account. If you continue as a guest, Firebase Anonymous Authentication creates a user ID so we can save and sync your data.</P>
      <P>Your profile includes your birthday and chosen target age. Your journal may include what went well, what you regret and what matters tomorrow. We store daily habits, weekly goals, completion status and choices about carrying goals forward. Life Notes include insights, wishes, target ages, next steps, completed steps and achievement dates. Habits, goals and notes are stored on your device and synced to your account in Firestore.</P>
      <P>Premium lets you add one photo per journal day and one cover photo per wish. PivotLog resizes photos and removes capture metadata such as location on your device before storing them locally and in Firebase Cloud Storage under your account. Journal captions are saved in Firestore. We exclude photos and captions from AI requests.</P>
      <P>Firebase Analytics collects screen views and feature use, such as saving an entry or using AI. It also collects device model, operating system and app versions, language settings and an app instance ID. Analytics excludes journal text. We do not use these data for advertising.</P>
      <P>When reminders are enabled, expo-notifications may generate a push token for delivery via Expo. Tokens are kept on the device and excluded from Firestore. If you enable quotes, a short excerpt from your journal may appear on your lock screen.</P>
    </Section>
    <Section title="2. Why we use information">
      <P>We use information to save your journal, display your countdown, provide AI features, maintain PivotLog, analyze usage and improve quality, and respond to support requests.</P>
    </Section>
    <Section title="3. Optional AI features">
      <P>We ask for explicit consent before your first use. You can withdraw consent at any time in Settings. PivotLog uses the Claude API provided by Anthropic, PBC in the United States.</P>
      <P>Reflections use your journal text and age and target-age information. Weekly reflections also use habits, weekly goals and completion status. To suggest a next step, PivotLog sends the wish, age information, previous steps and suggestions to avoid repeating. This request excludes your journal.</P>
      <P>We use this information to generate reflections and suggestions and store generated content with your account. Under Anthropic’s <Link href="https://www.anthropic.com/legal/commercial-terms">Commercial Terms</Link> and <Link href="https://www.anthropic.com/legal/data-processing-addendum">Data Processing Addendum</Link>, prompts and responses are excluded from model training. Anthropic normally deletes them within 30 days of receipt or generation. If automated checks flag a possible usage policy violation, Anthropic may retain them for up to two years for safety and abuse prevention.</P>
      <P>AI output is for reference only. Consult qualified professionals about important medical, legal or financial decisions. Please report inappropriate content through the app.</P>
    </Section>
    <Section title="4. Storage, protection and retention">
      <P>We use Google Firebase Firestore for account data and Cloud Storage for photos. Data travels over HTTPS/TLS. Firebase Authentication and security rules restrict each user to their own data. We keep Admin SDK credentials in environment variables outside the source code and require authentication for Cloud Functions.</P>
      <P>After account deletion, we remove user data from Firestore and photos from Cloud Storage within 30 days. Automatic backups expire within 180 days. The separate retention periods in section 3 apply to AI requests sent through Cloud Functions.</P>
    </Section>
    <Section title="5. International transfers">
      <P>Data may be transferred outside Japan to providers in the United States. The US framework includes FTC enforcement and state laws such as the California Consumer Privacy Act. We use contractual safeguards with each provider.</P>
      <P>Google LLC provides Firebase Authentication, Firestore, Cloud Storage and Analytics under the <Link href="https://cloud.google.com/terms/data-processing-addendum">Google Cloud Data Processing Addendum</Link>. Its safeguards include SOC 2/3 and ISO 27001. Section 3 describes Anthropic’s safeguards. Expo (650 Industries, Inc.) processes notification tokens and notification content for delivery and does not retain them after delivery. RevenueCat, Inc. processes subscriptions under its <Link href="https://www.revenuecat.com/dpa">Data Processing Addendum</Link>.</P>
    </Section>
    <Section title="6. Local storage and identifiers">
      <P>The mobile app does not use conventional browser cookies. Firebase SDKs may use local storage and tokens for authentication and services, and Analytics uses an app instance ID for statistics. We do not use them for ad tracking.</P>
    </Section>
    <Section title="7. Purchases">
      <P>RevenueCat receives purchase history, subscription status and an anonymized user identifier to verify receipts and manage access to Premium. See the <Link href="https://www.revenuecat.com/privacy/">RevenueCat Privacy Policy</Link>.</P>
    </Section>
    <Section title="8. Sharing">
      <P>We share personal information only with your consent, when required by law or with service providers described in this policy for the purposes above.</P>
    </Section>
    <Section title="9. Your choices">
      <P>You may access your data, request corrections or deletion, withdraw AI consent and request a copy in a structured, commonly used format. You can <Link href={SITE_PATHS.accountDeletionEn}>delete your account</Link> in Settings.</P>
    </Section>
    <Section title="10. Age">
      <P>PivotLog is intended for people aged 13 and older. We recommend parental or guardian consent for users under 18.</P>
    </Section>
    <Section title="11. Updates">
      <P>Changes in how we use personal information will stay reasonably related to the original purpose. We will announce material changes, including new recipients or purposes, in the app or by email at least seven days before they take effect and ask for consent again when necessary.</P>
    </Section>
    <Section title="12. Contact and governing law">
      <P>Contact Kengo Murata, independent developer, at {contact}. We will provide our address promptly upon request. Japanese law governs this policy.</P>
    </Section>
  </>;
}

function Terms() {
  return <>
    <P>These terms govern your use of PivotLog, a mobile app provided by Kengo Murata. Please read them before using the app.</P>
    <Section title="1. Acceptance"><P>By downloading, installing or using PivotLog, you agree to these terms. If you disagree, please refrain from using the app.</P></Section>
    <Section title="2. Accounts"><P>You can sign in as a guest or use email, Google or Apple. You are responsible for managing your account information. Guest data may be lost if you reinstall the app or change devices.</P></Section>
    <Section title="3. Premium subscriptions">
      <P>Premium is a paid subscription with additional features. Prices are those shown in the App Store or Google Play. See {disclosures}. There is currently no free trial. Premium features become available upon purchase.</P>
      <P>Subscriptions renew automatically unless canceled at least 24 hours before the current period ends. On iOS, open Settings, select your Apple Account and choose Subscriptions. On Android, open Google Play, then Payments and subscriptions, then Subscriptions.</P>
    </Section>
    <Section title="4. AI features"><P>PivotLog uses Anthropic’s Claude API for reflections and suggestions. Depending on the feature, journal entries, habits, weekly goals and wishes may be sent to Anthropic, PBC. See our {privacy}.</P><P>AI output is for reference only. We do not guarantee its accuracy, completeness or usefulness. Consult a qualified professional before making important medical, legal or financial decisions.</P></Section>
    <Section title="5. Prohibited activities"><P>You may not violate laws or public order and morals, infringe anyone’s rights, overload the network or servers, reverse engineer, decompile or disassemble the app, disrupt its operation, attempt unauthorized access or engage in conduct the operator considers inappropriate.</P></Section>
    <Section title="6. Intellectual property"><P>The operator and licensors retain all intellectual property rights in PivotLog, including copyrights and trademarks. Permission to use the app does not transfer these rights.</P></Section>
    <Section title="7. Liability"><P>The operator disclaims liability for damages arising from use, changes, interruption, suspension, termination or unavailability of PivotLog, loss or corruption of data and decisions or actions based on AI output. This exclusion does not apply to intentional misconduct, gross negligence or where it conflicts with the Consumer Contract Act or other mandatory laws. Liability is limited to the fullest extent permitted by law.</P></Section>
    <Section title="8. Changes"><P>We may change these terms as needed. We will notify you of important changes in the app. Continued use after changes means you agree to the revised terms.</P></Section>
    <Section title="9. Governing law and jurisdiction"><P>Japanese law governs these terms. The Himeji Branch of the Kobe District Court has exclusive jurisdiction in the first instance over disputes concerning them.</P></Section>
    <Section title="10. Contact"><P>For questions, contact Kengo Murata, independent developer, at {contact}.</P></Section>
  </>;
}

function Deletion() {
  return <>
    <P>You can request deletion of your PivotLog account and its data at any time. Deletion is permanent.</P>
    <Section title="Delete in the app"><P>Open Settings using the gear at the top right. Scroll down to Delete account, choose Delete and confirm permanent deletion. In-app deletion takes effect immediately.</P></Section>
    <Section title="Request deletion by email"><P>If you cannot access the app, email {contact} with your request and the email address you used to register. We complete email requests within 30 days of receipt.</P></Section>
    <Section title="What is deleted"><P>We remove account and authentication information, profile and settings, journal entries and photos, AI reflections and usage counts, weekly and monthly insights, habits, goals and Life Notes, including wishes, steps and cover photos. We clear the corresponding local data, reminder schedules and widget content. See our {privacy} for cloud and backup retention periods.</P></Section>
    <Section title="Subscriptions and purchase history"><P>Deleting your account does not cancel a subscription. Cancel separately in the App Store or Google Play. Apple and Google manage and retain purchase history under their own policies. PivotLog cannot delete those records.</P></Section>
    <Section title="Support"><P>For account-specific questions, email {contact}. For general issues you can also use <Link href="https://github.com/kumasan11251/PivotLog/issues">GitHub Issues</Link>. Please keep personal information out of public issues.</P></Section>
  </>;
}

const pages = {
  [SITE_PATHS.privacyEn]: { title: 'Privacy Policy', date: 'December 17, 2026', Content: Privacy },
  [SITE_PATHS.termsEn]: { title: 'Terms of Use', date: 'December 13, 2026', Content: Terms },
  [SITE_PATHS.accountDeletionEn]: { title: 'Delete your account', date: 'December 17, 2026', Content: Deletion },
};

export function EnglishLegalPage({ path }: { path: keyof typeof pages }) {
  const { title, date, Content } = pages[path];
  return (
    <main lang="en" className="min-h-screen bg-canvas text-ink">
      <article className="mx-auto max-w-3xl px-gutter py-12">
        <a href={SITE_PATHS.homeEn} className="font-display text-lg font-semibold">PivotLog</a>
        <h1 className="mt-10 font-display text-3xl font-semibold">{title}</h1>
        <p className="mt-3 text-sm text-muted">Japanese version updated {date} · <a href={path.slice(3)} lang="ja">日本語</a></p>
        <div className="mt-8 space-y-7 text-[15px] leading-8"><Content /></div>
        <nav aria-label="Legal and support" className="mt-10 flex flex-wrap gap-5 border-t pt-6 text-sm">
          {privacy}<Link href={SITE_PATHS.termsEn}>Terms of Use</Link>
          <Link href={SITE_PATHS.accountDeletionEn}>Delete account</Link>{disclosures}{contact}
        </nav>
      </article>
    </main>
  );
}
