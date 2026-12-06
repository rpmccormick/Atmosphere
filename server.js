require('dotenv').config();
const crypto = require('crypto');
const fs = require('fs');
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
const ALBUM_CACHE_FILE = path.join(__dirname, '.atmosphere-album-tags.json');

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
    if (atmosphereAiBudget.globalHour.count >= 1600) return false;

    let ip5 = atmosphereAiBudget.perIp5Min.get(ip);
    if (!ip5 || now > ip5.resetAt) {
        ip5 = { count: 0, resetAt: now + 300000 };
        atmosphereAiBudget.perIp5Min.set(ip, ip5);
    }
    if (ip5.count >= 90) return false;

    let ipHr = atmosphereAiBudget.perIpHour.get(ip);
    if (!ipHr || now > ipHr.resetAt) {
        ipHr = { count: 0, resetAt: now + 3600000 };
        atmosphereAiBudget.perIpHour.set(ip, ipHr);
    }
    if (ipHr.count >= 360) return false;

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
    "certain","certainly","change","changed","clear","close","come","comes","coming","common","completely","consider",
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
    "something","everything","someone","everyone","bathroom","restroom","toilet","urinal","pee","peeing",
    "poop","feces","diaper","dirty","filthy","therapy","therapist","depression","medicine bottle",
    "youtube video logo","atlas view map","computer screen","television screen","blank screen","error message",
    "question mark","crowded","correct","incorrect","phrase","phrases","sentence","word","words","catching",
    "blowing","working","talking","looking","saying","going","making","taking","getting","having","thinking",
    "trying","waiting","morning","afternoon","evening","tonight","today","yesterday","tomorrow","monday",
    "tuesday","wednesday","thursday","friday","saturday","sunday","camera","cameras","photo","photos",
    "picture","pictures","image","images","tanning bed","tanning salon","tanning bed salon","spray tan",
    "sunbed","asphalt roof shingles","roof shingles","modern room light","modern room light switch",
    "bright room light","light switch","wall switch","thermostat","septic tank","plumbing pipe",
    "lingerie","underwear","skin rash","medical exam"
]);
const ATMOSPHERE_BANNED_SUBSTRINGS = [
    "tanning bed","tanning salon","spray tan","roof shingle","asphalt shingle",
    "light switch","room light","toilet","urinal","septic","lingerie","underwear"
];

const ATMOSPHERE_AMBIGUOUS_SINGLE = new Set([
    "launch","camera","cameras","photo","photos","picture","pictures","image","images","video","videos",
    "screen","television","light","lights","sound","voice","music","house","living","phrase","phrases",
    "bathroom","toilet","restroom","microphone","dirty","therapy","blowing","catching","crowded"
]);
const ATMOSPHERE_SHORT_VALID = new Set(["ox","rv","dj","uk","la","dc","ny","tv","ai"]);
const ATMOSPHERE_META_RE = /\b(?:not\s+working|stop\s+this\s+thing|why\s+is\s+it\s+showing|stuck\s+on\s+(?:this|that|the)|still\s+(?:quite\s+)?the\s+same|(?:wrong|same)\s+(?:photo|picture|image))\b/i;
const ATMOSPHERE_ROOM_CMD_RE = /\b(?:turn\s+(?:on|off|up|down)\s+(?:the\s+)?(?:lights?|lamps?|tv|television|volume|fan|ac|heat|ambiled|ambilight)|make\s+(?:it|the\s+room|the\s+lights?|in\s+here)\s+(?:bright(?:er)?|dim(?:mer)?|darker|warmer|cooler)|(?:dim|brighten)\s+(?:the\s+)?(?:lights?|room)|(?:ok|okay|hey)\s+(?:mcbillstone|billstone|brilliant|google|alexa|siri))\b/i;

function isAtmosphereBannedTopic(kw) {
    const low = String(kw || '').toLowerCase().trim();
    if (!low || HARD_BANNED_KEYWORDS.has(low)) return true;
    return ATMOSPHERE_BANNED_SUBSTRINGS.some(sub => low.includes(sub));
}

