import Link from 'next/link';
import { notFound } from 'next/navigation';
import PageContainer from '@/components/PageContainer';
import { getDictionaryEntryById } from '@/lib/dictionaryServer';
import { serializeJsonLd } from '@/lib/sanitize';

export const revalidate = 2592000; // 30 days Edge cache (free-tier safe)
export const dynamicParams = true;

export async function generateMetadata({ params }) {
  const { id } = await params;
  const entry = await getDictionaryEntryById(id);
  if (!entry) return {};

  const primaryGloss = Array.isArray(entry.senses?.[0]?.glosses)
    ? entry.senses[0].glosses.slice(0, 3).join('; ')
    : 'Japanese dictionary entry';
  const jlptTag = entry.jlpt_level ? ` (${entry.jlpt_level})` : '';
  const readingText = entry.reading ? ` (${entry.reading})` : '';

  return {
    title: `${entry.headword}${readingText} — Meaning${jlptTag} & Examples`,
    description: `${entry.headword}${readingText}${jlptTag}: ${primaryGloss}. View readings, kanji breakdown, and Japanese example sentences on Otakufy.`,
    alternates: {
      canonical: `/dictionary/${entry.id}`,
    },
    openGraph: {
      title: `${entry.headword}${readingText} — Japanese Dictionary | Otakufy`,
      description: `${primaryGloss}${jlptTag}`,
      url: `/dictionary/${entry.id}`,
      type: 'article',
    },
  };
}

