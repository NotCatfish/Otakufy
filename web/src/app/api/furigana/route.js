import { NextResponse, after } from 'next/server';
import Kuroshiro from 'kuroshiro';
import KuromojiAnalyzer from 'kuroshiro-analyzer-kuromoji';
import path from 'path';
import { BaseApiRoute } from '@/lib/BaseApiRoute';
import { consumeUpstashDailyQuota, getClientIp, rateLimitDistributed } from '@/lib/rateLimit';

const ANON_FURIGANA_RATE_LIMIT = 30;
const ANON_BATCH_MAX_ITEMS = 100;
const ANON_BATCH_MAX_CHARS = 10000;
const AUTH_BATCH_MAX_ITEMS = 100;
const AUTH_BATCH_MAX_CHARS = 10000;
const AUTH_DAILY_CACHE_ROW_LIMIT = 200;

let kuroshiro = null;
let initPromise = null;
const KANJI_REGEX = /[\u4e00-\u9faf\u3005\u3400-\u4dbf]/;
const ALLOWED_RUBY_TAG_RE = /<\/?(?:ruby|rt|rp)>/gi;

export function stripUnsafeMarkup(value) {
    if (typeof value !== 'string') return '';
    return value.replace(/[<>]/g, '');
}

export function sanitizeFuriganaHtml(html) {
    if (typeof html !== 'string') return '';
    const tokens = [];
    const withPlaceholders = html.replace(ALLOWED_RUBY_TAG_RE, (tag) => {
        const idx = tokens.push(tag.toLowerCase()) - 1;
        return `\u0000RUBY_${idx}\u0000`;
    });
    const stripped = withPlaceholders.replace(/[<>]/g, '');
    return stripped.replace(/\u0000RUBY_(\d+)\u0000/g, (_, idx) => tokens[Number(idx)] || '');
}

const initKuroshiro = async () => {
    if (kuroshiro) return kuroshiro;
    if (initPromise) return initPromise;
    
    initPromise = (async () => {
        try {
            const KuroshiroClass = Kuroshiro.default || Kuroshiro;
            const k = new KuroshiroClass();
            const dictPath = path.join(process.cwd(), 'server-data', 'dict');
            const AnalyzerClass = KuromojiAnalyzer.default || KuromojiAnalyzer;
            await k.init(new AnalyzerClass({ dictPath }));
            kuroshiro = k;
            return k;
        } catch (error) {
            initPromise = null;
            throw error;
        }
    })();
    
    return initPromise;
};

class FuriganaRoute extends BaseApiRoute {
    constructor() {
        super({
            actionName: 'furigana',
            rateLimitMax: 30,
            requireAuth: false,
            requireAdmin: false,
            verifyCsrf: true
        });
    }

    scheduleCacheUpsert(userId, entries) {
        if (!userId || !entries.length || !process.env.SUPABASE_SERVICE_ROLE_KEY) return;
        const adminClient = this.getSupabaseAdmin();
        after(async () => {
            const withinQuota = await consumeUpstashDailyQuota(
                'furigana_write',
                userId,
                entries.length,
                AUTH_DAILY_CACHE_ROW_LIMIT
            );
            if (!withinQuota) return;
            const { error } = await adminClient.from('furigana_cache').upsert(entries, { onConflict: 'text' });
            if (error) console.error('DB Cache save error:', error);
        });
    }

    async parseJsonBody(req) {
        const rawBody = await req.text();
        if (Buffer.byteLength(rawBody, 'utf8') > 64 * 1024) {
            return { errorResponse: NextResponse.json({ error: 'Request payload too large.' }, { status: 413 }) };
        }
        try {
            const body = rawBody ? JSON.parse(rawBody) : {};
            if (!body || typeof body !== 'object' || Array.isArray(body)) {
                return { errorResponse: NextResponse.json({ error: 'Invalid JSON body.' }, { status: 400 }) };
            }
            return { body };
        } catch {
            return { errorResponse: NextResponse.json({ error: 'Invalid JSON payload.' }, { status: 400 }) };
        }
    }

    async resolveOptionalUserId(req, supabase) {
        const authHeader = req.headers.get('authorization');
        if (!authHeader || !authHeader.startsWith('Bearer ')) return null;
        const token = authHeader.slice(7).trim();
        if (!token) return null;
        try {
            const { data: authData } = await supabase.auth.getUser(token);
            return authData?.user?.id || null;
        } catch {
            return null;
        }
    }

