export function formatTimer(totalSeconds) {
  const s = Math.max(0, Math.floor(totalSeconds || 0));
  const hrs = Math.floor(s / 3600);
  const mins = Math.floor((s % 3600) / 60);
  const secs = s % 60;
  if (hrs > 0) {
    return `${hrs}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export function computeSectionStats(questions, answersMap) {
  const total = questions.length;
  let correct = 0;
  questions.forEach((q) => {
    if (answersMap[q.id] && answersMap[q.id] === q.correct_answer) {
      correct += 1;
    }
  });
  return { correct, total };
}

export function computeMockScorecard(exam, answersMap) {
  if (!exam) return null;
  const cfg = exam.config || {};
  const p1 = exam.part1?.questions || [];
  const p2 = exam.part2?.questions || [];

  const langQs = p1.filter((q) => q.section === 'vocabulary' || q.section === 'grammar');
  const readQs = p1.filter((q) => q.section === 'reading');

  const langRaw = computeSectionStats(langQs, answersMap);
  const readRaw = computeSectionStats(readQs, answersMap);
  const listenRaw = computeSectionStats(p2, answersMap);

  const scaleTo = (raw, maxPts) => (raw.total > 0 ? Math.round((raw.correct / raw.total) * maxPts) : 0);

  if (cfg.mode === '2sec') {
    const combinedRaw = { correct: langRaw.correct + readRaw.correct, total: langRaw.total + readRaw.total };
    const langReadScore = scaleTo(combinedRaw, 120);
    const listenScore = scaleTo(listenRaw, 60);
    const totalScore = langReadScore + listenScore;
    const passed =
      totalScore >= (cfg.pass_total || 80) &&
      langReadScore >= (cfg.lang_read_min || 38) &&
      listenScore >= (cfg.listen_min || 19);

    return {
      mode: '2sec',
      totalScore,
      passTotal: cfg.pass_total || 80,
      passed,
      sections: [
        { label: 'Language Knowledge & Reading', score: langReadScore, max: 120, min: cfg.lang_read_min || 38, raw: combinedRaw },
        { label: 'Listening', score: listenScore, max: 60, min: cfg.listen_min || 19, raw: listenRaw },
      ],
    };
  }

  const langScore = scaleTo(langRaw, 60);
  const readScore = scaleTo(readRaw, 60);
  const listenScore = scaleTo(listenRaw, 60);
  const totalScore = langScore + readScore + listenScore;
  const passed =
    totalScore >= (cfg.pass_total || 100) &&
    langScore >= (cfg.lang_min || 19) &&
    readScore >= (cfg.read_min || 19) &&
    listenScore >= (cfg.listen_min || 19);

  return {
    mode: '3sec',
    totalScore,
    passTotal: cfg.pass_total || 100,
    passed,
    sections: [
      { label: 'Language Knowledge (Vocab & Grammar)', score: langScore, max: 60, min: cfg.lang_min || 19, raw: langRaw },
      { label: 'Reading Comprehension', score: readScore, max: 60, min: cfg.read_min || 19, raw: readRaw },
      { label: 'Listening Comprehension', score: listenScore, max: 60, min: cfg.listen_min || 19, raw: listenRaw },
    ],
  };
}
