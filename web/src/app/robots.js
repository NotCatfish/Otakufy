export default function robots() {
  const base = process.env.NEXT_PUBLIC_SITE_URL || 'https://otakufy.vercel.app';
  return {
    rules: [
      {
        userAgent: '*',
        allow: ['/', '/mock-exam', '/dictionary', '/jlpt/', '/leaderboard', '/login', '/help', '/suggestions', '/privacy', '/terms'],
        disallow: [
          '/profile/',       // individual profile pages - privacy
          '/settings',       // personal settings
          '/friends',        // social data
          '/practice/',      // dynamic practice sessions
          '/api/',           // server routes
        ],
      },
    ],
    sitemap: `${base}/sitemap.xml`,
  };
}
