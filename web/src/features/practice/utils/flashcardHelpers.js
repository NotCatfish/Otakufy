import React from 'react';
import { FuriganaText } from '../components/FuriganaText';

const FLASHCARD_JA_MAP = {
  'Cancel': 'キャンセル',
  'CLEARED': 'クリア',
  'Mastery: ': '習熟度: ',
  '/ 85% required': '/ 85% 必要',
  'Correct': '正解',
  'Partial': '部分正解',
  'Incorrect': '不正解',
  'Reading': '読み方',
  'Meaning': '意味',
  'Select': '選択',
  'Skip': 'スキップ',
  'Next': '次へ',
  'Save': '保存',
  'Quit': '終了',
  'Finish': '完了',
  'Submit': '決定',
  'Reading (Romaji / Kana)': '読み方 (ローマ字 / かな)',
  'English Meaning': '英語の意味',
  '🔊 Audio': '🔊 音声',
  'Play Audio (Spacebar)': '音声を再生 (スペースキー)',
  'Furigana: ': 'ふりがな: ',
  'Meaning: ': '意味入力: ',
  'Optional': '任意',
  'Required': '必須',
  'ON': 'オン',
  'OFF': 'オフ',
  'Save Progress': '進行状況を保存',
  'Select a slot to save your current session': 'セーブするスロットを選択してください',
  'Session Name (Optional)': 'セッション名 (任意)',
  'Slot ': 'スロット ',
  '(Overwrite)': '(上書き)',
  '(Empty)': '(空)',
  'comprehension': '読解',
  'vocabulary_questions': '単語',
  'grammar_questions': '文法',
  'usage': '使い方',
  'View Nuances & Senses': 'ニュアンスと意味を表示',
  'Linguistic Nuances & Senses': '言語的なニュアンスと語義',
  'Sense': '語義',
  'to Close': 'で閉じる',
  'Done': '完了',
};

export function createLocalTranslator(lang) {
  return (str) => (lang === 'ja' ? FLASHCARD_JA_MAP[str] || str : str);
}

export function getDisplayReading(card) {
  if (!card) return '';
  if (card.reading) return Array.isArray(card.reading) ? card.reading.join(', ') : card.reading;
  const kanjiReadings = [].concat(card.onyomi || [], card.kunyomi || []);
  return kanjiReadings.join(', ');
}

export function getPrimaryKana(card) {
  const display = getDisplayReading(card);
  if (!display) return '';
  const first = display.split(',')[0].trim();
  const match = first.match(/（(.*?)）/);
  return match ? match[1] : first;
}

export function getDisplayMeaning(card) {
  if (!card) return '';
  if (card.meaning) return Array.isArray(card.meaning) ? card.meaning.join(', ') : card.meaning;
  if (card.meanings) return Array.isArray(card.meanings) ? card.meanings.join(', ') : card.meanings;
  return 'N/A';
}

export function parseCardSenses(card) {
  if (!card) return [];
  let s = card.senses;
  if (typeof s === 'string') {
    try {
      s = JSON.parse(s);
    } catch {
      s = [];
    }
  }
  if (Array.isArray(s) && s.length > 0) return s;

  const rawMeanings = card.meaning || card.meanings;
  let meanings = [];
  if (Array.isArray(rawMeanings)) {
    meanings = rawMeanings;
  } else if (typeof rawMeanings === 'string' && rawMeanings.trim().length > 0) {
    meanings = rawMeanings.split(',').map((m) => m.trim()).filter(Boolean);
  }
  return meanings.map((m, idx) => ({
    sense_index: idx + 1,
    pos: [],
    meanings: [m],
  }));
}

export function renderVocabText(text, showFurigana) {
  if (!text) return null;
  const parts = text.split(/(\{[^}]*\}|_{2,}|＿{2,}|\(\s*\)|（\s*）)/);
  return parts.map((part, i) => {
    if (
      part === '{}' ||
      /^_{2,}$/.test(part) ||
      /^＿{2,}$/.test(part) ||
      /^\(\s*\)$/.test(part) ||
      /^（\s*）$/.test(part)
    ) {
      return (
        <span
          key={i}
          className="inline-block mx-1 border-b-[2.5px] border-sakura-dark/70 dark:border-white/80 font-bold"
          style={{ minWidth: '3rem' }}
        >
          &nbsp;&nbsp;&nbsp;&nbsp;
        </span>
      );
    }
    if (part.startsWith('{') && part.endsWith('}')) {
      return (
        <span
          key={i}
          className="inline-block mx-1 border-b-[2.5px] border-sakura dark:border-white pb-1 text-sakura-dark dark:text-white"
        >
          <FuriganaText text={part.slice(1, -1)} showFurigana={false} />
        </span>
      );
    }
    return <FuriganaText key={i} text={part} showFurigana={showFurigana} />;
  });
}
