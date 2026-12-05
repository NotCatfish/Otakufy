"use client";

import React from 'react';
import Link from 'next/link';
import { useTransitionContext } from '@/context/TransitionContext';
import { useRouter } from 'next/navigation';

export default function TransitionLink({ href, children, className, exitDurationMs = 120, onMouseEnter, ...props }) {
  const transitionContext = useTransitionContext();
  const navigateWithTransition = transitionContext ? transitionContext.navigateWithTransition : null;
  const router = useRouter();

  const handleClick = (e) => {
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
    e.preventDefault();

    if (!navigateWithTransition) {
      router.push(href);
      return;
    }

    navigateWithTransition(href, exitDurationMs);
  };

  return (
    <Link
      href={href}
      prefetch={true}
      onClick={handleClick}
      onMouseEnter={(e) => {
        router.prefetch(href);
        if (onMouseEnter) onMouseEnter(e);
      }}
      className={className}
      {...props}
    >
      {children}
    </Link>
  );
}