export default async function DictionaryEntryPage({ params }) {
  const { id } = await params;
  const entry = await getDictionaryEntryById(id);
  if (!entry) notFound();

  const siteUrl = process.env.NEXT_PUBLIC_SITE_URL || 'https://otakufy.vercel.app';
  const primaryGloss = Array.isArray(entry.senses?.[0]?.glosses)
    ? entry.senses[0].glosses.join('; ')
    : '';

  const definedTermJsonLd = {
    '@context': 'https://schema.org',
    '@type': 'DefinedTerm',
    name: entry.headword,
    description: primaryGloss || `${entry.headword} (${entry.reading})`,
    inDefinedTermSet: `${siteUrl}/dictionary`,
    url: `${siteUrl}/dictionary/${entry.id}`,
  };

  const breadcrumbJsonLd = {
    '@context': 'https://schema.org',
    '@type': 'BreadcrumbList',
    itemListElement: [
      { '@type': 'ListItem', position: 1, name: 'Otakufy', item: siteUrl },
      { '@type': 'ListItem', position: 2, name: 'Dictionary', item: `${siteUrl}/dictionary` },
      { '@type': 'ListItem', position: 3, name: entry.headword, item: `${siteUrl}/dictionary/${entry.id}` },
    ],
  };

  return (
    <PageContainer className="py-6 sm:py-10 md:py-16 max-w-4xl">
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: serializeJsonLd(definedTermJsonLd) }}
      />
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: serializeJsonLd(breadcrumbJsonLd) }}
      />

      <div className="mb-6">
        <Link href="/dictionary" className="text-sm font-semibold text-[var(--heading-color)] hover:underline">
          ← Back to Otakufy Dictionary
        </Link>
      </div>

      <article className="mb-card rounded-2xl p-4 sm:p-6 md:p-10 space-y-6 sm:space-y-8">
        <header className="space-y-2 border-b border-[var(--card-border)] pb-6">
          <div className="flex flex-wrap items-center gap-2 mb-3">
            {entry.jlpt_level ? (
              <Link
                href={`/jlpt/${entry.jlpt_level.toLowerCase()}`}
                className="px-3 py-1 rounded-md text-xs font-bold uppercase tracking-wider bg-[var(--surface)] border border-[var(--strong-border)] text-[var(--heading-color)] hover:opacity-80"
              >
                JLPT {entry.jlpt_level}
              </Link>
            ) : (
              <span className="px-3 py-1 rounded-md text-xs font-bold uppercase tracking-wider bg-[var(--surface)] border border-[var(--card-border)] text-[var(--muted-text)]">
                Unrated
              </span>
            )}
            {entry.is_common && (
              <span className="px-3 py-1 rounded-md text-xs font-bold uppercase tracking-wider bg-[var(--surface)] border border-[var(--card-border)] text-[var(--muted-text)]">
                Common Word
              </span>
            )}
          </div>

          <h1 className="text-3xl sm:text-4xl md:text-5xl font-bold text-[var(--heading-color)] leading-tight break-words">
            {entry.headword}
          </h1>
          <p className="text-xl text-[var(--foreground)]/85 font-medium">
            {entry.reading}
            {entry.alt_readings?.length > 0 ? ` (${entry.alt_readings.join(', ')})` : ''}
          </p>
          {entry.alt_forms?.length > 0 && (
            <p className="text-sm text-[var(--muted-text)]">
              Other forms: {entry.alt_forms.join(', ')}
            </p>
          )}
        </header>

        {entry.senses.length > 0 && (
          <section>
            <h2 className="mb-label text-sm mb-3">Meanings</h2>
            <ol className="space-y-3 text-[15.5px] text-[var(--foreground)]">
              {entry.senses.map((s) => (
                <li key={s.sense_order} className="leading-relaxed">
                  <span className="font-mono text-xs text-[var(--muted-text)] mr-2.5">
                    {s.sense_order}.
                  </span>
                  <span>{Array.isArray(s.glosses) ? s.glosses.join('; ') : ''}</span>
                  {Array.isArray(s.pos) && s.pos.length > 0 && (
                    <span className="ml-2 text-xs italic text-[var(--muted-text)]">
                      [{s.pos.join(', ')}]
                    </span>
                  )}
                </li>
              ))}
            </ol>
          </section>
        )}

        {entry.examples.length > 0 && (
          <section className="bg-[var(--surface)] rounded-xl p-6 border border-[var(--strong-border)] space-y-4">
            <h2 className="mb-label text-sm">Example Sentences</h2>
            {entry.examples.map((ex, idx) => (
              <div key={ex.id || idx} className="space-y-1">
                <p className="text-[15.5px] font-medium text-[var(--foreground)]">
                  {(ex.jp_text || '').replace(/[{}]/g, '')}
                </p>
                <p className="text-sm text-[var(--muted-text)]">
                  {(ex.en_text || '').replace(/[{}]/g, '')}
                </p>
              </div>
            ))}
          </section>
        )}

        {entry.kanji_breakdown.length > 0 && (
          <section>
            <h2 className="mb-label text-sm mb-3">Kanji Breakdown</h2>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {entry.kanji_breakdown.map((kb) => (
                <div
                  key={kb.kanji}
                  className="p-4 rounded-xl bg-[var(--surface)] border border-[var(--strong-border)] flex items-start gap-3"
                >
                  <span className="text-3xl font-bold text-[var(--heading-color)] leading-none">
                    {kb.kanji}
                  </span>
                  <div className="text-sm leading-snug">
                    <div className="text-[var(--foreground)] font-medium">
                      {Array.isArray(kb.meanings) ? kb.meanings.slice(0, 4).join(', ') : ''}
                    </div>
                    <div className="text-[var(--muted-text)] text-xs mt-1">
                      {[...(kb.on_readings || []), ...(kb.kun_readings || [])].slice(0, 4).join(' / ')}
                      {kb.strokes ? ` · ${kb.strokes} strokes` : ''}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </section>
        )}

        <footer className="pt-4 border-t border-[var(--card-border)] flex flex-wrap gap-3">
          <Link
            href="/practice/vocabulary"
            className="px-4 py-2 rounded-lg border border-[var(--strong-border)] dark:border-white/25 bg-[var(--card-bg)] dark:bg-[#262626] text-[var(--foreground)] dark:text-white hover:bg-[var(--foreground)] hover:text-[var(--background)] hover:border-[var(--foreground)] dark:hover:bg-[color-mix(in_srgb,var(--heading-color)_65%,#0b1220)] dark:hover:text-white dark:hover:border-[var(--heading-color)] text-sm font-semibold transition-all"
          >
            Practice JLPT Vocabulary →
          </Link>
          <Link
            href="/mock-exam"
            className="px-4 py-2 rounded-lg border border-[var(--strong-border)] bg-[var(--surface)] text-[var(--foreground)] text-sm font-semibold hover:border-[var(--heading-color)]"
          >
            Try 10,000+ Dynamic Mock Exams
          </Link>
        </footer>
      </article>
    </PageContainer>
  );
}
