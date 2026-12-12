"use client";
import React, { useState } from 'react';
import { useTransitionContext } from '@/context/TransitionContext';
import { useSkipPageAnimation } from '@/context/PageAnimationContext';

export default function RevealText({ text = "", baseDelay = 0, charDelay = 0.035, className = "", disabled = false, forceAnimate = false, ignoreExit = false }) {
  const transitionContext = useTransitionContext();
  const rawIsExiting = transitionContext ? transitionContext.isExiting : false;
  const contextDisableUiAnim = transitionContext ? transitionContext.disableUiAnim : false;

  const [mountedDuringExit, setMountedDuringExit] = useState(() => rawIsExiting);
  if (mountedDuringExit && !rawIsExiting) {
    setMountedDuringExit(false);
  }
  const isExiting = !ignoreExit && rawIsExiting && !mountedDuringExit;

  const skipPageAnim = useSkipPageAnimation();
  const [prevText, setPrevText] = useState(text);
  const [textChanged, setTextChanged] = useState(false);

  if (prevText !== text) {
    setPrevText(text);
    setTextChanged(true);
  }

  // Skip entrance only if context says so, or if text actually changed after mount (e.g. language switch)
  const shouldSkipEntrance = (!forceAnimate && (skipPageAnim || textChanged));

  if (typeof text !== 'string') return <span suppressHydrationWarning className={className}>{text}</span>;
  if ((disabled && !isExiting) || contextDisableUiAnim) return <span suppressHydrationWarning className={className}>{text}</span>;
  if (shouldSkipEntrance && !isExiting) return <span suppressHydrationWarning className={className}>{text}</span>;

  // Split by word+whitespace tokens when animating to avoid creating hundreds of GPU blur layers
  const tokens = text.split(/(\s+)/);
  const wordDelay = Math.max(0.03, charDelay * 1.4);

  return (
    <span suppressHydrationWarning className={`inline-flex flex-wrap ${className}`}>
      {tokens.map((token, index) => {
        if (/^\s+$/.test(token)) {
          return <span key={`${text}-sp-${index}`}>{token === ' ' ? '\u00A0' : token}</span>;
        }
        const entranceDelay = baseDelay + (index * wordDelay * 0.5);
        const exitDelay = ((tokens.length - index - 1) * wordDelay * 0.25);

        const isExitingClasses = 'opacity-0 transition-opacity duration-[800ms] ease-in-out';
        const spanClass = isExiting ? isExitingClasses : 'opacity-0 animate-text-reveal';

        const style = {
          [isExiting ? 'transitionDelay' : 'animationDelay']: `${isExiting ? exitDelay : entranceDelay}s`,
          ...(isExiting ? {} : { animationFillMode: 'forwards' }),
        };

        return (
          <span
            suppressHydrationWarning
            key={`${text}-${index}`}
            className={`inline-block ${spanClass}`}
            style={style}
          >
            {token}
          </span>
        );
      })}
    </span>
  );
}
