import { createFastApiProxyHandler } from '@/lib/backendProxy';

export const runtime = 'nodejs';

const handler = createFastApiProxyHandler('mock-exam', 'Mock exam backend unavailable');

export const GET = handler;
export const HEAD = handler;
export const POST = handler;
