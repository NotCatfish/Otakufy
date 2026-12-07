export default function robots() {
  const base = process.env.NEXT_PUBLIC_SITE_URL || 'https://otakufy.vercel.app';
  return {
    rules: [
      {
        userAgent: '*',
        allow: ['/', '/guide', '/mock-exam', '/dictionary', '/jlpt/', '/practice/', '/leaderboard', '/login', '/help', '/suggestions', '/privacy', '/terms'],
        disallow: [
          '/profile/',       // individual profile pages - privacy
          '/settings',       // personal settings
          '/friends',        // social data
          '/api/',           // server routes
        ],
      },
    ],
    sitemap: `${base}/sitemap.xml`,
  };
}
