"use client";

import React from 'react';
import Link from 'next/link';
import PageContainer from '@/components/PageContainer';
import SmoothFade from '@/components/SmoothFade';
import RevealText from '@/components/RevealText';
import { useLanguage } from '@/context/LanguageContext';

export default function PrivacyPage() {
  const { lang, t } = useLanguage();

  const sections = [
    {
      title: lang === 'ja' ? '1. 管理者情報・適用範囲・法的根拠' : '1. Controller Identity, Scope & Lawful Basis',
      content: lang === 'ja'
        ? '本サービス（Otakufy）のデータ管理者は、プロジェクトメンテナー NotCatfish（GitHub: https://github.com/NotCatfish 、お問い合わせ・プライバシー窓口: https://github.com/NotCatfish/Otakufy/issues および公式Discord）です。本サービスはGDPR第6条に基づき、(a) アカウント認証および学習進捗同期のための契約の履行、(b) 利用者の明示的同意（利用規約・ポリシーへの同意チェックボックス）、および (c) 不正アクセスやスクレイピング防止のための正当な利益に基づいて最小限のデータ（メールアドレス、任意の表示名・アバター、学習テレメトリ）のみを処理します。'
        : 'The Data Controller for Otakufy is project maintainer NotCatfish (GitHub: https://github.com/NotCatfish; contact via https://github.com/NotCatfish/Otakufy/issues or our official Discord). Under GDPR Art. 6, we process only the minimum data necessary—email address, optional display name/avatar, and learning telemetry—under: (a) performance of a contract (operating your account and study sync), (b) your explicit consent (clickwrap agreement), and (c) legitimate interests (rate limiting, anti-scraping, and service security).',
    },
    {
      title: lang === 'ja' ? '2. メールアドレス・認証情報・パスワードの暗号化保護' : '2. Safeguarding Email, Passwords & Authentication Data',
      content: lang === 'ja'
        ? '利用者のパスワードが平文で保存、記録、または送信されることは一切ありません。すべての認証はHTTPS/TLSによる通信暗号化のもと、Supabase Auth基盤上で業界標準のソルト付き一方向暗号化ハッシュ（bcrypt）を用いて処理されます。運営者・開発者・データベース管理者のいずれも利用者のパスワードを復号または閲覧することは技術的に不可能です。また、認証トークン（JWT）は署名検証（HS256/JWKS）によって改ざんを防止しています。'
        : 'Your password is never stored, logged, or transmitted in plaintext. All authentication traffic is encrypted in transit via HTTPS/TLS, and credentials are processed exclusively by Supabase Auth using salted, one-way cryptographic hashing (bcrypt). Neither the Platform operator nor any database administrator can view, decrypt, or recover your password. Session tokens (JWTs) are cryptographically verified on every authenticated API request.',
    },
    {
      title: lang === 'ja' ? '3. データベース分離（RLS）とバックエンド境界保護' : '3. Database Isolation (RLS) & Server-Side Security Boundaries',
      content: lang === 'ja'
        ? 'データベース上のすべてのユーザーテーブルにはPostgreSQLの行レベルセキュリティ（Row-Level Security: RLS）が有効化されており、各利用者は自身のデータのみにアクセスが制限されます。特権キー（service_roleキー）や内部共有シークレットはブラウザ側（クライアントバンドル）に一切含まれず、サーバー間プロキシ認証および署名付きリクエストによって保護されています。'
        : 'All user-scoped database tables enforce PostgreSQL Row-Level Security (RLS), isolating each user\'s records at the database engine level. Privileged backend credentials (such as Supabase service-role keys and internal proxy secrets) are never bundled into or exposed to client browsers, and internal API routes enforce strict server-to-server proxy verification, header sanitization, and per-IP rate limiting.',
    },
    {
      title: lang === 'ja' ? '4. 利用目的と第三者への非売却・非提供' : '4. Purpose of Processing & Zero Commercial Data Sales',
      content: lang === 'ja'
        ? '収集したメールアドレスおよび学習データは、(a) アカウント認証・パスワード復旧・本人確認、(b) 複数デバイス間での学習進捗同期およびSRS計算、(c) 公開設定に応じたリーダーボード表示、および (d) 不正アクセスやスクレイピング防止のためのセキュリティ監視にのみ使用されます。本サービスは、利用者の個人情報を広告主、データブローカー、または第三者に販売・貸与・商業譲渡することは一切ありません。'
        : 'Your email address and study data are processed solely to: (a) authenticate your account and deliver security/password-recovery emails; (b) synchronize your SRS intervals, practice batches, and mock exam history across devices; (c) display optional opt-in leaderboard rankings; and (d) enforce rate limits and abuse prevention. We never sell, rent, trade, or monetize your personal data to advertisers or data brokers.',
    },
    {
      title: lang === 'ja' ? '5. 復処理者（サブプロセッサ）および越境移転の開示' : '5. Sub-Processors & International Transfers',
      content: lang === 'ja'
        ? '本サービスは、(1) Supabase（データベース・認証・ストレージ）、(2) Vercel（ホスティング、Vercel Analytics、Speed Insights）、(3) Google OAuth（任意のソーシャルログイン）、(4) Sentry（エラー監視・パフォーマンス診断、明示的同意なきセッションリプレイは無効化）、(5) Brevo SMTP（認証メール配信）、(6) Microsoft Edge TTS（音声合成）、および (7) Upstash（ハッシュ化識別子を用いた分散レート制限・不正アクセス防止）を利用しています。各事業者のデータは標準契約条項（SCC）等の適切な保護措置のもとで処理されます。'
        : 'Otakufy relies on the following sub-processors: (1) Supabase (PostgreSQL database, authentication, and object storage), (2) Vercel (application hosting, Vercel Analytics, and Vercel Speed Insights), (3) Google OAuth (optional social sign-in), (4) Sentry (error diagnostics with Session Replay disabled by default), (5) Brevo SMTP (transactional authentication emails), (6) Microsoft Edge TTS (audio synthesis), and (7) Upstash (distributed Redis rate limiting and abuse prevention using hashed request identifiers). Cross-border transfers rely on applicable safeguards such as Standard Contractual Clauses (SCCs).',
    },
    {
      title: lang === 'ja' ? '6. ブラウザ保存領域・保持期間・利用者の権利（GDPR）' : '6. Browser Storage, Retention & Your GDPR Rights',
      content: lang === 'ja'
        ? '本サービスは広告トラッキングクッキーを使用しません。ブラウザのlocalStorage（テーマ、学習設定、進捗キャッシュ、同意記録）、sessionStorage（リーダーボード・フレンドの一時キャッシュ）、およびIndexedDB（localforageによる問題デッキキャッシュ）を使用します。アカウントデータは退会まで保持され、プロフィール設定からいつでもデータエクスポート（JSON）およびアカウントの完全削除を実行できます。また、アクセス権、訂正権、処理制限・異議申立権、および監督機関への不服申立権を有します。'
        : 'We do not use advertising or cross-site tracking cookies. Browser storage is used for functional state: localStorage (theme, user preferences, study saves, and consent state), sessionStorage (temporary leaderboard and friends cache), and IndexedDB via localforage (offline question deck caching). Account data is retained while your account is active. Under GDPR Art. 15–20, you have the right to access, rectify, export (JSON download in Profile Settings), erase (Delete Account in Profile Settings), restrict or object to processing, and lodge a complaint with a supervisory authority.',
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
        <h1 className="text-3xl md:text-4xl font-serif font-bold tracking-tight text-[var(--foreground)]">
          <RevealText text={lang === 'ja' ? 'プライバシーポリシー' : 'Privacy Policy'} delay={0.1} />
        </h1>
        <p className="text-[13px] text-[var(--muted-text)] font-sans">
          {lang === 'ja' 
            ? '最終改定日: 2026年12月 · Otakufy データ保護・セキュリティ基準 (v2026.12)' 
            : 'Last Updated: December 2026 · Otakufy Data Protection & Security Standard (v2026.12)'}
        </p>
      </SmoothFade>

      {/* Security Reassurance Box */}
      <SmoothFade delay={0.15}>
        <div className="p-4 rounded-2xl bg-[var(--surface)] border border-[var(--strong-border)] text-[13px] leading-relaxed text-[var(--foreground)] flex items-start gap-3">
          <div className="w-8 h-8 rounded-full bg-[var(--theme-color)]/15 text-[var(--theme-color)] flex items-center justify-center shrink-0 font-bold text-sm">
            ✓
          </div>
          <div>
            <p className="font-semibold mb-0.5">
              {lang === 'ja' ? '多層防御・暗号化保護' : 'Defense-in-Depth Data Protection'}
            </p>
            <p className="text-[var(--muted-text)]">
              {lang === 'ja'
                ? 'Otakufyは広告やデータ販売を行いません。通信はTLSで暗号化され、パスワードはSupabase Authによりソルト付きbcryptで一方向ハッシュ化され、すべてのテーブルでRLS（行レベルセキュリティ）が強制されています。'
                : 'Otakufy does not serve ads or sell personal data. Traffic is encrypted via TLS, passwords are salted and one-way hashed (bcrypt) by Supabase Auth, and PostgreSQL Row-Level Security (RLS) isolates user records.'}
            </p>
          </div>
        </div>
      </SmoothFade>

      {/* Sections */}
      <div className="flex flex-col gap-6">
        {sections.map((section, idx) => (
          <SmoothFade key={idx} delay={0.2 + idx * 0.05}>
            <div className="p-6 rounded-2xl bg-[var(--surface)] border border-[var(--strong-border)] space-y-2">
              <h2 className="text-lg font-serif font-semibold text-[var(--foreground)]">
                {section.title}
              </h2>
              <p className="text-[13px] leading-relaxed text-[var(--muted-text)] font-sans">
                {section.content}
              </p>
            </div>
          </SmoothFade>
        ))}
      </div>

      {/* Footer Navigation */}
      <SmoothFade delay={0.6} className="pt-6 border-t border-[var(--strong-border)] flex justify-between items-center text-[12px] text-[var(--muted-text)]">
        <Link href="/terms" className="hover:text-[var(--theme-color)] transition-colors underline">
          {lang === 'ja' ? '利用規約を見る →' : 'View Terms of Service →'}
        </Link>
        <Link href="/help" className="hover:text-[var(--theme-color)] transition-colors underline">
          {lang === 'ja' ? 'ヘルプ & FAQ' : 'Help & FAQ'}
        </Link>
      </SmoothFade>
    </PageContainer>
  );
}
