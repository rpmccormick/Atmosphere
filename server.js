require('dotenv').config();
const express = require('express');
const cors = require('cors');
const rateLimit = require('express-rate-limit');
const path = require('path');

const app = express();
app.set('trust proxy', 1);
app.use(cors());
app.use(express.json());

const PORT = process.env.PORT || 3000;
const GEMINI_API_KEY = (process.env.GEMINI_API_KEY || process.env.ATMOSPHERE_GEMINI_KEY || '').trim();
const PEXELS_API_KEY = (process.env.PEXELS_API_KEY || '').trim();
const GEMINI_MODEL = (process.env.GEMINI_MODEL || 'gemini-2.5-flash').trim();

function getClientIp(req) {
    const xff = req.headers['x-forwarded-for'];
    if (xff && typeof xff === 'string') {
        return xff.split(',')[0].trim();
    }
    const realIp = req.headers['x-real-ip'];
    if (realIp && typeof realIp === 'string') {
        return realIp.trim();
    }
    return req.ip || (req.socket && req.socket.remoteAddress) || 'unknown';
}

const atmosphereLimiter = rateLimit({
    windowMs: 5 * 60 * 1000,
    max: 150,
    keyGenerator: (req) => getClientIp(req),
    validate: false,
    message: { error: 'Too many Atmosphere requests, please slow down.' }
});

// Zero-Downtime AI Spend Guard:
// Caps live Gemini AI calls per IP and globally while falling back to deterministic extraction
const atmosphereAiBudget = {
    perIp5Min: new Map(),
    perIpHour: new Map(),
    globalHour: { count: 0, resetAt: Date.now() + 3600000 }
};

function canUseAtmosphereAi(ip) {
    if (!GEMINI_API_KEY) return false;
    const now = Date.now();
    if (now > atmosphereAiBudget.globalHour.resetAt) {
        atmosphereAiBudget.globalHour = { count: 0, resetAt: now + 3600000 };
    }
    if (atmosphereAiBudget.globalHour.count >= 1200) return false;

    let ip5 = atmosphereAiBudget.perIp5Min.get(ip);
    if (!ip5 || now > ip5.resetAt) {
        ip5 = { count: 0, resetAt: now + 300000 };
        atmosphereAiBudget.perIp5Min.set(ip, ip5);
    }
    if (ip5.count >= 45) return false;

    let ipHr = atmosphereAiBudget.perIpHour.get(ip);
    if (!ipHr || now > ipHr.resetAt) {
        ipHr = { count: 0, resetAt: now + 3600000 };
        atmosphereAiBudget.perIpHour.set(ip, ipHr);
    }
    if (ipHr.count >= 240) return false;

    ip5.count++;
    ipHr.count++;
    atmosphereAiBudget.globalHour.count++;
    return true;
}

