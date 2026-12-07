import { createFastApiProxyHandler } from '@/lib/backendProxy';

export const runtime = 'nodejs';

const handler = createFastApiProxyHandler('practice', 'Practice backend unavailable');

export const GET = handler;
export const HEAD = handler;
export const POST = handler;
