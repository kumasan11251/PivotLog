import { faq, guides, guidePath } from '../data/english';
import { canonicalFor, type RouteMeta } from './routes';
import { SITE_PATHS } from './site';
import { EN_STORE_URLS } from './store';

export function renderEnglishData(route: RouteMeta) {
  const page = {
    '@type': 'WebPage',
    name: route.title,
    description: route.description,
    url: canonicalFor(route.path),
    inLanguage: 'en',
  };
  const graph: object[] = [page];
  if (route.path === SITE_PATHS.homeEn) {
    graph.push(
      {
        '@type': 'MobileApplication',
        name: 'PivotLog',
        url: page.url,
        operatingSystem: 'iOS, Android',
        applicationCategory: 'LifestyleApplication',
        description: page.description,
        inLanguage: ['en', 'ja'],
        downloadUrl: Object.values(EN_STORE_URLS),
      },
      {
        '@type': 'FAQPage',
        url: page.url + '#faq',
        inLanguage: 'en',
        mainEntity: faq.map(([name, text]) => ({
          '@type': 'Question',
          name,
          acceptedAnswer: { '@type': 'Answer', text },
        })),
      },
    );
  } else if (route.path === SITE_PATHS.toolEn) {
    graph.push({
      ...page,
      '@type': 'WebApplication',
      name: 'Life Countdown Calculator',
      isAccessibleForFree: true,
      operatingSystem: 'Any',
      applicationCategory: 'UtilitiesApplication',
    });
  } else if (route.ogType === 'article') {
    const article = guides.find((item) => guidePath(item.slug) === route.path)!;
    graph.push({
      ...page,
      '@type': 'Article',
      headline: article.title,
      author: { '@type': 'Organization', name: 'PivotLog', url: canonicalFor(SITE_PATHS.homeEn) },
    });
  }
  return JSON.stringify({ '@context': 'https://schema.org', '@graph': graph }).replace(/</g, '\\u003c');
}