    async processBatch(texts, isAuthenticated, userId, supabase) {
        const maxItems = isAuthenticated ? AUTH_BATCH_MAX_ITEMS : ANON_BATCH_MAX_ITEMS;
        const maxChars = isAuthenticated ? AUTH_BATCH_MAX_CHARS : ANON_BATCH_MAX_CHARS;
        if (texts.length > maxItems) {
            return NextResponse.json({ error: `Too many batch items (max ${maxItems}).` }, { status: 400 });
        }
        if (texts.some((val) => typeof val !== 'string')) {
            return NextResponse.json({ error: 'All batch items must be strings.' }, { status: 400 });
        }
        const totalLength = texts.reduce((acc, val) => acc + val.length, 0);
        if (!Number.isFinite(totalLength) || totalLength > maxChars) {
            return NextResponse.json({ error: `Batch text too long (max ${maxChars} characters).` }, { status: 400 });
        }

        const cleanTexts = texts.map((t) => stripUnsafeMarkup(t));
        const validTexts = cleanTexts.filter((t) => t && KANJI_REGEX.test(t));
        if (validTexts.length === 0) {
            return NextResponse.json({ results: cleanTexts });
        }

        const cachedMap = {};
        try {
            const { data, error } = await supabase
                .from('furigana_cache')
                .select('text, html')
                .in('text', validTexts);
            if (!error && data) {
                data.forEach((row) => { cachedMap[row.text] = row.html; });
            }
        } catch (dbErr) {
            console.error('DB Cache fetch error:', dbErr);
        }

        const k = await initKuroshiro();
        const newEntries = [];
        const results = await Promise.all(cleanTexts.map(async (t) => {
            if (!t) return '';
            if (!KANJI_REGEX.test(t)) return t;
            if (cachedMap[t]) return sanitizeFuriganaHtml(cachedMap[t]);
            try {
                const result = sanitizeFuriganaHtml(await k.convert(t, { mode: 'furigana', to: 'hiragana' }));
                if (t.length <= 300 && newEntries.length < 50) {
                    newEntries.push({ text: t, html: result });
                }
                return result;
            } catch (e) {
                console.error('Kuroshiro convert error on batch item:', e);
                return t;
            }
        }));

        this.scheduleCacheUpsert(userId, newEntries);
        return NextResponse.json({ results });
    }

    async processSingle(text, userId, supabase) {
        const cleanText = stripUnsafeMarkup(text);
        if (cleanText.length > 2000) {
            return NextResponse.json({ error: 'Text too long (max 2000 characters).' }, { status: 400 });
        }
        if (!KANJI_REGEX.test(cleanText)) {
            return NextResponse.json({ result: cleanText });
        }

        try {
            const { data, error } = await supabase
                .from('furigana_cache')
                .select('html')
                .eq('text', cleanText)
                .single();
            if (!error && data && data.html) {
                return NextResponse.json({ result: sanitizeFuriganaHtml(data.html) });
            }
        } catch (dbErr) {
            console.error('DB Cache fetch error:', dbErr);
        }

        const k = await initKuroshiro();
        const result = sanitizeFuriganaHtml(await k.convert(cleanText, { mode: 'furigana', to: 'hiragana' }));
        if (cleanText.length <= 300) {
            this.scheduleCacheUpsert(userId, [{ text: cleanText, html: result }]);
        }
        return NextResponse.json({ result });
    }

    async execute(req, ctx) {
        const { anonClient: supabase } = ctx;
        const parsed = await this.parseJsonBody(req);
        if (parsed.errorResponse) return parsed.errorResponse;
        const { text, texts } = parsed.body;

        const userId = await this.resolveOptionalUserId(req, supabase);
        const isAuthenticated = Boolean(userId);
        if (!isAuthenticated) {
            const anonRl = await rateLimitDistributed(`furigana:anon:${getClientIp(req)}`, ANON_FURIGANA_RATE_LIMIT, 60_000);
            if (!anonRl.allowed) {
                return NextResponse.json(
                    { error: 'Rate limit exceeded. Sign in for higher furigana limits.' },
                    { status: 429 }
                );
            }
        }

        if (text === undefined && texts === undefined) return NextResponse.json({ result: '' });
        if (texts !== undefined && !Array.isArray(texts)) {
            return NextResponse.json({ error: 'Batch texts must be an array of strings.' }, { status: 400 });
        }
        if (text !== undefined && typeof text !== 'string') {
            return NextResponse.json({ error: 'Text must be a string.' }, { status: 400 });
        }
        if (!text && !texts) return NextResponse.json({ result: '' });

        return texts
            ? this.processBatch(texts, isAuthenticated, userId, supabase)
            : this.processSingle(text, userId, supabase);
    }
}

const route = new FuriganaRoute();
export const POST = (req) => route.handle(req);
