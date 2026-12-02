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
      title: lang === 'ja' ? '1. 適用範囲とデータ最小化の原則' : '1. Scope & Data Minimization',
      content: lang === 'ja'
        ? '本プライバシーポリシーは、Otakufy（以下「本サービス」）における利用者情報の収集、保管、保護、および利用方法を定めるものです。本サービスはデータ最小化の原則に基づき、学習機能の提供に不可欠な情報（メールアドレス、任意の表示名・プロフィール設定、および獲得XP・連続学習日数・SRS復習間隔・バッチ進捗・クイズ履歴等の学習テレメトリ）のみを収集します。電話番号、クレジットカード番号、政府発行ID、住所等の機微な個人情報は一切収集いたしません。'
        : 'This Privacy Policy governs how Otakufy ("the Platform") collects, stores, safeguards, and processes your information. Under strict data-minimization principles, we collect only the minimum data necessary to operate your account and synchronize your study progress: your email address, optional display name/avatar, and learning telemetry (XP, streaks, SRS review intervals, active practice batches, and mock exam results). We never collect phone numbers, payment cards, government IDs, or physical addresses.',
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
      title: lang === 'ja' ? '5. 第三者インフラプロバイダーと残存リスクの開示' : '5. Third-Party Sub-Processors & Residual Risk Disclosure',
      content: lang === 'ja'
        ? '本サービスは、マネージドデータベースおよび認証基盤としてSupabase、グローバルエッジ配信・サーバーレス実行基盤としてVercel（および任意のGoogle OAuth連携）を利用しています。インターネット上のデータ送信やクラウド保管において100%の安全性を保証するシステムは存在しないため、各プロバイダーや通信経路における不可抗力・ゼロデイ脆弱性・利用者のパスワード使い回し等に起因する残存リスクについては、利用規約に定める免責および責任制限条項が適用されます。'
        : 'Otakufy relies on enterprise cloud sub-processors—specifically Supabase (database, authentication, and private object storage) and Vercel (application hosting and edge delivery), plus Google OAuth if you choose social sign-in. While we implement industry-standard safeguards, no internet transmission or cloud storage system can be guaranteed 100% impervious to zero-day exploits, upstream provider outages, or credential-stuffing attacks from third-party password reuse. Your use of the Platform is subject to the risk allocation and limitation of liability provisions in our Terms of Service.',
    },
    {
      title: lang === 'ja' ? '6. クッキー・ローカルストレージ・アカウント削除権' : '6. Local Storage, Retention & Account Deletion',
      content: lang === 'ja'
        ? '本サービスは行動追跡型広告クッキーを使用しません。ブラウザのlocalStorageは、UIテーマ・音量設定およびセッション維持のためにのみ使用されます。利用者はプロフィール設定または削除申請により、いつでもアカウントおよび関連する学習データの削除を求める権利を有します。'
        : 'We do not use third-party advertising or cross-site tracking cookies. Browser localStorage is used strictly for UI preferences (theme, audio volume) and session state. We retain your account data only as long as your account remains active, and you may request or initiate account and study-data deletion at any time through your profile settings.',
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
