import { fetchPracticeMeta } from '../services/deckCacheService';

let metaPrefetchPromise = null;

export const prefetchCategory = async () => {
  if (typeof window === 'undefined') return null;
  if (!metaPrefetchPromise) {
    metaPrefetchPromise = fetchPracticeMeta().catch(() => null);
  }
  return metaPrefetchPromise;
};
