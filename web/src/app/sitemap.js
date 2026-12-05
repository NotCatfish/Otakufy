import { getTopDictionaryEntries } from '@/lib/dictionaryServer';

export const revalidate = 86400;

export default async function sitemap() {
  const base = process.env.NEXT_PUBLIC_SITE_URL || 'https://otakufy.vercel.app';
  const now = new Date().toISOString();

  const staticRoutes = [
    { url: base, lastModified: now, changeFrequency: 'daily', priority: 1.0 },
    { url: `${base}/mock-exam`, lastModified: now, changeFrequency: 'weekly', priority: 0.95 },
    { url: `${base}/dictionary`, lastModified: now, changeFrequency: 'weekly', priority: 0.9 },
    { url: `${base}/jlpt/n5`, lastModified: now, changeFrequency: 'weekly', priority: 0.85 },
    { url: `${base}/jlpt/n4`, lastModified: now, changeFrequency: 'weekly', priority: 0.85 },
    { url: `${base}/jlpt/n3`, lastModified: now, changeFrequency: 'weekly', priority: 0.85 },
    { url: `${base}/jlpt/n2`, lastModified: now, changeFrequency: 'weekly', priority: 0.85 },
    { url: `${base}/jlpt/n1`, lastModified: now, changeFrequency: 'weekly', priority: 0.85 },
    { url: `${base}/leaderboard`, lastModified: now, changeFrequency: 'hourly', priority: 0.8 },
    { url: `${base}/help`, lastModified: now, changeFrequency: 'monthly', priority: 0.6 },
    { url: `${base}/login`, lastModified: now, changeFrequency: 'monthly', priority: 0.5 },
    { url: `${base}/suggestions`, lastModified: now, changeFrequency: 'monthly', priority: 0.4 },
    { url: `${base}/terms`, lastModified: now, changeFrequency: 'yearly', priority: 0.3 },
    { url: `${base}/privacy`, lastModified: now, changeFrequency: 'yearly', priority: 0.3 },
  ];

  // Strictly cap dynamic dictionary URLs to top 1,000 most frequent entries (free-tier safe)
  const topEntries = await getTopDictionaryEntries(1000);
  const dictionaryRoutes = topEntries.map((entry) => ({
    url: `${base}/dictionary/${entry.id}`,
    lastModified: now,
    changeFrequency: 'monthly',
    priority: 0.6,
  }));

  return [...staticRoutes, ...dictionaryRoutes];
}