const ATMOSPHERE_STOP_WORDS = new Set([
    "about","above","actually","after","again","against","almost","along","already","also","although","always",
    "am","among","an","and","another","any","anybody","anyone","anything","anyway","anywhere","are","aren","around",
    "as","ask","asked","asking","at","away","back","bad","be","became","because","become","becomes","been","before",
    "began","behind","being","believe","below","beside","besides","best","better","between","beyond","big","bit",
    "both","bring","brought","but","by","call","called","calling","came","can","cannot","cant","care","cause",
    "certain","certainly","change","changed","clear","close","come","comes","coming","common","completely","Consider",
    "could","couldn","course","currently","day","days","decide","decided","definitely","did","didn","different",
    "do","does","doesn","doing","done","don","dont","down","during","each","early","easily","easy","either","else",
    "enough","especially","even","ever","every","everybody","everyone","everything","everywhere","exact","exactly",
    "example","except","extra","fact","fair","far","fast","feel","feeling","felt","few","figure","figured","final",
    "finally","find","fine","first","five","follow","following","for","forget","forgot","found","four","free",
    "friend","friends","from","full","further","gave","general","generally","get","gets","getting","give","given",
    "gives","giving","go","goes","going","gone","good","got","gotten","great","guess","guy","guys","had","hadn",
    "half","happen","happened","happening","happens","hard","hardly","has","hasn","have","haven","having","he",
    "hear","heard","hearing","hell","hello","help","hence","her","here","hers","herself","hey","hi","high","him",
    "himself","his","hit","hold","home","honestly","hope","hour","hours","house","how","however","huge","hundred",
    "huh","idea","if","ignore","ignoring","im","imagine","important","in","include","including","indeed","inside",
    "instead","into","is","isn","issue","it","its","itself","job","join","just","keep","keeps","kept","kind","kinda",
    "knew","know","known","knows","large","last","late","later","latest","least","leave","left","less","let","lets",
    "life","like","liked","likely","line","list","listen","listening","literally","little","live","lived","living",
    "long","longer","look","looked","looking","looks","lose","lost","lot","lots","love","loved","low","made","main",
    "mainly","major","make","makes","making","man","many","matter","may","maybe","me","mean","meaning","means",
    "meant","meet","men","might","mind","mine","minute","minutes","miss","missed","moment","money","month","months",
    "more","morning","most","mostly","move","moved","moving","much","must","my","myself","name","named","near",
    "nearly","necessarily","need","needed","needs","neither","never","new","next","nice","night","nine","no",
    "nobody","none","nope","nor","normal","normally","not","note","nothing","notice","noticed","now","nowhere",
    "number","obviously","of","off","often","oh","ok","okay","old","on","once","one","ones","only","onto","open",
    "opened","or","order","other","others","otherwise","ought","our","ours","ourselves","out","outside","over",
    "own","part","particular","particularly","past","pay","people","per","perhaps","person","pick","picked","picture",
    "pictures","place","placed","places","plan","play","played","playing","please","plus","point","possible",
    "possibly","pretty","probably","problem","problems","put","putting","question","quickly","quite","rather",
    "reach","read","reading","ready","real","realize","really","reason","receive","recently","record","remember",
    "rest","result","return","right","room","round","run","running","said","same","saw","say","saying","says",
    "second","see","seeing","seem","seemed","seems","seen","self","send","sense","sent","serious","seriously",
    "set","seven","several","shall","she","short","should","shouldn","show","showed","showing","shown","shows",
    "side","simple","simply","since","single","sit","sitting","situation","six","slightly","small","so","some",
    "somebody","someone","something","sometimes","somewhat","somewhere","soon","sorry","sort","sound","sounds",
    "speak","speaking","special","specific","specifically","spend","spent","spoke","stand","start","started",
    "starting","starts","state","stay","stayed","still","stop","stopped","story","stuff","such","sudden","suddenly",
    "suppose","supposed","sure","system","take","taken","takes","taking","talk","talked","talking","talks","tell",
    "telling","tells","ten","tend","than","thank","thanks","that","thats","the","their","theirs","them","themselves",
    "then","there","therefore","these","they","theyre","thing","things","think","thinking","thinks","third","thirty",
    "this","those","though","thought","thousand","three","through","throughout","thus","time","times","to","today",
    "together","told","tomorrow","tonight","too","took","top","total","totally","touch","toward","towards","tried",
    "true","truly","try","trying","turn","turned","turning","turns","twenty","twice","two","type","under",
    "understand","unless","until","up","upon","us","use","used","using","usually","various","very","view","visit",
    "wait","waiting","walk","walked","walking","want","wanted","wants","was","wasn","watch","watched","watching",
    "way","ways","we","week","weeks","weird","welcome","well","went","were","weren","what","whatever","whats",
    "when","whenever","where","whether","which","while","who","whole","whom","whose","why","wide","will","willing",
    "win","wish","with","within","without","won","wonder","wondering","wont","word","words","work","worked",
    "working","works","world","worry","worse","worst","worth","would","wouldn","wrong","yeah","year","years","yep",
    "yes","yesterday","yet","you","young","your","youre","yours","yourself","yourselves","zero","screen","display",
    "photo","photos","image","images","background","app","website","button","click","clicking","microphone","mic"
]);

