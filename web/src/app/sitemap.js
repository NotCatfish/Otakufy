import { getTopDictionaryEntries } from '@/lib/dictionaryServer';

export const revalidate = 86400;

// Stable revision timestamps prevent signaling fake daily churn to search engines
const STATIC_LAST_MOD = '2026-12-24T00:00:00.000Z';
const DICTIONARY_LAST_MOD = '2026-12-01T00:00:00.000Z';

export default async function sitemap() {
  const base = process.env.NEXT_PUBLIC_SITE_URL || 'https://otakufy.vercel.app';

  const staticRoutes = [
    { url: base, lastModified: STATIC_LAST_MOD, changeFrequency: 'weekly', priority: 1.0 },
    { url: `${base}/mock-exam`, lastModified: STATIC_LAST_MOD, changeFrequency: 'weekly', priority: 0.95 },
    { url: `${base}/guide`, lastModified: STATIC_LAST_MOD, changeFrequency: 'weekly', priority: 0.95 },
    { url: `${base}/dictionary`, lastModified: STATIC_LAST_MOD, changeFrequency: 'weekly', priority: 0.9 },
    { url: `${base}/jlpt/n5`, lastModified: STATIC_LAST_MOD, changeFrequency: 'monthly', priority: 0.85 },
    { url: `${base}/jlpt/n4`, lastModified: STATIC_LAST_MOD, changeFrequency: 'monthly', priority: 0.85 },
    { url: `${base}/jlpt/n3`, lastModified: STATIC_LAST_MOD, changeFrequency: 'monthly', priority: 0.85 },
    { url: `${base}/jlpt/n2`, lastModified: STATIC_LAST_MOD, changeFrequency: 'monthly', priority: 0.85 },
    { url: `${base}/jlpt/n1`, lastModified: STATIC_LAST_MOD, changeFrequency: 'monthly', priority: 0.85 },
    { url: `${base}/practice/kana`, lastModified: STATIC_LAST_MOD, changeFrequency: 'monthly', priority: 0.85 },
    { url: `${base}/practice/kanji`, lastModified: STATIC_LAST_MOD, changeFrequency: 'monthly', priority: 0.85 },
    { url: `${base}/practice/vocabulary`, lastModified: STATIC_LAST_MOD, changeFrequency: 'monthly', priority: 0.85 },
    { url: `${base}/practice/grammar`, lastModified: STATIC_LAST_MOD, changeFrequency: 'monthly', priority: 0.85 },
    { url: `${base}/practice/comprehension`, lastModified: STATIC_LAST_MOD, changeFrequency: 'monthly', priority: 0.8 },
    { url: `${base}/practice/listening`, lastModified: STATIC_LAST_MOD, changeFrequency: 'monthly', priority: 0.8 },
    { url: `${base}/practice/random`, lastModified: STATIC_LAST_MOD, changeFrequency: 'monthly', priority: 0.8 },
    { url: `${base}/leaderboard`, lastModified: STATIC_LAST_MOD, changeFrequency: 'daily', priority: 0.7 },
    { url: `${base}/help`, lastModified: STATIC_LAST_MOD, changeFrequency: 'monthly', priority: 0.6 },
    { url: `${base}/terms`, lastModified: DICTIONARY_LAST_MOD, changeFrequency: 'yearly', priority: 0.3 },
    { url: `${base}/privacy`, lastModified: DICTIONARY_LAST_MOD, changeFrequency: 'yearly', priority: 0.3 },
  ];

  // Strictly cap dynamic dictionary URLs to top 500 most complete entries per JLPT level (N4–N1, excluding N5)
  const topEntries = await getTopDictionaryEntries(500, ['N4', 'N3', 'N2', 'N1']);
  const dictionaryRoutes = topEntries.map((entry) => ({
    url: `${base}/dictionary/${entry.id}`,
    lastModified: DICTIONARY_LAST_MOD,
    changeFrequency: 'monthly',
    priority: 0.6,
  }));

  return [...staticRoutes, ...dictionaryRoutes];
}
