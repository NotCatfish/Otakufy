"use client";

import React from 'react';
import Link from 'next/link';
import PageContainer from '@/components/PageContainer';
import SmoothFade from '@/components/SmoothFade';
import RevealText from '@/components/RevealText';
import { useLanguage } from '@/context/LanguageContext';

export default function TermsPage() {
  const { lang, t } = useLanguage();

  const sections = [
    {
      title: lang === 'ja' ? '1. クリックラップ同意および法的拘束力' : '1. Binding Clickwrap Acceptance & Eligibility',
      content: lang === 'ja'
        ? '登録画面またはログイン画面の同意チェックボックスを選択し、アカウントを作成、サインイン、またはOtakufy（以下「本プラットフォーム」）を利用することにより、利用者は本利用規約およびプライバシーポリシー（v2026.12）を精読・理解し、これらに法的に拘束されることに明示的に同意したものとみなされます。本規約のいずれかの条項に同意いただけない場合は、アカウントを作成せず、直ちに本プラットフォームの利用を中止してください。'
        : 'By checking the acceptance box and clicking "Register", "Continue with Google", or otherwise accessing or using Otakufy ("the Platform"), you acknowledge that you have read, understood, and enter into a legally binding agreement to these Terms of Service and our Privacy Policy (v2026.12). If you do not agree to every provision herein, you must not create an account and must immediately discontinue all use of the Platform.',
    },
    {
      title: lang === 'ja' ? '2. 非営利・教育目的および「現状有姿（AS-IS）」免責' : '2. Educational Purpose & Strict "AS-IS" Disclaimer of Warranties',
      content: lang === 'ja'
        ? '本プラットフォームは、個人の日本語学習（JLPT N5〜N1対策・SRS練習）および独立したソフトウェア開発プロジェクトとして無償提供されています。本サービスは「現状有姿（AS-IS）」かつ「提供可能な範囲（AS-AVAILABLE）」で提供され、商品性、特定目的への適合性、正確性、無停止稼働、または完全なセキュリティ保証を含む、明示・黙示・法定を問わず一切の保証を行いません。'
        : 'Otakufy is an independent, non-commercial educational software platform provided free of charge for personal Japanese language study. TO THE FULLEST EXTENT PERMITTED BY APPLICABLE LAW, THE PLATFORM IS PROVIDED STRICTLY ON AN "AS-IS" AND "AS-AVAILABLE" BASIS, WITHOUT WARRANTIES OF ANY KIND, WHETHER EXPRESS, IMPLIED, OR STATUTORY, INCLUDING WITHOUT LIMITATION ANY IMPLIED WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE, ACCURACY, CONTINUOUS AVAILABILITY, OR NON-INFRINGEMENT.',
    },
    {
      title: lang === 'ja' ? '3. アカウント管理責任および認証情報の自己防衛' : '3. Account Security, Credential Hygiene & User Responsibility',
      content: lang === 'ja'
        ? '利用者は、登録したメールアドレスおよびパスワードを含むアカウント認証情報の機密性を保持し、他サービスと重複しない強固で一意なパスワードを設定する単独の責任を負います。利用者の端末管理不備、フィッシング被害、または他サイトでのパスワード使い回しに起因する不正アクセスや情報漏洩について、運営者は一切の責任を負いません。'
        : 'You are solely responsible for maintaining the confidentiality of your login credentials and for using a strong, unique password not reused on any other third-party website or service. You accept full responsibility for all activity occurring under your account. The Platform operator shall not be responsible for any unauthorized access, credential stuffing, or compromise resulting from password reuse, phishing, or insecurity on your personal devices.',
    },
    {
      title: lang === 'ja' ? '4. 責任の制限・データインシデントおよび間接損害の免責' : '4. Limitation of Liability & Security Incident Risk Allocation',
      content: lang === 'ja'
        ? '適用される強行法規により免責が禁止される場合を除き、本プラットフォームの制作者、開発者、および運営者は、本サービスの利用・利用不能・第三者クラウド基盤（Supabase、Vercel等）の障害・サイバー攻撃・不正アクセス・データ消失・学習履歴のリセット・サービス中断に起因して発生した一切の直接損害、間接損害、付随的損害、特別損害、結果的損害、または懲罰的損害について、契約責任、不法行為責任、過失その他いかなる法理論に基づく場合であっても一切の責任を負いません。無償提供サービスの性質上、いかなる場合も運営者の総賠償責任額は適用法令が許す最小限度（最大0米ドルまたは利用者が実際に支払った金額）を上限とします。'
        : 'TO THE MAXIMUM EXTENT PERMITTED BY APPLICABLE LAW, IN NO EVENT SHALL THE CREATOR, DEVELOPER, OR OPERATOR OF OTAKUFY BE LIABLE FOR ANY DIRECT, INDIRECT, INCIDENTAL, SPECIAL, CONSEQUENTIAL, EXEMPLARY, OR PUNITIVE DAMAGES—INCLUDING BUT NOT LIMITED TO LOSS OF DATA, STUDY PROGRESS RESETS, UNAUTHORIZED ACCESS, THIRD-PARTY CLOUD SUB-PROCESSOR OUTAGES OR BREACHES (INCLUDING SUPABASE OR VERCEL), CYBERATTACKS, OR SERVICE INTERRUPTIONS—ARISING OUT OF OR IN CONNECTION WITH YOUR USE OF THE PLATFORM, WHETHER BASED IN CONTRACT, TORT, NEGLIGENCE, STRICT LIABILITY, OR OTHERWISE, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGES. BECAUSE THE PLATFORM IS PROVIDED FREE OF CHARGE, THE OPERATOR\'S TOTAL AGGREGATE LIABILITY FOR ANY CLAIM SHALL NOT EXCEED THE GREATER OF ZERO DOLLARS ($0.00 USD) OR THE AMOUNT YOU PAID TO USE THE PLATFORM IN THE PRECEDING TWELVE (12) MONTHS.',
    },
    {
      title: lang === 'ja' ? '5. 補償（インデムニフィケーション）' : '5. Indemnification',
      content: lang === 'ja'
        ? '利用者は、本規約への違反、不正アクセス・スクレイピング行為、または第三者の権利侵害に起因して生じたあらゆる請求、損失、法的費用について、運営者を防御し、補償し、免責することに同意します。'
        : 'You agree to indemnify, defend, and hold harmless the creator and operator of Otakufy from and against any claims, liabilities, damages, losses, and reasonable expenses arising out of your violation of these Terms, misuse of the Platform, automated scraping, or infringement of any third-party rights.',
    },
    {
      title: lang === 'ja' ? '6. 禁止事項および不正利用・スクレイピング対策' : '6. Acceptable Use & Anti-Scraping Enforcement',
      content: lang === 'ja'
        ? '利用者は、自動化ツールによる問題データの大量取得（スクレイピング）、レート制限やアクセス制御の回避、DDoS攻撃、脆弱性の不正探索、リバースエンジニアリングを行わないことに同意します。違反が確認された場合、運営者は事前の通知なくアカウントやIPアクセスを制限・停止する権利を有します。'
        : 'You agree not to engage in automated scraping, bulk harvesting of question banks, bypassing rate limits or access controls, denial-of-service attacks, vulnerability probing, or reverse engineering of Platform endpoints. The operator reserves the right to suspend or terminate access without prior notice upon suspected violation.',
    },
    {
      title: lang === 'ja' ? '7. 知的財産権・分離可能性・規約改定' : '7. Intellectual Property, Severability & Entire Agreement',
      content: lang === 'ja'
        ? '本プラットフォームのUIデザインおよびコードは制作者に帰属し、日本語辞書データはEDRDG（JMdict/KANJIDIC）等のオープンライセンスに基づきます。本規約の一部条項が無効と判断された場合でも、残りの条項は引き続き完全な効力を有します。本規約およびプライバシーポリシーは、利用者と運営者との間の完全な合意を構成します。'
        : 'The Platform interface and software are the property of the creator; Japanese linguistic datasets utilize open community resources (including EDRDG JMdict and KANJIDIC). If any provision of these Terms is held unenforceable under applicable law, the remaining provisions shall remain in full force and effect. These Terms and the Privacy Policy constitute the entire agreement between you and Otakufy.',
    },
  ];

  return (
    <PageContainer maxWidth="max-w-4xl" className="flex flex-col gap-8 w-full pb-20">
      {/* Header */}
      <SmoothFade delay={0.05} className="flex flex-col items-start gap-3 border-b border-[var(--strong-border)] pb-6">
        <Link 
          href="/"
          className="text-[12px] font-mono text-[var(--muted-text)] hover:text-[var(--theme-color)] transition-colors flex items-center gap-1.5"
        >
          <span>&larr;</span> {t("Back to Dashboard", "Back to Dashboard")}
        </Link>
        <h1 className="text-2xl sm:text-3xl md:text-4xl font-serif font-bold tracking-tight text-[var(--foreground)]">
          <RevealText text={lang === 'ja' ? '利用規約' : 'Terms of Service'} delay={0.1} />
        </h1>
        <p className="text-[16px] text-[var(--muted-text)] font-sans">
          {lang === 'ja' 
            ? '最終改定日: 2026年12月 · Otakufy 教育プラットフォーム利用契約 (v2026.12)' 
            : 'Last Updated: December 2026 · Otakufy Educational Platform User Agreement (v2026.12)'}
        </p>
      </SmoothFade>

      {/* Overview Notice */}
      <SmoothFade delay={0.15}>
        <div className="p-4 rounded-2xl bg-[var(--surface)] border border-[var(--strong-border)] text-[16px] leading-relaxed text-[var(--foreground)]">
          <p className="font-semibold mb-1">
            {lang === 'ja' ? '重要な法的通知' : 'Important Legal Notice'}
          </p>
          <p className="text-[var(--muted-text)]">
            {lang === 'ja'
              ? 'Otakufyは日本語学習者のために無償で提供される独立系教育プラットフォームです。登録・利用にあたっては、以下の責任制限および利用条件への同意が必要です。'
              : 'Otakufy is an independent educational web application provided free of charge. Account registration and continued use are conditioned on your explicit acceptance of the warranties disclaimer, risk allocation, and limitation of liability below.'}
          </p>
        </div>
      </SmoothFade>

      {/* Sections */}
      <div className="flex flex-col gap-6">
        {sections.map((section, idx) => (
          <SmoothFade key={idx} delay={0.2 + idx * 0.05}>
            <div className="p-4 sm:p-6 rounded-2xl bg-[var(--surface)] border border-[var(--strong-border)] space-y-2">
              <h2 className="text-lg sm:text-[22px] font-serif font-bold text-[var(--foreground)]">
                {section.title}
              </h2>
              <p className="text-[16px] leading-relaxed text-[var(--muted-text)] font-sans">
                {section.content}
              </p>
            </div>
          </SmoothFade>
        ))}
      </div>

      {/* Footer Navigation */}
      <SmoothFade delay={0.6} className="pt-6 border-t border-[var(--strong-border)] flex justify-between items-center text-[12px] text-[var(--muted-text)]">
        <Link href="/privacy" className="hover:text-[var(--theme-color)] transition-colors underline">
          {lang === 'ja' ? 'プライバシーポリシーを見る →' : 'View Privacy Policy →'}
        </Link>
        <Link href="/help" className="hover:text-[var(--theme-color)] transition-colors underline">
          {lang === 'ja' ? 'ヘルプ & FAQ' : 'Help & FAQ'}
        </Link>
      </SmoothFade>
    </PageContainer>
  );
}