const HARD_BANNED_KEYWORDS = new Set([
    "pause","paused","pausing","test","testing","tuned","tuning","screen","display","website","button",
    "legs","hands","head","face","feet","eyes","butt","chest","arms","back","body","pill","pills","medicine",
    "medication","capsules","tablets","hospital","surgery","disease","symptom","symptoms","nothing","anything",
    "something","everything","someone","everyone"
]);

async function callGeminiJson(systemPrompt, userMessage) {
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(GEMINI_MODEL)}:generateContent?key=${encodeURIComponent(GEMINI_API_KEY)}`;
    const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
            systemInstruction: { parts: [{ text: systemPrompt }] },
            contents: [{ role: 'user', parts: [{ text: userMessage }] }],
            generationConfig: {
                temperature: 0.25,
                responseMimeType: 'application/json'
            }
        })
    });
    if (!res.ok) {
        throw new Error(`Gemini HTTP ${res.status}`);
    }
    const data = await res.json();
    const text = data?.candidates?.[0]?.content?.parts?.[0]?.text || '{}';
    return JSON.parse(text);
}

async function fetchPexelsImages(query) {
    if (!PEXELS_API_KEY) return [];
    const pexelsUrl = `https://api.pexels.com/v1/search?query=${encodeURIComponent(query)}&per_page=8&orientation=landscape`;
    const pexelsRes = await fetch(pexelsUrl, {
        headers: {
            'Authorization': PEXELS_API_KEY,
            'User-Agent': 'AtmosphereOSS/1.0'
        }
    });
    if (!pexelsRes.ok) return [];
    const pexelsData = await pexelsRes.json();
    return (pexelsData.photos || [])
        .map(p => p.src?.large2x || p.src?.landscape || p.src?.large)
        .filter(Boolean)
        .slice(0, 5);
}

async function fetchWikipediaImages(wikiQuery, fallbackKeyword = '') {
    try {
        const searchUrl = `https://en.wikipedia.org/w/api.php?action=query&list=search&srsearch=${encodeURIComponent(wikiQuery)}&utf8=&format=json&srlimit=3`;
        const searchRes = await fetch(searchUrl, { headers: { 'User-Agent': 'AtmosphereOSS/1.0 (https://svsrva.com)' } });
        if (!searchRes.ok) return [];
        const searchData = await searchRes.json();
        const hits = searchData?.query?.search || [];
        if (hits.length === 0) return [];

        const results = [];
        for (const hit of hits.slice(0, 2)) {
            const summaryUrl = `https://en.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(hit.title)}`;
            const sumRes = await fetch(summaryUrl, { headers: { 'User-Agent': 'AtmosphereOSS/1.0 (https://svsrva.com)' } });
            if (!sumRes.ok) continue;
            const sumData = await sumRes.json();
            const img = sumData?.originalimage?.source || sumData?.thumbnail?.source;
            if (img && /\.(jpg|jpeg|png|webp)$/i.test(img)) {
                results.push(img);
            }
        }
        return results;
    } catch {
        return [];
    }
}

