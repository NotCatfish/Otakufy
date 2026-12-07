import React from 'react';

export function renderPaperText(text) {
  if (!text) return null;
  const normalized = String(text).replace(/\{\}/g, '（　　　）');
  const parts = normalized.split(/\{|\}|\[|\]/);
  return parts.map((part, idx) =>
    idx % 2 === 1 ? (
      <span
        key={idx}
        className="underline decoration-[var(--foreground)] decoration-2 underline-offset-4 font-semibold mx-0.5"
      >
        {part}
      </span>
    ) : (
      <span key={idx}>{part}</span>
    )
  );
}

export function groupByMondai(questions) {
  const groups = [];
  (questions || []).forEach((q) => {
    const qType = q.question_type || q.section || 'general';
    const last = groups[groups.length - 1];
    if (last && last.qType === qType) {
      last.items.push(q);
    } else {
      groups.push({ qType, mondaiNumber: groups.length + 1, items: [q] });
    }
  });
  return groups;
}

export function buildNumberedMondaiGroups(questions) {
  let runningQNumber = 0;
  return groupByMondai(questions).map((group) => {
    let lastPassageId = null;
    const numberedItems = group.items.map((q) => {
      runningQNumber += 1;
      const showPassage = q.section === 'reading' && q.passage_id !== lastPassageId;
      if (q.section === 'reading') {
        lastPassageId = q.passage_id;
      }
      return { q, qNum: runningQNumber, showPassage };
    });
    return { ...group, items: numberedItems };
  });
}
