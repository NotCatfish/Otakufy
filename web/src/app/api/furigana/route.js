import { NextResponse, after } from 'next/server';
import Kuroshiro from 'kuroshiro';
import KuromojiAnalyzer from 'kuroshiro-analyzer-kuromoji';
import path from 'path';
import { BaseApiRoute } from '@/lib/BaseApiRoute';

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
            const dictPath = path.join(process.cwd(), 'public', 'dict');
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

    async execute(req, ctx) {
        const { anonClient: supabase } = ctx;
        const { text, texts } = await req.json();

        let isAuthenticated = false;
        const authHeader = req.headers.get('authorization');
        if (authHeader && authHeader.startsWith('Bearer ')) {
            const token = authHeader.slice(7).trim();
            if (token) {
                try {
                    const { data: authData } = await supabase.auth.getUser(token);
                    isAuthenticated = Boolean(authData?.user);
                } catch {
                    isAuthenticated = false;
                }
            }
        }
        
        if (!text && (!texts || !Array.isArray(texts))) {
            return NextResponse.json({ result: '' });
        }
        
        if (texts) {
            // Batch processing
            if (texts.length > 100) {
                return NextResponse.json({ error: 'Too many batch items (max 100).' }, { status: 400 });
            }
            const totalLength = texts.reduce((acc, val) => acc + (val ? val.length : 0), 0);
            if (totalLength > 10000) {
                return NextResponse.json({ error: 'Batch text too long (max 10000 characters).' }, { status: 400 });
            }
            
            const cleanTexts = texts.map(t => (typeof t === 'string' ? stripUnsafeMarkup(t) : ''));
            const validTexts = cleanTexts.filter(t => t && KANJI_REGEX.test(t));
            let cachedMap = {};
            
            if (validTexts.length === 0) {
                return NextResponse.json({ results: cleanTexts });
            }

            try {
                const { data, error } = await supabase
                    .from('furigana_cache')
                    .select('text, html')
                    .in('text', validTexts);
                    
                if (!error && data) {
                    data.forEach(row => {
                        cachedMap[row.text] = row.html;
                    });
                }
            } catch (dbErr) {
                console.error("DB Cache fetch error:", dbErr);
            }
            
            const k = await initKuroshiro();
            const newEntries = [];
            
            const results = await Promise.all(cleanTexts.map(async (t) => {
                if (!t) return '';
                if (!KANJI_REGEX.test(t)) return t;
                if (cachedMap[t]) return sanitizeFuriganaHtml(cachedMap[t]);
                
                try {
                    const rawResult = await k.convert(t, { mode: 'furigana', to: 'hiragana' });
                    const result = sanitizeFuriganaHtml(rawResult);
                    if (t.length <= 300 && newEntries.length < 50) {
                        newEntries.push({ text: t, html: result });
                    }
                    return result;
                } catch (e) {
                    console.error('Kuroshiro convert error on batch item:', e);
                    return t;
                }
            }));
            
            if (isAuthenticated && newEntries.length > 0 && process.env.SUPABASE_SERVICE_ROLE_KEY) {
                const adminClient = this.getSupabaseAdmin();
                after(async () => {
                    const { error } = await adminClient.from('furigana_cache').upsert(newEntries, { onConflict: 'text' });
                    if (error) console.error("DB Cache save error:", error);
                });
            }
            
            return NextResponse.json({ results });
        } else {
            // Single processing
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
                console.error("DB Cache fetch error:", dbErr);
            }
            
            const k = await initKuroshiro();
            const result = sanitizeFuriganaHtml(await k.convert(cleanText, { mode: 'furigana', to: 'hiragana' }));
            
            if (isAuthenticated && cleanText.length <= 300 && process.env.SUPABASE_SERVICE_ROLE_KEY) {
                const adminClient = this.getSupabaseAdmin();
                after(async () => {
                    const { error } = await adminClient.from('furigana_cache').upsert([{ text: cleanText, html: result }], { onConflict: 'text' });
                    if (error) console.error("DB Cache save error:", error);
                });
            }
                
            return NextResponse.json({ result });
        }
    }
}

const route = new FuriganaRoute();
export const POST = (req) => route.handle(req);
