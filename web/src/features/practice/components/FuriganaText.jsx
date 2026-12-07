import React, { useEffect, useMemo, useState } from 'react';
import DOMPurify from 'dompurify';
import { supabase } from '@/features/auth/frontend/supabaseClient';

async function getAuthHeaders() {
  const headers = {
    'Content-Type': 'application/json',
    'X-Requested-With': 'XMLHttpRequest',
  };
  try {
    const { data: { session } } = await supabase.auth.getSession();
    if (session?.access_token) {
      headers.Authorization = `Bearer ${session.access_token}`;
    }
  } catch {}
  return headers;
}

const KANJI_REGEX = /[\u4e00-\u9faf\u3005\u3400-\u4dbf]/;
const MAX_FURIGANA_CACHE = 2000;
const furiganaCache = new Map();

function getCachedFurigana(key) {
  if (!furiganaCache.has(key)) return undefined;
  const val = furiganaCache.get(key);
  if (val !== '__loading__') {
    furiganaCache.delete(key);
    furiganaCache.set(key, val);
  }
  return val;
}

function setCachedFurigana(key, val) {
  if (furiganaCache.has(key)) {
    furiganaCache.delete(key);
  } else if (furiganaCache.size >= MAX_FURIGANA_CACHE) {
    const oldestKey = furiganaCache.keys().next().value;
    if (oldestKey !== undefined) furiganaCache.delete(oldestKey);
  }
  furiganaCache.set(key, val);
}

export const FuriganaText = ({ text, showFurigana, fallbackReading }) => {
  const needsFurigana =
    showFurigana && typeof text === 'string' && text.length > 0 && KANJI_REGEX.test(text);
  const [html, setHtml] = useState(text);

  useEffect(() => {
    if (!needsFurigana) {
      queueMicrotask(() => setHtml(text));
      return;
    }

    const cached = getCachedFurigana(text);
    if (cached && cached !== '__loading__') {
      queueMicrotask(() => setHtml(cached));
      return;
    }

    queueMicrotask(() => setHtml(text));
    if (cached === '__loading__') return;

    getAuthHeaders()
      .then((headers) =>
        fetch('/api/furigana', {
          method: 'POST',
          headers,
          body: JSON.stringify({ text }),
        })
      )
      .then((res) => {
        if (!res.ok) {
          setHtml(text);
          return null;
        }
        return res.json();
      })
      .then((data) => {
        if (data && data.result) {
          let finalHtml = data.result;
          if (finalHtml === text && fallbackReading) {
            finalHtml = `<ruby>${text}<rt>${fallbackReading}</rt></ruby>`;
          }
          setCachedFurigana(text, finalHtml);
          setHtml(finalHtml);
        }
      })
      .catch((e) => {
        console.error(e);
        setHtml(text);
      });
  }, [text, needsFurigana, fallbackReading]);

  useEffect(() => {
    if (!needsFurigana) return;
    const handleUpdate = () => {
      const updated = getCachedFurigana(text);
      if (updated && updated !== '__loading__') {
        setHtml(updated);
      }
    };
    window.addEventListener('furigana-updated', handleUpdate);
    return () => window.removeEventListener('furigana-updated', handleUpdate);
  }, [text, needsFurigana]);

  const safeHtml = useMemo(() => {
    if (!needsFurigana || typeof window === 'undefined') return text;
    return DOMPurify.sanitize(html, { ALLOWED_TAGS: ['ruby', 'rt', 'rp'], ALLOWED_ATTR: [] });
  }, [html, needsFurigana, text]);

  if (!needsFurigana) return <>{text}</>;
  return <span dangerouslySetInnerHTML={{ __html: safeHtml }} />;
};

export const updateFuriganaBatch = (texts) => {
  const missingTexts = texts.filter(
    (t) =>
      typeof t === 'string' &&
      t.trim() &&
      KANJI_REGEX.test(t) &&
      !furiganaCache.has(t)
  );
  if (missingTexts.length === 0) return;

  const chunks = [];
  let currentChunk = [];
  let currentLength = 0;
  missingTexts.forEach((t) => {
    if (currentLength + t.length > 9000 && currentChunk.length > 0) {
      chunks.push(currentChunk);
      currentChunk = [];
      currentLength = 0;
    }
    currentChunk.push(t);
    currentLength += t.length;
  });
  if (currentChunk.length > 0) chunks.push(currentChunk);

  missingTexts.forEach((t) => setCachedFurigana(t, '__loading__'));

  chunks.forEach((chunk) => {
    getAuthHeaders()
      .then((headers) =>
        fetch('/api/furigana', {
          method: 'POST',
          headers,
          body: JSON.stringify({ texts: chunk }),
        })
      )
      .then((res) => res.json())
      .then((data) => {
        if (data && data.results) {
          chunk.forEach((t, i) => {
            if (data.results[i]) setCachedFurigana(t, data.results[i]);
          });
          window.dispatchEvent(new CustomEvent('furigana-updated'));
        }
      })
      .catch((e) => console.error('Batch furigana failed', e));
  });
};
