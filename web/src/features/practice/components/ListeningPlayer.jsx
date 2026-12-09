"use client";

import React, { useEffect, useRef, useState } from 'react';
import { Play, Pause, RotateCcw } from 'lucide-react';

export default function ListeningPlayer({ audioUrl, status = 'idle', tLocal = (s) => s }) {
  const audioRef = useRef(null);
  const [playingUrl, setPlayingUrl] = useState(null);
  const [loadingUrl, setLoadingUrl] = useState(null);
  const isPlaying = status === 'idle' && playingUrl === audioUrl;
  const isLoading = status === 'idle' && loadingUrl === audioUrl;
  const setIsPlaying = (next) => setPlayingUrl(next ? audioUrl : null);
  const setIsLoading = (next) => setLoadingUrl(next ? audioUrl : null);

  useEffect(() => {
    const audio = audioRef.current;
    if (!audio) return;
    audio.pause();
    audio.currentTime = 0;
  }, [audioUrl]);

  useEffect(() => {
    if (status !== 'idle') {
      const audio = audioRef.current;
      if (audio) {
        audio.pause();
        audio.currentTime = 0;
      }
    }
  }, [status]);

  const togglePlay = async () => {
    const audio = audioRef.current;
    if (!audio || !audioUrl) return;
    if (audio.paused) {
      try {
        setIsLoading(true);
        await audio.play();
        setIsPlaying(true);
      } catch (err) {
        console.warn('Audio playback blocked or failed:', err);
      } finally {
        setIsLoading(false);
      }
    } else {
      audio.pause();
      setIsPlaying(false);
    }
  };

  const handleReplay = async () => {
    const audio = audioRef.current;
    if (!audio || !audioUrl) return;
    audio.currentTime = 0;
    try {
      setIsLoading(true);
      await audio.play();
      setIsPlaying(true);
    } catch (err) {
      console.warn('Audio replay failed:', err);
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    const onToggle = () => togglePlay();
    window.addEventListener('otakufy-listening-toggle', onToggle);
    return () => window.removeEventListener('otakufy-listening-toggle', onToggle);
  });

  return (
    <div className="flex items-center justify-center gap-3">
      <audio
        ref={audioRef}
        src={audioUrl || undefined}
        preload="auto"
        onWaiting={() => setIsLoading(true)}
        onCanPlay={() => setIsLoading(false)}
        onEnded={() => setIsPlaying(false)}
      />

      <button
        type="button"
        onClick={togglePlay}
        className="flex items-center gap-2.5 px-6 py-3 rounded-full border border-[var(--strong-border)] dark:border-white/25 bg-[var(--card-bg)] dark:bg-[#262626] text-[var(--foreground)] dark:text-white hover:bg-[var(--foreground)] hover:text-[var(--background)] hover:border-[var(--foreground)] dark:hover:bg-[color-mix(in_srgb,var(--heading-color)_65%,#0b1220)] dark:hover:text-white dark:hover:border-[var(--heading-color)] text-xs font-bold uppercase tracking-[0.15em] transition-all cursor-pointer shadow-sm"
      >
        {isPlaying ? <Pause size={15} /> : <Play size={15} />}
        <span>{isLoading ? tLocal('Loading...') : isPlaying ? tLocal('Pause') : tLocal('Play Audio')}</span>
      </button>

      <button
        type="button"
        onClick={handleReplay}
        className="p-3 rounded-full border border-[var(--strong-border)] text-[var(--muted-text)] hover:text-[var(--foreground)] hover:border-[var(--foreground)]/50 transition-colors cursor-pointer"
        title={tLocal('Replay')}
      >
        <RotateCcw size={16} />
      </button>
    </div>
  );
}
