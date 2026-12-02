const PRE_DIALOGUE_PAUSE_SEC = {
  task_comprehension: 8,
  key_point: 8,
  integrated: 8,
  outline: 2.5,
  utterance: 2.5,
  quick_response: 2.5,
};

const POST_DIALOGUE_PAUSE_SEC = {
  task_comprehension: 5,
  key_point: 5,
  outline: 5,
  utterance: 4,
  quick_response: 3.5,
  integrated: 7,
};

const HAS_REI = new Set(['task_comprehension', 'key_point']);

export function playPinPonChime(ctx) {
  const now = ctx.currentTime;
  const playTone = (freq, startAt, dur) => {
    const osc = ctx.createOscillator();
    const harm = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(freq, startAt);
    harm.type = 'sine';
    harm.frequency.setValueAtTime(freq * 2, startAt);

    const harmGain = ctx.createGain();
    harmGain.gain.setValueAtTime(0.12, startAt);

    gain.gain.setValueAtTime(0.001, startAt);
    gain.gain.linearRampToValueAtTime(0.32, startAt + 0.015);
    gain.gain.exponentialRampToValueAtTime(0.001, startAt + dur);

    osc.connect(gain);
    harm.connect(harmGain);
    harmGain.connect(gain);
    gain.connect(ctx.destination);

    osc.start(startAt);
    harm.start(startAt);
    osc.stop(startAt + dur + 0.05);
    harm.stop(startAt + dur + 0.05);
  };

  // Classic JLPT Pin-Pon (C6 -> G5)
  playTone(1046.5, now, 0.35);
  playTone(783.99, now + 0.32, 0.9);
}

export function buildTimeline(questions) {
  const timeline = [];
  if (!questions || questions.length === 0) return timeline;

  timeline.push(
    { id: 'start_pre_chime_pause', type: 'pause', durationSec: 1, label: 'Starting...', questionId: null },
    { id: 'start_pin_pon', type: 'chime', durationSec: 1.2, label: 'ピンポーン', questionId: null },
    { id: 'start_post_chime_pause', type: 'pause', durationSec: 1, label: '聴解試験開始', questionId: null },
    {
      id: 'exam_start',
      type: 'audio',
      url: '/api/listening/announcement?kind=exam_start',
      label: '聴解試験開始',
      questionId: null,
      estimatedSec: 3.5,
    },
    { id: 'exam_start_pause', type: 'pause', durationSec: 2, label: 'Starting Part 2...', questionId: null }
  );

  let lastQType = null;
  let mondaiNum = 0;

  questions.forEach((q, idx) => {
    const qNum = idx + 1;
    const qType = q.question_type || q.section || 'task_based';

    if (qType !== lastQType) {
      mondaiNum += 1;
      lastQType = qType;
      timeline.push({
        id: `mondai_intro_${mondaiNum}`,
        type: 'audio',
        url: `/api/listening/announcement?kind=mondai_intro&mondai_num=${mondaiNum}&qtype=${encodeURIComponent(qType)}`,
        label: `問題 ${mondaiNum} 説明`,
        questionId: null,
        estimatedSec: 11,
      });
      if (HAS_REI.has(qType)) {
        timeline.push(
          {
            id: `mondai_pause_pre_rei_${mondaiNum}`,
            type: 'pause',
            durationSec: 2,
            label: `問題 ${mondaiNum}（例）`,
            questionId: null,
          },
          {
            id: `mondai_rei_${mondaiNum}`,
            type: 'audio',
            url: `/api/listening/announcement?kind=rei&qtype=${encodeURIComponent(qType)}`,
            label: `問題 ${mondaiNum}（例）`,
            questionId: null,
            estimatedSec: 26,
          }
        );
      }
      timeline.push({
        id: `mondai_pause_${mondaiNum}`,
        type: 'pause',
        durationSec: 4,
        label: `Preparing 問題 ${mondaiNum}...`,
        questionId: null,
      });
    }

    timeline.push({
      id: `qnum_${q.id}`,
      type: 'audio',
      url: `/api/listening/announcement?kind=qnum&num=${qNum}`,
      label: `問題 ${mondaiNum} · ${qNum}番`,
      questionId: q.id,
      estimatedSec: 1.8,
    });

    const preSec = PRE_DIALOGUE_PAUSE_SEC[qType] ?? 5;
    timeline.push({
      id: `pre_pause_${q.id}`,
      type: 'pause',
      durationSec: preSec,
      label: preSec >= 5 ? `Read Options (${preSec}s)` : 'Listen...',
      questionId: q.id,
    });

    timeline.push({
      id: `audio_${q.id}`,
      type: 'audio',
      url: q.audio_url,
      label: `問題 ${mondaiNum} · ${qNum}番 Audio`,
      questionId: q.id,
      estimatedSec: 35,
    });

    const postSec = POST_DIALOGUE_PAUSE_SEC[qType] ?? 5;
    timeline.push({
      id: `post_pause_${q.id}`,
      type: 'pause',
      durationSec: postSec,
      label: `Mark Answer (${postSec}s)`,
      questionId: q.id,
    });
  });

  timeline.push(
    {
      id: 'exam_end',
      type: 'audio',
      url: '/api/listening/announcement?kind=exam_end',
      label: '聴解試験終了',
      questionId: null,
      estimatedSec: 3.5,
    },
    { id: 'end_pre_chime_pause', type: 'pause', durationSec: 1, label: '聴解試験終了', questionId: null },
    { id: 'end_pin_pon', type: 'chime', durationSec: 1.2, label: 'ピンポーン', questionId: null },
    { id: 'exam_end_pause', type: 'pause', durationSec: 1, label: 'Listening Complete', questionId: null }
  );

  return timeline;
}
