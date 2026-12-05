"use client";
import React, { useRef, useEffect } from 'react';

export default function AnimatedLogo({ children, className = "" }) {
  const ref = useRef(null);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;

    let offset = 0;
    let animId;

    const animate = () => {
      offset -= 0.375; // 0.75x pixels per frame; controls speed
      el.style.backgroundPosition = `${offset}px center`;
      animId = requestAnimationFrame(animate);
    };

    animId = requestAnimationFrame(animate);
    return () => cancelAnimationFrame(animId);
  }, []);

  return (
    <span
      ref={ref}
      className={`logo-rainbow-gradient ${className}`}
    >
      {children}
    </span>
  );
}
