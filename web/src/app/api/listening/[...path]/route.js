import { createFastApiProxyHandler } from '@/lib/backendProxy';

export const runtime = 'nodejs';

const handler = createFastApiProxyHandler('listening', 'Listening backend unavailable');

export const GET = handler;
export const HEAD = handler;
export const POST = handler;