// POST /api/atmosphere/curate - Intelligent Conversation-to-Photo & Smart Q&A Curation
app.post('/api/atmosphere/curate', atmosphereLimiter, async (req, res) => {
    const reqStart = Date.now();
    const clientIp = getClientIp(req);

    try {
        const {
            text = '',
            context = '',
            recent_keywords = [],
            sensitivity = 'normal',
            direct_query = null
        } = req.body || {};

        const recentSet = new Set(
            (Array.isArray(recent_keywords) ? recent_keywords : [])
                .map(k => String(k).toLowerCase().trim())
                .filter(Boolean)
        );

        if (direct_query && typeof direct_query === 'string' && direct_query.trim().length > 0) {
            const q = direct_query.trim();
            let images = await fetchPexelsImages(q);
            if (images.length === 0) {
                images = await fetchWikipediaImages(q);
            }
            return res.json({
                success: true,
                matched: images.length > 0,
                query: q,
                score: 10,
                count: images.length,
                images,
                queued_keywords: [],
                quieter_candidates: []
            });
        }

        const cleanText = String(text || '').trim();
        const cleanContext = String(context || '').trim();
        if (cleanText.length < 3) {
            return res.json({ success: true, matched: false, quieter_candidates: [] });
        }

        let candidates = [];
        let usedFallback = false;
        const recentListStr = Array.from(recentSet).slice(-20).join(', ');

        if (!canUseAtmosphereAi(clientIp)) {
            usedFallback = true;
        } else {
            try {
                const sysPrompt = `You are the intelligent visual engine for "Atmosphere", a live conversation-to-photo display with Smart Question & Debate Utility.

${recentListStr ? `ALREADY DISPLAYED TOPICS IN THIS SESSION (DO NOT repeat these subjects — always pick a NEW object, creature, or question from the latest spoken transcript!): [${recentListStr}]` : ''}

You operate in TWO prioritized modes:

MODE 1 (HIGHEST PRIORITY) — SMART QUESTION, DEBATE & WONDERING RESOLVER:
Look at the full sentence context and latest spoken words. ONLY trigger Mode 1 if the speakers ask a COMPLETE, SPECIFIC question or debate a specific fact where the subject is clear:
- Complete questions/debates ("Does poison ivy have 3 leaves or 5?", "Who painted the Sistine Chapel?", "What's that striped animal related to a giraffe?", "What did a 1969 Dodge Charger look like?")
Then FIGURE OUT THE ACTUAL ANSWER — even if they NEVER said the answer word out loud!
Return a candidate with:
- "is_answer": true
- "answer_label": A short, clear answer caption (e.g., "Answer: Okapi (Forest Giraffe)", "Poison Ivy: 3 Leaflets", "1969 Dodge Charger R/T")
- "wiki_query": The exact Wikipedia article or entity name whose photo visually answers or explains the question
- "keyword": A 2-4 word visual search query for the answer
- "fallback": A simple 2-word visual backup query
- "topic_root": 1-word core subject noun
- "score": 10

MODE 2 (NORMAL CONVERSATION) — EXTRACT ALL CONCRETE VISUAL NOUNS, PHRASES & BRANDS:
Extract EVERY concrete visual noun, object, animal/pet, place, brand, band, or vivid phrase (up to 3 candidates, ordered best-first) that was ACTUALLY SPOKEN in the latest transcript.
Leave "wiki_query": null for normal everyday things so we use high-res Pexels photography; ONLY set "wiki_query" for specific proper nouns or Mode 1 answers.

Output ONLY valid JSON:
{"candidates": [{"keyword": "visual search phrase", "fallback": "simple 2-word backup", "topic_root": "ring", "wiki_query": null, "is_answer": false, "answer_label": null, "score": 9}]}`;

                const userMessage = cleanContext && cleanContext !== cleanText
                    ? `Rolling 25s conversation context: "${cleanContext}"\nLatest spoken transcript (extract NEW visual items from this latest line first): "${cleanText}"`
                    : `Latest spoken transcript: "${cleanText}"`;

                const aiResult = await callGeminiJson(sysPrompt, userMessage);
                if (aiResult && Array.isArray(aiResult.candidates)) {
                    candidates = aiResult.candidates
                        .filter(c => c && typeof c.keyword === 'string' && c.keyword.trim().length >= 2)
                        .map(c => ({
                            keyword: c.keyword.trim().toLowerCase(),
                            fallback: (c.fallback && typeof c.fallback === 'string') ? c.fallback.trim().toLowerCase() : null,
                            topic_root: (c.topic_root && typeof c.topic_root === 'string') ? c.topic_root.trim().toLowerCase() : null,
                            wiki_query: (c.wiki_query && typeof c.wiki_query === 'string') ? c.wiki_query.trim() : null,
                            is_answer: Boolean(c.is_answer),
                            answer_label: (c.answer_label && typeof c.answer_label === 'string') ? c.answer_label.trim() : null,
                            score: Number(c.score) || 5
                        }))
                        .filter(c => !HARD_BANNED_KEYWORDS.has(c.keyword));
                }
            } catch {
                usedFallback = true;
            }
        }

        if (candidates.length === 0 && usedFallback) {
            const rawWords = cleanText
                .toLowerCase()
                .replace(/[^a-z0-9 ]/g, ' ')
                .split(/\s+/)
                .filter(w => w.length >= 4 && !ATMOSPHERE_STOP_WORDS.has(w) && !HARD_BANNED_KEYWORDS.has(w) && !/^\d+$/.test(w));

            const seen = new Set();
            for (const w of rawWords) {
                if (!seen.has(w)) {
                    seen.add(w);
                    candidates.push({
                        keyword: w,
                        fallback: null,
                        topic_root: w,
                        wiki_query: null,
                        is_answer: false,
                        answer_label: null,
                        score: w.length >= 6 ? 7 : 5
                    });
                }
            }
        }

        const freshCandidates = candidates.filter(c => {
            const k = c.keyword.toLowerCase().trim();
            if (HARD_BANNED_KEYWORDS.has(k)) return false;
            const singular = k.endsWith('s') ? k.slice(0, -1) : k;
            const plural = k + 's';
            return !recentSet.has(k) && !recentSet.has(singular) && !recentSet.has(plural);
        });

        const minScore = sensitivity === 'eager' ? 6 : 7;
        const qualifying = freshCandidates.filter(c => c.score >= minScore);
        if (qualifying.length === 0) {
            return res.json({ success: true, matched: false, sensitivity, minScore, quieter_candidates: [] });
        }

        qualifying.sort((a, b) => (a.is_answer !== b.is_answer ? (a.is_answer ? -1 : 1) : b.score - a.score));

        let chosen = null;
        let images = [];
        let remainingQueue = [];

        for (let i = 0; i < qualifying.length; i++) {
            const cand = qualifying[i];
            let found = [];
            if (cand.is_answer || cand.wiki_query) {
                found = await fetchWikipediaImages(cand.wiki_query || cand.keyword, cand.keyword);
            }
            if (found.length < 5) {
                let pexelsImgs = await fetchPexelsImages(cand.keyword);
                if (pexelsImgs.length === 0 && cand.fallback) {
                    pexelsImgs = await fetchPexelsImages(cand.fallback);
                }
                for (const pi of pexelsImgs) {
                    if (found.length < 5) found.push(pi);
                }
            }
            if (found.length === 0 && !cand.is_answer && !cand.wiki_query) {
                found = await fetchWikipediaImages(cand.keyword);
            }
            if (found.length > 0) {
                chosen = cand;
                images = found.slice(0, 5);
                remainingQueue = qualifying.slice(i + 1);
                break;
            }
        }

        if (!chosen || images.length === 0) {
            return res.json({ success: true, matched: false, quieter_candidates: [] });
        }

        return res.json({
            success: true,
            matched: true,
            query: chosen.keyword,
            topic_root: chosen.topic_root || null,
            is_answer: Boolean(chosen.is_answer),
            answer_label: chosen.answer_label || null,
            wiki_query: chosen.wiki_query || null,
            score: chosen.score,
            count: images.length,
            images,
            queued_keywords: remainingQueue,
            quieter_candidates: [],
            latency_ms: Date.now() - reqStart
        });
    } catch (err) {
        return res.status(500).json({ success: false, error: err.message });
    }
});

app.get('/api/atmosphere/search', async (req, res) => {
    try {
        const query = req.query.query || req.query.keyword || 'dinner party ambient';
        const images = await fetchPexelsImages(query);
        res.json(images);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

app.post('/api/atmosphere/visit', (req, res) => {
    res.json({ success: true });
});

app.get('/api/atmosphere/status', (req, res) => {
    res.json({
        ok: true,
        service: 'Atmosphere Ambient Visual Curator',
        gemini_configured: Boolean(GEMINI_API_KEY),
        pexels_configured: Boolean(PEXELS_API_KEY),
        uptime_seconds: Math.round(process.uptime())
    });
});

app.get('/', (req, res) => {
    res.sendFile(path.join(__dirname, 'public', 'atmosphere', 'index.html'));
});

app.use(express.static(path.join(__dirname, 'public')));

app.listen(PORT, () => {
    console.log(`Atmosphere server listening on http://localhost:${PORT}`);
});
