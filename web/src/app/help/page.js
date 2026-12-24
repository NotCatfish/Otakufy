"use client";

import React, { useState } from 'react';
import Link from 'next/link';
import PageContainer from '../../components/PageContainer';
import SmoothFade from '../../components/SmoothFade';
import RevealText from '../../components/RevealText';
import { useLanguage } from '../../context/LanguageContext';
import { PageAnimationGate } from '@/context/PageAnimationContext';
import { PAGE_KEYS } from '@/config/pageKeys';

export default function HelpPage() {
  const { t } = useLanguage();
  const [openFaq, setOpenFaq] = useState(null);

  const FAQ_SECTIONS = [
    {
      category: t("Practice, SRS & Grading"),
      items: [
        {
          question: t("How does Spaced Repetition (SRS) work?"),
          summary: t("Otakufy uses a 'Mistakes Review Bucket' designed for immediate weak-spot recovery."),
          points: [
            t("Every missed question during practice is automatically added to your SRS queue."),
            t("You must answer a queued item correctly multiple times to clear it from your bucket."),
            t("Instead of forcing multi-day waits, you can drill your weak spots right away in SRS mode.")
          ]
        },
        {
          question: t("How do large practice sessions and Save Slots work?"),
          summary: t("Open/Free Mode lets you study any category and level with zero deck switch cooldowns."),
          points: [
            t("Automatic Rolling Loading: Sessions larger than 100 cards automatically load fresh cards as you progress."),
            t("No Switch Cooldown: You can start or switch decks freely at any time."),
            t("Browser-Local Save Slots: Save up to 2 mid-quiz sessions per mode locally in your browser.")
          ]
        },
        {
          question: t("How are typed answers graded? What about punctuation?"),
          summary: t("The grading engine focuses on core meaning and ignores minor formatting differences."),
          points: [
            t("Punctuation such as parentheses, commas, and hyphens is automatically stripped."),
            t("English filler words like 'to', 'a', and 'the' are ignored."),
            t("Example: If the official meaning is \"to take (home)\", typing \"take home\" or \"to take home\" is marked correct.")
          ]
        },
        {
          question: t("Can I practice Kanji readings without typing English meanings?"),
          summary: t("Yes — you can enable reading-only mode in Settings."),
          points: [
            t("Open Settings from the top navigation bar."),
            t("Enable 'Skip English Meaning (Kanji)' to only type Japanese readings during Kanji practice.")
          ]
        }
      ]
    },
    {
      category: t("JLPT Levels & Mock Exams"),
      items: [
        {
          question: t("Where should beginners start? (Hiragana & Katakana vs. JLPT N5)"),
          summary: t("Always learn Hiragana and Katakana first in the Kana module, then move on to JLPT N5 through N1."),
          points: [
            t("Step 1 — Kana (Hiragana & Katakana): Master all basic gojuon, dakuten, yoon combinations, and extended katakana before starting Kanji or grammar."),
            t("Step 2 — JLPT N5 to N1: Once you can read Kana smoothly, begin JLPT N5 and progress upward through N4, N3, N2, and N1.")
          ]
        },
        {
          question: t("What do the JLPT levels (N5 to N1) mean?"),
          summary: t("The JLPT (Japanese-Language Proficiency Test) measures Japanese ability across five tiers."),
          points: [
            t("N5 (Beginner): Foundational kana, ~100 basic kanji, core particles, and ~800 everyday words."),
            t("N4 (Elementary): Daily conversation grammar, ~300 kanji, and ~1,500 words."),
            t("N3 (Intermediate): Bridge to native reading, ~650 kanji, and ~3,750 words."),
            t("N2 (Upper Intermediate): News and workplace Japanese, ~1,000 kanji, and ~6,000 words."),
            t("N1 (Advanced): Academic, literary, and nuanced Japanese across 2,000+ kanji and ~10,000+ words.")
          ]
        },
        {
          question: t("How do the JLPT Mock Exams work?"),
          summary: t("Otakufy dynamically assembles 10,000+ unique 2-part JLPT N5–N1 mock exams."),
          points: [
            t("Part 1 (Written): Tests Kanji, Vocabulary, Grammar, and Reading Comprehension."),
            t("Part 2 (Listening): Uses native Japanese audio prompts just like the real exam."),
            t("Choose Practice Mode for untimed review or Strict Mode for authentic exam conditions.")
          ]
        },
        {
          question: t("What is the difference between Guest Mode and signing in?"),
          summary: t("Guests get full Open/Free access to study material, while signing in adds cloud sync and competitive features."),
          points: [
            t("Guest Mode (Open/Free): Full 15,082 JLPT + 245 Kana question bank, dynamic Mock Exams, browser-local XP/SRS/Save Slots, and a quick 12-hour human verification check."),
            t("Signed-In Account: Cross-device cloud sync, Leaderboard ranking, Friends, Daily Quests, JLPT Badge Exams, and Suggestions.")
          ]
        }
      ]
    },
    {
      category: t("XP, Streaks, Quests & Account"),
      items: [
        {
          question: t("How is XP calculated?"),
          summary: t("XP scales with JLPT difficulty and quest completions."),
          points: [
            t("Per correct answer: Kana/N5 = 1 XP, N4 = 2 XP, N3 = 3 XP, N2 = 4 XP, N1 = 5 XP."),
            t("Partially correct flashcards award half XP."),
            t("Completing Daily Quests grants bonus XP toward your level and leaderboard rank.")
          ]
        },
        {
          question: t("When do Daily Quests reset?"),
          summary: t("Daily Quests reset every day at Midnight (00:00) in your local timezone."),
          points: [
            t("Complete active quests and claim their rewards before 00:00 local time so progress is not lost.")
          ]
        },
        {
          question: t("What happens if I lose my daily streak?"),
          summary: t("Streaks track consecutive calendar days with at least one completed practice session."),
          points: [
            t("Completing any practice session before Midnight local time extends your streak by 1 day."),
            t("Missing a full day resets your streak counter back to 0.")
          ]
        },
        {
          question: t("How do Friends & Leaderboards work?"),
          summary: t("You can compare weekly/overall XP with friends or the wider community."),
          points: [
            t("Visit the Leaderboard tab to switch between global rankings and your Friends Leaderboard."),
            t("Adjust your profile visibility anytime under privacy options in Settings.")
          ]
        }
      ]
    },
    {
      category: t("Controls, Settings & Dictionary"),
      items: [
        {
          question: t("How do I turn off Furigana reading hints?"),
          summary: t("Furigana can be toggled off anytime for pure Kanji reading practice."),
          points: [
            t("Go to Settings via the navigation bar."),
            t("Turn off 'Show Furigana' to hide small reading aids above Kanji.")
          ]
        },
        {
          question: t("Why isn't my Japanese keyboard (IME) working?"),
          summary: t("Make sure your operating system input method is switched to Japanese Hiragana/Katakana."),
          points: [
            t("Windows: Press 'Win + Space' to switch to Japanese IME, then 'Alt + ~' to toggle Kana/Romaji."),
            t("macOS: Press 'Control + Space' or 'Control + Shift + J' to switch to Japanese input.")
          ]
        },
        {
          question: t("What can I look up in the Dictionary?"),
          summary: t("The Dictionary indexes 50,000+ Japanese-English entries for fast reference."),
          points: [
            t("Search by Kanji, Hiragana/Katakana, Romaji, or English meaning."),
            t("Inspect JLPT level tags, constituent Kanji breakdowns, Furigana readings, and example sentences.")
          ]
        }
      ]
    }
  ];

  const toggleFaq = (key) => {
    setOpenFaq(openFaq === key ? null : key);
  };

  return (
    <PageAnimationGate pageKey={PAGE_KEYS.HELP}>
    <PageContainer maxWidth="max-w-[1440px]" className="flex flex-col gap-6 sm:gap-12 w-full pb-12 sm:pb-20">
      
      {/* Hero Section */}
      <SmoothFade delay={0.1} className="flex flex-col items-start gap-2 sm:gap-3 border-b border-[var(--strong-border)] pb-5 sm:pb-8">
        <h1 className="text-2xl sm:text-4xl font-semibold tracking-tight text-white">
          <RevealText text={t("Help & Support")} baseDelay={0.2} />
        </h1>
        <p className="text-[var(--muted-text)] text-sm sm:text-[16.5px]">
          {t("Need a hand with your Japanese journey? Check out the guides below or reach out to the community for assistance.")}
        </p>
      </SmoothFade>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-5 sm:gap-8 items-start">
        
        {/* Row 1, Col 1: Quick Guides */}
        <SmoothFade delay={0.2} className="mb-card mb-card-static rounded-2xl p-5 sm:p-8 border border-[var(--strong-border)] h-full">
            <h2 className="text-lg sm:text-[22px] font-bold mb-4 sm:mb-6 tracking-wide">{t("Quick Guides")}</h2>
            <div className="flex flex-col gap-6">
                <div>
                    <h3 className="font-bold mb-2 text-[17px]">{t("Practice Modes")}</h3>
                    <ul className="flex flex-col gap-1.5 text-[15px] text-white/60 leading-relaxed list-disc pl-5">
                        <li><strong className="text-white font-semibold">{t("Kanji & Vocabulary:")}</strong> {t("Flashcard and typing drills with Furigana support and browser-local Save Slots.")}</li>
                        <li><strong className="text-white font-semibold">{t("Grammar & Comprehension:")}</strong> {t("Sentence patterns, particles, and JLPT paragraph reading questions.")}</li>
                        <li><strong className="text-white font-semibold">{t("Listening & Random:")}</strong> {t("Native Japanese audio comprehension and mixed N1–N5 review sessions.")}</li>
                        <li><strong className="text-white font-semibold">{t("SRS Review Bucket:")}</strong> {t("Missed questions automatically queue up for focused weak-spot repetition.")}</li>
                    </ul>
                </div>
                <div>
                    <h3 className="font-bold mb-2 text-[17px]">{t("JLPT Guides & Mock Exams")}</h3>
                    <ul className="flex flex-col gap-1.5 text-[15px] text-white/60 leading-relaxed list-disc pl-5">
                        <li>
                          <Link href="/guide" className="text-white font-semibold hover:underline">{t("JLPT N5–N1 Study Guide")}</Link>: {t("Kanji/word targets, study methods, 14-word self-checks, and direct level-locked practice.")}
                        </li>
                        <li>
                          <Link href="/mock-exam" className="text-white font-semibold hover:underline">{t("10,000+ Dynamic Mock Exams")}</Link>: {t("2-part JLPT simulations (Written + Listening audio) in Practice or Strict timed mode.")}
                        </li>
                    </ul>
                </div>
                <div>
                    <h3 className="font-bold mb-2 text-[17px]">{t("Dictionary & Settings")}</h3>
                    <p className="text-[15px] text-white/60 leading-relaxed">
                        {t("Search 50,000+ entries in the")}{' '}
                        <Link href="/dictionary" className="text-white font-semibold hover:underline">{t("Dictionary")}</Link>{' '}
                        {t("for Kanji breakdowns, Furigana, JLPT tags, and example sentences, or customize Furigana, Reading-Only Kanji, and themes in")}{' '}
                        <Link href="/settings" className="text-white font-semibold hover:underline">{t("Settings")}</Link>.
                    </p>
                </div>
            </div>
        </SmoothFade>

        {/* Row 1, Col 2: Connect & Community */}
        <SmoothFade delay={0.3} className="mb-card mb-card-static rounded-2xl p-5 sm:p-8 border border-[var(--strong-border)] flex flex-col gap-4 h-full">
            <h2 className="text-lg sm:text-[22px] font-bold mb-2 sm:mb-4 tracking-wide">{t("Connect")}</h2>
            
            <a 
                href="https://discord.gg/MZAzKxXmEU" 
                target="_blank" 
                rel="noreferrer"
                className="flex items-center justify-between p-4 bg-[var(--surface)] border border-[var(--strong-border)] rounded-xl hover:border-[var(--strong-border)] transition-colors group"
            >
                <div className="flex flex-col">
                    <span className="font-semibold text-[16px] text-white">{t("Join our Discord")}</span>
                    <span className="text-[14.5px] text-white/30">{t("Chat with learners & report bugs")}</span>
                </div>
                <svg className="w-5 h-5 text-white/30 group-hover:text-white transition-colors" fill="currentColor" viewBox="0 0 24 24"><path d="M20.317 4.3698a19.7913 19.7913 0 00-4.8851-1.5152.0741.0741 0 00-.0785.0371c-.211.3753-.4447.8648-.6083 1.2495-1.8447-.2762-3.68-.2762-5.4868 0-.1636-.3933-.4058-.8742-.6177-1.2495a.077.077 0 00-.0785-.037 19.7363 19.7363 0 00-4.8852 1.515.0699.0699 0 00-.0321.0277C.5334 9.0458-.319 13.5799.0992 18.0578a.0824.0824 0 00.0312.0561c2.0528 1.5076 4.0413 2.4228 5.9929 3.0294a.0777.0777 0 00.0842-.0276c.4616-.6304.8731-1.2952 1.226-1.9942a.076.076 0 00-.0416-.1057c-.6528-.2476-1.2743-.5495-1.8722-.8923a.077.077 0 01-.0076-.1277c.1258-.0943.2517-.1923.3718-.2914a.0743.0743 0 01.0776-.0105c3.9278 1.7933 8.18 1.7933 12.0614 0a.0739.0739 0 01.0785.0095c.1202.099.246.1981.3728.2924a.077.077 0 01-.0066.1276 12.2986 12.2986 0 01-1.873.8914.0766.0766 0 00-.0407.1067c.3604.698.7719 1.3628 1.225 1.9932a.076.076 0 00.0842.0286c1.961-.6067 3.9495-1.5219 6.0023-3.0294a.077.077 0 00.0313-.0552c.5004-5.177-.8382-9.6739-3.5485-13.6604a.061.061 0 00-.0312-.0286zM8.02 15.3312c-1.1825 0-2.1569-1.0857-2.1569-2.419 0-1.3332.9555-2.4189 2.157-2.4189 1.2108 0 2.1757 1.0952 2.1568 2.419 0 1.3332-.9555 2.4189-2.1569 2.4189zm7.9748 0c-1.1825 0-2.1569-1.0857-2.1569-2.419 0-1.3332.9554-2.4189 2.1569-2.4189 1.2108 0 2.1757 1.0952 2.1568 2.419 0 1.3332-.946 2.4189-2.1568 2.4189Z"/></svg>
            </a>

            <div className="flex flex-col p-4 bg-[var(--surface)] border border-[var(--strong-border)] rounded-xl mt-2">
                <span className="font-semibold text-white text-[16px]">{t("Direct Support & Privacy Requests")}</span>
                <span className="text-[14.5px] text-white/30 mt-1">{t("For account, security, or privacy inquiries:")}</span>
                <a href="https://github.com/NotCatfish/Otakufy/issues" target="_blank" rel="noreferrer" className="text-white/50 mb-mono text-[14.5px] mt-2 hover:text-white transition-colors">
                    github.com/NotCatfish/Otakufy/issues
                </a>
            </div>
        </SmoothFade>

        {/* Row 2: FAQ Accordion (Full Width, Categorized) */}
        <div className="mb-card mb-card-static rounded-2xl p-5 sm:p-8 border border-[var(--strong-border)] h-full md:col-span-2">
            <h2 className="text-lg sm:text-[22px] font-bold mb-4 sm:mb-6 tracking-wide">{t("Frequently Asked Questions")}</h2>
            <div className="flex flex-col gap-8">
                {FAQ_SECTIONS.map((section, sIdx) => (
                    <div key={section.category} className="flex flex-col gap-3">
                        <h3 className="text-[15px] font-semibold uppercase tracking-wider text-white/60 border-b border-[var(--strong-border)] pb-2">
                            {section.category}
                        </h3>
                        <div className="flex flex-col gap-3">
                            {section.items.map((faq, iIdx) => {
                                const faqKey = `${sIdx}-${iIdx}`;
                                const isOpen = openFaq === faqKey;
                                return (
                                    <div
                                        key={faqKey}
                                        className={`group flex flex-col border rounded-xl overflow-hidden transition-all duration-300 ${
                                            isOpen
                                                ? 'bg-[var(--foreground)] text-[var(--background)] border-[var(--foreground)] dark:bg-[color-mix(in_srgb,var(--heading-color)_65%,#0b1220)] dark:text-white dark:border-[var(--heading-color)]'
                                                : 'bg-[var(--card-bg)] dark:bg-[#262626] border-[var(--strong-border)] text-[var(--foreground)] dark:text-white hover:bg-[var(--foreground)] hover:text-[var(--background)] hover:border-[var(--foreground)] dark:hover:bg-[color-mix(in_srgb,var(--heading-color)_65%,#0b1220)] dark:hover:text-white dark:hover:border-[var(--heading-color)]'
                                        }`}
                                    >
                                        <button
                                            onClick={() => toggleFaq(faqKey)}
                                            aria-expanded={isOpen}
                                            className="flex justify-between items-center gap-4 p-4 text-left transition-colors focus:outline-none cursor-pointer"
                                        >
                                            <span className="font-semibold text-[16px] text-inherit">{faq.question}</span>
                                            <svg
                                                className={`w-4 h-4 shrink-0 text-inherit opacity-75 transform transition-transform duration-300 ${isOpen ? 'rotate-180 opacity-100' : 'group-hover:opacity-100'}`}
                                                fill="none" viewBox="0 0 24 24" stroke="currentColor"
                                            >
                                                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
                                            </svg>
                                        </button>

                                        <div
                                            className={`overflow-hidden transition-all duration-300 ease-in-out ${isOpen ? 'max-h-[32rem] opacity-100' : 'max-h-0 opacity-0'}`}
                                        >
                                            <div className="p-4 pt-3 text-[15.5px] leading-relaxed border-t border-white/20 flex flex-col gap-2">
                                                <p className="font-medium text-inherit">{faq.summary}</p>
                                                <ul className="list-disc pl-5 flex flex-col gap-1 text-inherit opacity-90">
                                                    {faq.points.map((pt, pIdx) => (
                                                        <li key={pIdx}>{pt}</li>
                                                    ))}
                                                </ul>
                                            </div>
                                        </div>
                                    </div>
                                );
                            })}
                        </div>
                    </div>
                ))}
            </div>
        </div>

      </div>
    </PageContainer>
    </PageAnimationGate>
  );
}