function hasAtmosphereCuratableSpeech(text) {
    const clean = String(text || '').trim();
    if (clean.length < 3 || ATMOSPHERE_META_RE.test(clean) || ATMOSPHERE_ROOM_CMD_RE.test(clean)) return false;
    const words = (clean.toLowerCase().match(/[a-z0-9']+/g) || [])
        .map(w => w.replace(/^'+|'+$/g, ''))
        .filter(Boolean);
    if (words.length === 0) return false;
    if (words.length === 1) {
        const wNoApos = words[0].replace(/'/g, '');
        if (
            wNoApos.length < 5 ||
            /^\d+$/.test(wNoApos) ||
            ATMOSPHERE_STOP_WORDS.has(wNoApos) ||
            ATMOSPHERE_AMBIGUOUS_SINGLE.has(wNoApos) ||
            HARD_BANNED_KEYWORDS.has(wNoApos) ||
            /(?:ing|ed|ly)$/.test(wNoApos)
        ) {
            return false;
        }
        return true;
    }
    for (const rawW of words) {
        const w = rawW.replace(/'/g, '');
        if (!w || ATMOSPHERE_STOP_WORDS.has(w)) continue;
        if (/^\d{4}$/.test(w)) return true;
        if (!/^\d+$/.test(w) && (w.length >= 3 || ATMOSPHERE_SHORT_VALID.has(w))) return true;
    }
    return false;
}

function extractCanonicalPhotoId(url) {
    const u = String(url || '');
    const mPx = u.match(/\/photos\/(\d+)\//);
    if (mPx) return `pexels:${mPx[1]}`;
    const mGp = u.match(/googleusercontent\.com\/(?:pw\/)?([A-Za-z0-9_-]{16,})/);
    if (mGp) return `gphotos:${mGp[1]}`;
    return u;
}

// ---------------------------------------------------------------------------
// Zero-OAuth Personal Photo Shared Album Loader + Cached Gemini Vision Indexer
// ---------------------------------------------------------------------------

const ALLOWED_ALBUM_HOSTS = new Set([
    'photos.app.goo.gl',
    'photos.google.com',
    'www.icloud.com'
]);
const ICLOUD_HOST_RE = /^p\d+-sharedstreams\.icloud\.com$/i;
const GPHOTOS_TUPLE_RE = /\["(https:\/\/lh3\.googleusercontent\.com\/(?:pw\/)?[A-Za-z0-9_-]{20,})",\s*(\d+),\s*(\d+)/g;
const GPHOTOS_URL_RE = /(https:\/\/lh3\.googleusercontent\.com\/pw\/[A-Za-z0-9_-]{20,})/g;

let persistedPhotoTags = {};
try {
    if (fs.existsSync(ALBUM_CACHE_FILE)) {
        persistedPhotoTags = JSON.parse(fs.readFileSync(ALBUM_CACHE_FILE, 'utf8')) || {};
    }
} catch {
    persistedPhotoTags = {};
}

function savePersistedPhotoTags() {
    try {
        fs.writeFileSync(ALBUM_CACHE_FILE, JSON.stringify(persistedPhotoTags), 'utf8');
    } catch {
        // Ignore non-fatal cache persistence errors
    }
}

// Memory cache of loaded albums keyed by normalized URL (TTL 30m)
const loadedAlbums = new Map();

function isAllowedPersonalAlbumUrl(rawUrl) {
    try {
        const parsed = new URL(String(rawUrl || '').trim());
        if (parsed.protocol !== 'https:' || !parsed.hostname) return false;
        const host = parsed.hostname.toLowerCase();
        return ALLOWED_ALBUM_HOSTS.has(host) || ICLOUD_HOST_RE.test(host);
    } catch {
        return false;
    }
}

async function safeFetchAlbumHtml(startUrl) {
    let current = String(startUrl).trim();
    for (let hop = 0; hop < 5; hop++) {
        if (!isAllowedPersonalAlbumUrl(current)) {
            throw new Error('Personal album link must be an https:// Google Photos or iCloud shared album URL.');
        }
        const res = await fetch(current, {
            redirect: 'manual',
            headers: {
                'User-Agent': 'Mozilla/5.0 (X11; Linux x86_64) AtmosphereOSS/1.1',
                'Accept': 'text/html,application/xhtml+xml'
            }
        });
        if (res.status >= 300 && res.status < 400) {
            const loc = res.headers.get('location');
            if (!loc) throw new Error('Redirect missing Location header');
            current = new URL(loc, current).toString();
            continue;
        }
        if (!res.ok) {
            throw new Error(`Album HTTP ${res.status}`);
        }
        return await res.text();
    }
    throw new Error('Too many redirects while loading shared album');
}

function parseGooglePhotosAlbumHtml(html, maxPhotos = 100) {
    const landscape = [];
    const other = [];
    const seen = new Set();

    let match;
    GPHOTOS_TUPLE_RE.lastIndex = 0;
    while ((match = GPHOTOS_TUPLE_RE.exec(html)) !== null) {
        const baseUrl = match[1];
        if (seen.has(baseUrl)) continue;
        seen.add(baseUrl);
        const width = Number(match[2]) || 0;
        const height = Number(match[3]) || 0;
        const fullUrl = `${baseUrl}=w1920-h1080`;
        if (width >= height * 0.8) {
            landscape.push(fullUrl);
        } else {
            other.push(fullUrl);
        }
        if (landscape.length + other.length >= maxPhotos) break;
    }

    if (seen.size === 0) {
        GPHOTOS_URL_RE.lastIndex = 0;
        while ((match = GPHOTOS_URL_RE.exec(html)) !== null) {
            const baseUrl = match[1];
            if (!seen.has(baseUrl)) {
                seen.add(baseUrl);
                landscape.push(`${baseUrl}=w1920-h1080`);
                if (landscape.length >= maxPhotos) break;
            }
        }
    }
    return [...landscape, ...other].slice(0, maxPhotos);
}

async function fetchIcloudSharedAlbumUrls(albumUrl, maxPhotos = 60) {
    const parsed = new URL(albumUrl);
    const token = (parsed.hash || '').replace(/^#/, '').split(';')[0].trim();
    if (!/^[A-Za-z0-9]{10,32}$/.test(token)) return [];
    let host = 'p01-sharedstreams.icloud.com';
    let streamData = null;
    for (let attempt = 0; attempt < 2; attempt++) {
        const res = await fetch(`https://${host}/${token}/sharedstreams/webstream`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ streamCtag: null })
        });
        if (res.status === 330) {
            const redirectBody = await res.json();
            const nextHost = String(redirectBody['X-Apple-MMe-Host'] || '');
            if (ICLOUD_HOST_RE.test(nextHost)) {
                host = nextHost;
                continue;
            }
            return [];
        }
        if (!res.ok) return [];
        streamData = await res.json();
        break;
    }
    if (!streamData || !Array.isArray(streamData.photos)) return [];
    const guids = streamData.photos.slice(0, maxPhotos).map(p => p.photoGuid).filter(Boolean);
    if (guids.length === 0) return [];

    const assetRes = await fetch(`https://${host}/${token}/sharedstreams/webasseturls`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ photoGuids: guids })
    });
    if (!assetRes.ok) return [];
    const assetData = await assetRes.json();
    const items = assetData.items || {};
    const locations = assetData.locations || {};
    const urls = [];
    for (const item of Object.values(items)) {
        const loc = locations[item.url_location] || {};
        const hosts = loc.hosts || [];
        if ((loc.scheme || 'https') === 'https' && hosts.length > 0 && item.url_path) {
            urls.push(`https://${hosts[0]}${item.url_path}`);
        }
    }
    return urls.slice(0, maxPhotos);
}

async function indexAlbumPhotosInBackground(albumEntry, clientIp) {
    if (!GEMINI_API_KEY || albumEntry.indexing) return;
    const untagged = albumEntry.photos.filter(p => (!p.tags || p.tags.length === 0) && !p.caption).slice(0, 24);
    if (untagged.length === 0) return;

    albumEntry.indexing = true;
    try {
        for (let i = 0; i < untagged.length; i += 6) {
            if (!canUseAtmosphereAi(clientIp)) break;
            const batch = untagged.slice(i, i + 6);
            const parts = [{
                text: 'For each numbered photo (0..N-1), return concise visual tags and a short 6-10 word caption as JSON: {"items":[{"idx":0,"caption":"golden retriever running on beach","tags":["dog","golden retriever","beach","ocean"]}]}'
            }];
            const loaded = [];
            for (const photo of batch) {
                try {
                    const imgRes = await fetch(photo.thumbUrl, { headers: { 'User-Agent': 'AtmosphereOSS/1.1' } });
                    if (!imgRes.ok) continue;
                    const buf = Buffer.from(await imgRes.arrayBuffer());
                    if (buf.length > 300000) continue;
                    parts.push({
                        inline_data: {
                            mime_type: 'image/jpeg',
                            data: buf.toString('base64')
                        }
                    });
                    loaded.push(photo);
                } catch {
                    // skip failed thumbnail
                }
            }
            if (loaded.length === 0) continue;
            try {
                const gemUrl = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(GEMINI_MODEL)}:generateContent?key=${encodeURIComponent(GEMINI_API_KEY)}`;
                const gRes = await fetch(gemUrl, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                        contents: [{ role: 'user', parts }],
                        generationConfig: { temperature: 0.1, responseMimeType: 'application/json' }
                    })
                });
                if (!gRes.ok) continue;
                const gData = await gRes.json();
                const txt = gData?.candidates?.[0]?.content?.parts?.[0]?.text || '{}';
                const parsed = JSON.parse(txt);
                for (const entry of (parsed.items || [])) {
                    const idx = Number(entry.idx);
                    if (idx >= 0 && idx < loaded.length) {
                        const target = loaded[idx];
                        target.caption = String(entry.caption || '').trim().toLowerCase();
                        target.tags = Array.isArray(entry.tags)
                            ? entry.tags.map(t => String(t).trim().toLowerCase()).filter(Boolean)
                            : [];
                        persistedPhotoTags[target.id] = { caption: target.caption, tags: target.tags };
                    }
                }
            } catch {
                // continue next batch
            }
        }
        savePersistedPhotoTags();
    } finally {
        albumEntry.indexing = false;
    }
}

async function getOrLoadPersonalAlbum(albumUrl, clientIp) {
    const clean = String(albumUrl || '').trim();
    if (!clean) return null;
    if (!isAllowedPersonalAlbumUrl(clean)) {
        throw new Error('Personal album URL must be an https:// Google Photos or iCloud shared link.');
    }
    const existing = loadedAlbums.get(clean);
    if (existing && (Date.now() - existing.loadedAt) < 30 * 60 * 1000) {
        return existing;
    }

    const parsed = new URL(clean);
    let urls = [];
    if (parsed.hostname.toLowerCase().includes('icloud.com')) {
        urls = await fetchIcloudSharedAlbumUrls(clean);
    } else {
        const html = await safeFetchAlbumHtml(clean);
        urls = parseGooglePhotosAlbumHtml(html);
    }

    const photos = urls.map(u => {
        const base = u.split('=')[0];
        const id = crypto.createHash('sha256').update(base).digest('hex').slice(0, 16);
        const cached = persistedPhotoTags[id] || {};
        return {
            id,
            url: u,
            thumbUrl: base.includes('googleusercontent.com') ? `${base}=w320-h240` : u,
            caption: cached.caption || '',
            tags: Array.isArray(cached.tags) ? cached.tags : []
        };
    });

    const entry = { url: clean, loadedAt: Date.now(), photos, indexing: false };
    loadedAlbums.set(clean, entry);
    if (photos.length > 0 && GEMINI_API_KEY) {
        indexAlbumPhotosInBackground(entry, clientIp).catch(() => {});
    }
    return entry;
}

function matchPersonalPhotos(albumEntry, keyword, topicRoot = '') {
    if (!albumEntry || !Array.isArray(albumEntry.photos) || albumEntry.photos.length === 0) {
        return [];
    }
    const terms = new Set(
        `${keyword} ${topicRoot}`
            .toLowerCase()
            .split(/[^a-z0-9]+/)
            .filter(w => w.length >= 3 && !ATMOSPHERE_STOP_WORDS.has(w))
    );
    if (terms.size === 0) return [];

    const scored = [];
    for (const p of albumEntry.photos) {
        const capWords = new Set(String(p.caption || '').toLowerCase().split(/[^a-z0-9]+/).filter(Boolean));
        const tagWords = new Set();
        for (const t of (p.tags || [])) {
            for (const tw of String(t).toLowerCase().split(/[^a-z0-9]+/)) {
                if (tw) tagWords.add(tw);
            }
        }
        let score = 0;
        for (const term of terms) {
            if (tagWords.has(term)) score += 3;
            if (capWords.has(term)) score += 2;
        }
        const rootClean = String(topicRoot || '').toLowerCase().trim();
        if (rootClean && (tagWords.has(rootClean) || capWords.has(rootClean))) {
            score += 3;
        }
        if (score >= 2) {
            scored.push({ score, url: p.url });
        }
    }
    scored.sort((a, b) => b.score - a.score);
    return scored.slice(0, 5).map(s => s.url);
}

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

async function fetchPexelsImages(query, excludeSet = null) {
    if (!PEXELS_API_KEY) return [];
    const pexelsUrl = `https://api.pexels.com/v1/search?query=${encodeURIComponent(query)}&per_page=15&orientation=landscape`;
    const pexelsRes = await fetch(pexelsUrl, {
        headers: {
            'Authorization': PEXELS_API_KEY,
            'User-Agent': 'AtmosphereOSS/1.2'
        }
    });
    if (!pexelsRes.ok) return [];
    const pexelsData = await pexelsRes.json();
    const allUrls = (pexelsData.photos || [])
        .map(p => ({ id: p.id, url: p.src?.large2x || p.src?.landscape || p.src?.large }))
        .filter(x => Boolean(x.url));
    const filtered = excludeSet && excludeSet.size > 0
        ? allUrls.filter(x => !excludeSet.has(`pexels:${x.id}`) && !excludeSet.has(String(x.id)) && !excludeSet.has(x.url))
        : allUrls;
    return (filtered.length > 0 ? filtered : allUrls).slice(0, 5).map(x => x.url);
}

const WIKI_NON_PHOTO_RE = /(?:^|[^a-z0-9])(logo|wordmark|seal|emblem|coat_of_arms|flag_of|state_flag|icon|signature|diagram|map_of|locator_map|orthographic|chart|graph|blank_map)(?:$|[^a-z0-9])|\.svg(?:$|\.|\/|\?)|\/ISS0\d\d-E-/i;

// --- Atmosphere 60fps TV Crossfade Stage Pub/Sub (SSE + Fast Conditional Poll) ---
const atmosphereStageChannels = new Map();

function sanitizeStageChannel(raw) {
    return String(raw || 'default').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 48) || 'default';
}

function pushAtmosphereStageState(rawChannel, payload = {}) {
    const ch = sanitizeStageChannel(rawChannel);
    const url = String(payload.url || '').trim();
    if (!url.startsWith('https://') || url.length > 2048) {
        return { ok: false, error: 'Stage image url must be https://' };
    }
    if (atmosphereStageChannels.size >= 256 && !atmosphereStageChannels.has(ch)) {
        const oldestKey = atmosphereStageChannels.keys().next().value;
        if (oldestKey) atmosphereStageChannels.delete(oldestKey);
    }
    let entry = atmosphereStageChannels.get(ch);
    if (!entry) {
        entry = { seq: 0, state: null, updatedAt: 0, clients: new Set() };
        atmosphereStageChannels.set(ch, entry);
    }
    entry.seq += 1;
    entry.updatedAt = Date.now();
    entry.state = {
        seq: entry.seq,
        url,
        title: String(payload.title || '').trim().slice(0, 140),
        subtitle: String(payload.subtitle || 'Atmosphere').trim().slice(0, 80),
        source: String(payload.source || 'stock').trim().slice(0, 24),
        is_answer: Boolean(payload.is_answer),
        transition_ms: Math.max(800, Math.min(4000, Number(payload.transition_ms) || 2200)),
        ts: entry.updatedAt
    };
    const wire = `data: ${JSON.stringify(entry.state)}\n\n`;
    for (const clientRes of entry.clients) {
        try {
            clientRes.write(wire);
        } catch {
            entry.clients.delete(clientRes);
        }
    }
    return { ok: true, channel: ch, seq: entry.seq };
}

app.get(['/atmosphere/stage', '/atmosphere/stage.html'], (req, res) => {
    res.removeHeader('X-Frame-Options');
    res.setHeader('Content-Security-Policy', 'frame-ancestors *');
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
    return res.sendFile(path.join(__dirname, 'public', 'atmosphere', 'stage.html'));
});

app.post('/api/atmosphere/stage/:channel', (req, res) => {
    const out = pushAtmosphereStageState(req.params.channel, req.body || {});
    if (!out.ok) return res.status(400).json({ success: false, error: out.error });
    return res.json({ success: true, ...out });
});

app.get('/api/atmosphere/stage/:channel', (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const ch = sanitizeStageChannel(req.params.channel);
    const entry = atmosphereStageChannels.get(ch);
    const clientSeq = Number(req.query.seq) || 0;
    if (!entry || !entry.state) return res.json({ success: true, seq: 0, unchanged: true });
    if (clientSeq > 0 && clientSeq >= entry.seq) return res.json({ success: true, seq: entry.seq, unchanged: true });
    return res.json({ success: true, ...entry.state });
});

app.get('/api/atmosphere/stage/:channel/events', (req, res) => {
    const ch = sanitizeStageChannel(req.params.channel);
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    if (typeof res.flushHeaders === 'function') res.flushHeaders();
    let entry = atmosphereStageChannels.get(ch);
    if (!entry) {
        entry = { seq: 0, state: null, updatedAt: Date.now(), clients: new Set() };
        atmosphereStageChannels.set(ch, entry);
    }
    if (entry.clients.size >= 8) {
        const firstClient = entry.clients.values().next().value;
        if (firstClient) {
            try { firstClient.end(); } catch {}
            entry.clients.delete(firstClient);
        }
    }
    entry.clients.add(res);
    res.write(': connected\n\n');
    if (entry.state) res.write(`data: ${JSON.stringify(entry.state)}\n\n`);
    const hb = setInterval(() => {
        try { res.write(': ping\n\n'); } catch {}
    }, 20000);
    req.on('close', () => {
        clearInterval(hb);
        entry.clients.delete(res);
    });
});

async function fetchWikipediaImages(wikiQuery, excludeSet = null, allowLogos = false) {
    try {
        const searchUrl = `https://en.wikipedia.org/w/api.php?action=query&list=search&srsearch=${encodeURIComponent(wikiQuery)}&utf8=&format=json&srlimit=3`;
        const searchRes = await fetch(searchUrl, { headers: { 'User-Agent': 'AtmosphereOSS/1.3 (https://svsrva.com)' } });
        if (!searchRes.ok) return [];
        const searchData = await searchRes.json();
        const hits = searchData?.query?.search || [];
        if (hits.length === 0) return [];

        const results = [];
        for (const hit of hits.slice(0, 2)) {
            const summaryUrl = `https://en.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(hit.title)}`;
            const sumRes = await fetch(summaryUrl, { headers: { 'User-Agent': 'AtmosphereOSS/1.3 (https://svsrva.com)' } });
            if (!sumRes.ok) continue;
            const sumData = await sumRes.json();
            const img = sumData?.originalimage?.source || sumData?.thumbnail?.source;
            const isBadLogo = !allowLogos && img && WIKI_NON_PHOTO_RE.test(img);
            if (img && !isBadLogo && /\.(jpg|jpeg|png|webp)$/i.test(img) && !(excludeSet && excludeSet.has(img))) {
                results.push(img);
            }
        }
        return results;
    } catch {
        return [];
    }
}

// POST /api/atmosphere/album - Load & index a Google Photos / iCloud shared album link
app.post('/api/atmosphere/album', atmosphereLimiter, async (req, res) => {
    const clientIp = getClientIp(req);
    try {
        const albumUrl = String((req.body && (req.body.album_url || req.body.url)) || '').trim();
        if (!albumUrl) {
            return res.json({ success: true, count: 0, images: [], indexed_count: 0 });
        }
        const entry = await getOrLoadPersonalAlbum(albumUrl, clientIp);
        const images = (entry ? entry.photos : []).map(p => p.url);
        const indexedCount = (entry ? entry.photos : []).filter(p => (p.tags && p.tags.length > 0) || p.caption).length;
        return res.json({
            success: true,
            count: images.length,
            indexed_count: indexedCount,
            indexing: Boolean(entry && entry.indexing),
            images: images.slice(0, 100)
        });
    } catch (err) {
        return res.status(400).json({ success: false, error: err.message });
    }
});

// POST /api/atmosphere/curate - Intelligent Conversation-to-Photo & Smart Q&A Curation
app.post('/api/atmosphere/curate', atmosphereLimiter, async (req, res) => {
    const reqStart = Date.now();
    const clientIp = getClientIp(req);

    try {
        const body = req.body || {};
        if (body.stage_push && typeof body.stage_push === 'object') {
            const sp = body.stage_push;
            const out = pushAtmosphereStageState(sp.channel || 'default', sp);
            if (!out.ok) return res.status(400).json({ success: false, error: out.error });
            return res.json({ success: true, stage_pushed: true, ...out });
        }
        const rawText = body.transcript || body.text || '';
        const context = body.context || '';
        const rawRecent = Array.isArray(body.recent_keywords)
            ? body.recent_keywords
            : (Array.isArray(body.recentKeywords) ? body.recentKeywords : []);
        const rawExclude = Array.isArray(body.exclude_photo_ids)
            ? body.exclude_photo_ids
            : (Array.isArray(body.excludePhotoIds) ? body.excludePhotoIds : []);
        const sensitivity = body.sensitivity || 'normal';
        const directQuery = body.direct_query || body.keyword || null;
        const personalAlbumUrl = String(body.personal_album_url || body.personalAlbumUrl || '').trim();
        const excludeSet = new Set(rawExclude.map(x => String(x || '').trim()).filter(Boolean));

        let albumEntry = null;
        if (personalAlbumUrl && isAllowedPersonalAlbumUrl(personalAlbumUrl)) {
            try {
                albumEntry = await getOrLoadPersonalAlbum(personalAlbumUrl, clientIp);
            } catch {
                albumEntry = null;
            }
        }

        const recentSet = new Set(
            rawRecent
                .map(k => String(k).toLowerCase().trim())
                .filter(Boolean)
        );

        if (directQuery && typeof directQuery === 'string' && directQuery.trim().length > 0) {
            const q = directQuery.trim();
            let source = 'stock';
            let images = matchPersonalPhotos(albumEntry, q, q).filter(u => !excludeSet.has(extractCanonicalPhotoId(u)) && !excludeSet.has(u));
            if (images.length > 0) {
                source = 'personal';
            } else {
                images = await fetchPexelsImages(q, excludeSet);
                if (images.length === 0) {
                    images = await fetchWikipediaImages(q, excludeSet);
                    source = 'wikipedia';
                }
            }
            return res.json({
                success: true,
                matched: images.length > 0,
                query: q,
                source,
                score: 10,
                count: images.length,
                images,
                queued_keywords: [],
                quieter_candidates: []
            });
        }

        const cleanText = String(rawText || '').trim();
        const cleanContext = String(context || '').trim();
        if (!hasAtmosphereCuratableSpeech(cleanText)) {
            return res.json({ success: true, matched: false, filtered_filler: true, quieter_candidates: [] });
        }

        let candidates = [];
        let usedFallback = false;
        const recentListStr = Array.from(recentSet).slice(-12).join(', ');

        if (!canUseAtmosphereAi(clientIp)) {
            usedFallback = true;
        } else {
            try {
                const sysPrompt = `You are the intelligent visual engine for "Atmosphere", a live conversation-to-photo display with Smart Question & Debate Utility.

${recentListStr ? `RECENTLY SHOWN EXACT PHRASES (avoid repeating the exact same phrase unless they switched to a new specific team/variety/place like "Notre Dame football" after "Texas football" or "hot air balloon" after "parade balloons"): [${recentListStr}]` : ''}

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
SPEECH-TO-TEXT PHONETIC & CONTEXTUAL COHERENCE: Input comes from room microphones that make phonetic near-misses ("power tan" when discussing Virginia history -> "Chief Powhatan", "where a coco mocco" -> "Werowocomoco", "bengo cats" / "wiggle cats" -> "bengal cat", "leg of the heart" / "legas" -> "lego airport set"). ALWAYS use the 90-second rolling conversation context to resolve phonetic mishears into the active domain! If a transcript contains an out-of-nowhere mundane, industrial, or salon/utility phrase ("octo shingles", "tanning salon", "roof shingles") that makes zero sense in the rolling conversation context and was NOT explicitly requested with "Show us...", return {"candidates": []}!
Leave "wiki_query": null for ALL everyday subjects, animal/pet breeds, vehicles/car brands, toys, US states/countries ("Virginia" -> Pexels scenic photography, NOT state flags!), food, and generic apps so we use crisp Pexels photography instead of flags or corporate wordmarks; ONLY set "wiki_query" for Mode 1 factual Q&A answers, named historical/public people ("Chief Powhatan"), archaeological sites ("Werowocomoco"), or one-of-a-kind physical landmarks.
CRITICAL BANS: Ignore room light/TV/thermostat commands ("turn on the light in here", "make it brighter"), screen complaints ("wrong photo", "still the same", "stuck on"), tanning beds/salons, roof shingles, lone adjectives/verbs, body parts, toilets/bathrooms, or days of the week — return {"candidates": []} if none apply.

Output ONLY valid JSON:
{"candidates": [{"keyword": "visual search phrase", "fallback": "simple 2-word backup", "topic_root": "ring", "wiki_query": null, "is_answer": false, "answer_label": null, "score": 9}]}`;

                const userMessage = cleanContext && cleanContext !== cleanText
                    ? `Rolling conversation context: "${cleanContext}"\nLatest spoken transcript (extract NEW visual items from this latest line ONLY): "${cleanText}"`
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
                        .filter(c => !isAtmosphereBannedTopic(c.keyword));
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
                .filter(w =>
                    w.length >= 5 &&
                    !ATMOSPHERE_STOP_WORDS.has(w) &&
                    !ATMOSPHERE_AMBIGUOUS_SINGLE.has(w) &&
                    !HARD_BANNED_KEYWORDS.has(w) &&
                    !/^\d+$/.test(w) &&
                    !/(?:ing|ed|ly|tion|sion|ment|ness|able|ible|ous|ive|less|ful)$/.test(w)
                );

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
                        score: 7
                    });
                }
            }
        }

        const GENERIC_TRAILERS = new Set(["field","club","meeting","game","board","room","park","landscape","storm","band","portrait","tree","line","shop","store","house","place","view","scene","photo","picture"]);
        const recentHeadNouns = new Set();
        for (const rk of recentSet) {
            const words = rk.split(/\s+/).map(w => w.replace(/[^a-z0-9]/g, '')).filter(w => w.length >= 3);
            if (words.length === 1) {
                const w = words[0];
                recentHeadNouns.add(w);
                if (w.endsWith('s') && w.length >= 4) recentHeadNouns.add(w.slice(0, -1));
            } else if (words.length >= 2) {
                const lastW = words[words.length - 1];
                const firstW = words[0];
                const rootW = GENERIC_TRAILERS.has(lastW) ? firstW : lastW;
                recentHeadNouns.add(rootW);
                if (rootW.endsWith('s') && rootW.length >= 4) recentHeadNouns.add(rootW.slice(0, -1));
            }
        }
        const latestSpokenWords = new Set(
            (cleanText.toLowerCase().match(/[a-z0-9]{3,}/g) || []).flatMap(w =>
                (w.endsWith('s') && w.length >= 4 && !w.endsWith('ss')) ? [w, w.slice(0, -1)] : [w]
            )
        );

        const freshCandidates = candidates.filter(c => {
            const k = c.keyword.toLowerCase().trim();
            if (isAtmosphereBannedTopic(k)) return false;
            const singular = k.endsWith('s') ? k.slice(0, -1) : k;
            const plural = k + 's';
            if (recentSet.has(k) || recentSet.has(singular) || recentSet.has(plural)) return false;
            if (c.is_answer) {
                const wq = (c.wiki_query || k).toLowerCase().trim();
                return !recentSet.has(wq);
            }
            const cWords = k.split(/\s+/).map(w => w.replace(/[^a-z0-9]/g, '')).filter(w => w.length >= 3);
            const lastWord = cWords.length > 0 ? cWords[cWords.length - 1] : k;
            const rawRoot = (c.topic_root || (GENERIC_TRAILERS.has(lastWord) && cWords.length >= 2 ? cWords[0] : lastWord)).replace(/[^a-z0-9]/g, '');
            const rootSing = (rawRoot.endsWith('s') && rawRoot.length >= 4) ? rawRoot.slice(0, -1) : rawRoot;
            if (rawRoot && (recentHeadNouns.has(rawRoot) || recentHeadNouns.has(rootSing) || recentSet.has(rawRoot) || recentSet.has(rootSing))) {
                const hasFreshSpokenModifier = cWords.some(cw => {
                    const cwSing = (cw.endsWith('s') && cw.length >= 4 && !cw.endsWith('ss')) ? cw.slice(0, -1) : cw;
                    return cwSing !== rootSing && !ATMOSPHERE_STOP_WORDS.has(cw) && latestSpokenWords.has(cwSing);
                });
                if (!hasFreshSpokenModifier) return false;
            }
            return true;
        });

        const minScore = sensitivity === 'eager' ? 6 : 7;
        const qualifying = freshCandidates.filter(c => c.score >= minScore);
        if (qualifying.length === 0) {
            return res.json({ success: true, matched: false, sensitivity, minScore, quieter_candidates: [] });
        }

        qualifying.sort((a, b) => (a.is_answer !== b.is_answer ? (a.is_answer ? -1 : 1) : b.score - a.score));

        let chosen = null;
        let images = [];
        let chosenSource = 'stock';
        let remainingQueue = [];

        for (let i = 0; i < qualifying.length; i++) {
            const cand = qualifying[i];
            let found = [];
            let source = 'stock';

            if (!cand.is_answer && !cand.wiki_query && albumEntry) {
                const personalHits = matchPersonalPhotos(albumEntry, cand.keyword, cand.topic_root || '')
                    .filter(u => !excludeSet.has(extractCanonicalPhotoId(u)) && !excludeSet.has(u));
                if (personalHits.length > 0) {
                    found = personalHits;
                    source = 'personal';
                }
            }

            if (found.length === 0 && (cand.is_answer || cand.wiki_query)) {
                found = await fetchWikipediaImages(cand.wiki_query || cand.keyword, excludeSet, Boolean(cand.is_answer));
                if (found.length > 0) source = 'wikipedia';
            }
            if (found.length < 5 && source !== 'personal') {
                let pexelsImgs = await fetchPexelsImages(cand.keyword, excludeSet);
                if (pexelsImgs.length === 0 && cand.fallback) {
                    pexelsImgs = await fetchPexelsImages(cand.fallback, excludeSet);
                }
                for (const pi of pexelsImgs) {
                    if (found.length < 5) found.push(pi);
                }
            }
            if (found.length === 0 && !cand.is_answer && !cand.wiki_query) {
                found = await fetchWikipediaImages(cand.keyword, excludeSet);
                if (found.length > 0) source = 'wikipedia';
            }
            if (found.length > 0) {
                chosen = cand;
                chosenSource = source;
                images = found.slice(0, 5);
                remainingQueue = qualifying.slice(i + 1).filter(q => q.score >= 8 && q.keyword.includes(' '));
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
            source: chosenSource,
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
        personal_albums_supported: true,
        uptime_seconds: Math.round(process.uptime())
    });
});

app.get('/', (req, res) => {
    res.sendFile(path.join(__dirname, 'public', 'atmosphere', 'index.html'));
});

app.use(express.static(path.join(__dirname, 'public')));

if (require.main === module) {
    app.listen(PORT, () => {
        console.log(`Atmosphere server listening on http://localhost:${PORT}`);
    });
}

module.exports = { app, isAllowedPersonalAlbumUrl, parseGooglePhotosAlbumHtml, matchPersonalPhotos };
