"use client";

import { useSyncExternalStore } from 'react';

const emptySubscribe = () => () => {};

/**
 * Returns true once the component is hydrated on the client (false during SSR).
 * @returns {boolean}
 */
export function useIsMounted() {
  return useSyncExternalStore(emptySubscribe, () => true, () => false);
}
