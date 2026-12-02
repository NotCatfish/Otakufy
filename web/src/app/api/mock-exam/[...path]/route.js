import { forwardToFastApi } from '@/lib/backendProxy';

export const runtime = 'nodejs';

async function handler(request, context) {
  return forwardToFastApi(request, context, 'mock-exam', 'Mock exam backend unavailable');
}

export const GET = handler;
export const POST = handler;
