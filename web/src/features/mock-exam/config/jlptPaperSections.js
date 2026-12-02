export const JLPT_MONDAI_META = {
  // Part 1: Written
  kanji_reading: {
    enTitle: 'Kanji Reading',
    jaTitle: '漢字読み',
    instruction: '＿＿＿の言葉の読み方として最もよいものを、１・２・３・４から一つ選びなさい。',
    example: {
      prompt: 'あたらしい [車] を買いました。',
      options: ['くるま', 'じてんしゃ', 'ふね', 'でんしゃ'],
      answerIndex: 1,
    },
  },
  kanji_writing: {
    enTitle: 'Orthography (Kanji Writing)',
    jaTitle: '表記',
    instruction: '＿＿＿の言葉を漢字で書くとき、最もよいものを、１・２・３・４から一つ選びなさい。',
    example: {
      prompt: '毎日 [とけい] を見ます。',
      options: ['時計', '時型', '待計', '持計'],
      answerIndex: 1,
    },
  },
  paraphrase: {
    enTitle: 'Paraphrases',
    jaTitle: '言い換え類義',
    instruction: '＿＿＿の言葉に意味が最も近いものを、１・２・３・４から一つ選びなさい。',
    example: {
      prompt: '彼は [いつも] 勉強している。',
      options: ['常に', 'たまに', '決して', '必ず'],
      answerIndex: 1,
    },
  },
  usage: {
    enTitle: 'Word Usage',
    jaTitle: '用法',
    instruction: '次の言葉の使い方として最もよいものを、１・２・３・４から一つ選びなさい。',
    example: {
      prompt: '【 りんご 】',
      options: [
        '私は毎日りんごを食べます。',
        'りんごに乗って学校へ行く。',
        'ペンでりんごを書く。',
        'りんごが降ってきた。',
      ],
      answerIndex: 1,
    },
  },
  fill_in_the_blank: {
    enTitle: 'Grammar Form',
    jaTitle: '文法形式の判断',
    instruction: '（　　　）に入れるのに最もよいものを、１・２・３・４から一つ選びなさい。',
    example: {
      prompt: '明日のホテルを（　　　）しました。',
      options: ['予約', '約束', '予定', '予期'],
      answerIndex: 1,
    },
  },
  scramble: {
    enTitle: 'Sentence Composition',
    jaTitle: '文の組み立て',
    instruction: '次の文の ★ に入る最もよいものを、１・２・３・４から一つ選びなさい。',
    example: {
      prompt: 'きのう、＿＿＿　＿＿＿　★　＿＿＿。',
      options: ['じしょを', '日本語の', '行きました。', '買いに'],
      answerIndex: 4,
    },
  },
  comprehension: {
    enTitle: 'Reading Comprehension',
    jaTitle: '内容理解',
    instruction: '次の文章を読んで、後の問いに対する答えとして最もよいものを、１・２・３・４から一つ選びなさい。',
    example: null,
  },

  // Part 2: Listening
  task_comprehension: {
    enTitle: 'Task-Based Comprehension',
    jaTitle: '課題理解',
    instruction: 'この問題では、まず質問を聞いてください。それから話を聞いて、問題用紙の１から４の中から、最もよいものを一つ選んでください。',
    example: {
      prompt: '例）まず質問を聞いて、会話のあとに最もよい行動を１〜４から選びます。',
      options: ['すぐ電話する', '明日また来る', 'メールを送る', 'そのまま待つ'],
      answerIndex: 3,
    },
  },
  key_point: {
    enTitle: 'Key-Point Comprehension',
    jaTitle: 'ポイント理解',
    instruction: 'この問題では、まず質問を聞いてください。そのあと、問題用紙を見てください。読む時間があります。それから話を聞いて、問題用紙の１から４の中から、最もよいものを一つ選んでください。',
    example: {
      prompt: '例）質問の条件に合う理由・選択肢を１〜４から選びます。',
      options: ['駅に近いから', '値段が安いから', '時間が早いから', '友達がすすめたから'],
      answerIndex: 2,
    },
  },
  outline: {
    enTitle: 'General Outline',
    jaTitle: '概要理解',
    instruction: 'この問題では、問題用紙に何も印刷されていません。まず話を聞いてください。それから、質問と返事（または選択肢）を聞いて、最もよいものを一つ選んでください。',
    example: null,
  },
  utterance: {
    enTitle: 'Utterance Expressions',
    jaTitle: '発話表現',
    instruction: '場面の音声を聞いて、何と言いますか。１から３（または４）の中から、最もよいものを一つ選んでください。',
    example: null,
  },
  quick_response: {
    enTitle: 'Quick Response',
    jaTitle: '即時応答',
    instruction: 'この問題では、問題用紙に何も印刷されていません。まず文を聞いてください。それから、それに対する返事を聞いて、１から３（または４）の中から、最もよいものを一つ選んでください。',
    example: null,
  },
  integrated: {
    enTitle: 'Integrated Comprehension',
    jaTitle: '統合理解',
    instruction: 'この問題では、長い話を聞いて、複数の条件に最もよく合うものを、１から４の中から一つ選んでください。',
    example: null,
  },
};
