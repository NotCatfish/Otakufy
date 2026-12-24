import Script from "next/script";
import { Noto_Serif_JP, Noto_Sans_JP, Geist_Mono } from "next/font/google";

import "./globals.css";
import Navigation from "@/components/Navigation";
import GlobalKeyHandler from "@/components/GlobalKeyHandler";
import { LanguageProvider } from "@/context/LanguageContext";

import DynamicSeasonalAnimation from "@/components/DynamicSeasonalAnimation";
import TelemetryWrapper from "@/components/TelemetryWrapper";
import SmoothScroll from "@/components/SmoothScroll";
import GuestTurnstileProvider from "@/components/GuestTurnstileProvider";
import { serializeJsonLd } from "@/lib/sanitize";

const notoSerif = Noto_Serif_JP({
  variable: "--font-noto-serif",
  subsets: ["latin"],
  weight: ["400", "700"],
});

const notoSans = Noto_Sans_JP({
  variable: "--font-noto-sans",
  subsets: ["latin"],
  weight: ["400", "700"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

export const metadata = {
  metadataBase: new URL(process.env.NEXT_PUBLIC_SITE_URL || 'https://otakufy.vercel.app'),
  title: {
    default: "Otakufy | Master Japanese with SRS & Gamified Learning",
    template: "%s | Otakufy",
  },
  description: "Free Japanese learning platform with no login required: 15,000+ JLPT N5–N1 Kanji, Vocabulary, Grammar, Reading & Listening questions, 10,000+ dynamic mock exams with audio, SRS flashcards, and a 50,000+ word dictionary.",
  keywords: ["Japanese learning", "JLPT", "Kanji study", "SRS flashcards", "Japanese dictionary", "learn Hiragana", "learn Katakana", "Otakufy"],
  authors: [{ name: "Otakufy Team" }],
  creator: "Otakufy",
  openGraph: {
    type: "website",
    locale: "en_US",
    url: "/",
    siteName: "Otakufy",
    title: "Otakufy | Master Japanese with SRS & Gamified Learning",
    description: "Level up your Japanese proficiency with gamified SRS flashcards, JLPT vocabulary, live leaderboards, and interactive quizzes.",
    images: [
      {
        url: "/opengraph-image",
        width: 1200,
        height: 630,
        alt: "Otakufy - Gamified Japanese Learning Platform",
      },
    ],
  },
  twitter: {
    card: "summary_large_image",
    title: "Otakufy | Master Japanese with SRS & Gamified Learning",
    description: "Level up your Japanese proficiency with gamified SRS flashcards, JLPT vocabulary, live leaderboards, and interactive quizzes.",
    images: ["/opengraph-image"],
    creator: "@otakufy",
  },
  icons: {
    icon: "/icon.svg",
    shortcut: "/icon.svg",
    apple: "/apple-icon",
  },
  manifest: "/manifest.json",
};

export const viewport = {
  width: "device-width",
  initialScale: 1,
};

import { TransitionProvider } from "@/context/TransitionContext";
import Footer from "@/components/Footer";

export default function RootLayout({ children }) {
  const siteUrl = process.env.NEXT_PUBLIC_SITE_URL || 'https://otakufy.vercel.app';
  const structuredData = {
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": "WebSite",
        "name": "Otakufy",
        "alternateName": ["Otakufy Japanese", "otakufy.vercel.app"],
        "url": siteUrl,
        "potentialAction": {
          "@type": "SearchAction",
          "target": `${siteUrl}/dictionary?q={search_term_string}`,
          "query-input": "required name=search_term_string",
        },
      },
      {
        "@type": "WebApplication",
        "name": "Otakufy",
        "url": siteUrl,
        "applicationCategory": "EducationalApplication",
        "operatingSystem": "Web",
        "inLanguage": ["en", "ja"],
        "description": "Gamified Japanese learning platform for JLPT N5–N1 with Spaced Repetition System (SRS) flashcards, listening practice, mock exams, and a 50,000+ word dictionary.",
      },
    ],
  };
  return (
    <html lang="en" className={`${notoSerif.variable} ${notoSans.variable} ${geistMono.variable} font-serif h-full antialiased`} suppressHydrationWarning>
      <head>
        <script
          type="application/ld+json"
          dangerouslySetInnerHTML={{ __html: serializeJsonLd(structuredData) }}
        />
        <Script
          id="otakufy-theme-init"
          src="/theme-init.js"
          strategy="beforeInteractive"
        />
      </head>
      <body className="min-h-full flex flex-col mb-bg text-[var(--foreground)] transition-colors" suppressHydrationWarning>
        <div aria-hidden="true" className="theme-backdrop" />
        <LanguageProvider>
          <TransitionProvider>
            <SmoothScroll />
            <Navigation />
            
            <DynamicSeasonalAnimation />
            {/* Main Content */}
            <main className="flex-1 min-h-screen w-full mx-auto relative z-10">
              <GlobalKeyHandler />
              {children}
            </main>

            <Footer />
            <GuestTurnstileProvider />
          </TransitionProvider>
        </LanguageProvider>
        <TelemetryWrapper />
      </body>
    </html>
  );
}
