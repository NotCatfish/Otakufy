"use client";
import React, { useState } from 'react';
import { useTransitionContext } from '@/context/TransitionContext';
import { useSkipPageAnimation } from '@/context/PageAnimationContext';

export default function SmoothFade({ children, delay = 0, className = "", as: Component = "div", disabled = false, forceAnimate = false, ignoreExit = false, animationClass = 'animate-gentle-fade-up', ...props }) {
  const transitionContext = useTransitionContext();
  const rawIsExiting = transitionContext ? transitionContext.isExiting : false;
  const contextDisableUiAnim = transitionContext ? transitionContext.disableUiAnim : false;
  
  // Capture whether we should skip the intro exactly once on mount
  const skipPageAnim = useSkipPageAnimation();
  const [skipIntro] = useState(() => skipPageAnim);
  const [mountedDuringExit, setMountedDuringExit] = useState(() => rawIsExiting);
  const [animationFinished, setAnimationFinished] = useState(false);

  if (mountedDuringExit && !rawIsExiting) {
    setMountedDuringExit(false);
  }
  const isExiting = !ignoreExit && rawIsExiting && !mountedDuringExit;
  const [prevIsExiting, setPrevIsExiting] = useState(false);
  if (isExiting !== prevIsExiting) {
    setPrevIsExiting(isExiting);
    if (isExiting) {
      setAnimationFinished(false);
    }
  }

  if ((disabled && !isExiting) || contextDisableUiAnim) {
    return <Component suppressHydrationWarning className={className} {...props}>{children}</Component>;
  }
  
  // If we should skip intro, or if the animation naturally finished, just hold the final state
  // This removes the animation class and the transform context, fixing backdrop-filter bugs.
  const isFinalState = skipIntro || animationFinished;
  
  return (
    <Component 
      suppressHydrationWarning
      className={`${isExiting ? 'opacity-0 transition-opacity duration-[800ms] ease-in-out' : (isFinalState ? 'opacity-100' : `opacity-0 ${animationClass}`)} ${className}`}
      style={{
        [isExiting ? 'transitionDelay' : 'animationDelay']: `${isExiting ? 0 : delay}s`,
        ...(isExiting ? {} : { animationFillMode: 'forwards' })
      }}
      onAnimationEnd={(e) => {
        if (!isExiting && e.animationName === 'gentle-fade-up') {
          setAnimationFinished(true);
        }
        if (props.onAnimationEnd) props.onAnimationEnd(e);
      }}
      {...props}
    >
      {children}
    </Component>
  );
}
