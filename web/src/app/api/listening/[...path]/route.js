import { forwardToFastApi } from '@/lib/backendProxy';

export const runtime = 'nodejs';

async function handler(request, context) {
  return forwardToFastApi(request, context, 'listening', 'Listening backend unavailable');
}

export const GET = handler;
export const POST = handler;
