import type { MetadataRoute } from 'next';

const SITE_URL = (process.env.NEXT_PUBLIC_SITE_URL || 'https://www.sahotask.site').replace(/\/+$/, '');

export default function robots(): MetadataRoute.Robots {
  return {
    rules: [
      {
        userAgent: '*',
        allow: [
          '/',
          '/favicon.ico',
          '/favicon-48.png',
          '/favicon-192.png',
          '/favicon.svg',
          '/logo.png',
          '/api/og',
        ],
        disallow: [
          '/api/',
          '/task/',
          '/tasks/',
          '/work-schedules',
          '/milestones',
          '/tickets',
          '/kanban',
          '/awards',
          '/history',
          '/trash',
          '/nextweek',
          '/resources',
          '/users',
          '/studio',
        ],
      },
    ],
    sitemap: `${SITE_URL}/sitemap.xml`,
    host: SITE_URL,
  };
}
