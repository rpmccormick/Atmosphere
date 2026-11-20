# 🌌 Atmosphere — Ambient AI Conversation-to-Photo & Smart Q&A TV Display

[![Live Demo](https://img.shields.io/badge/Live_Demo-svsrva.com%2Fatmosphere-38bdf8?style=for-the-badge)](https://svsrva.com/atmosphere/)
[![License: MIT](https://img.shields.io/badge/License-MIT-emerald?style=for-the-badge)](LICENSE)

**Atmosphere** turns any living room Smart TV, tablet, or Chromecast display into an intelligent, zero-prompt visual companion. As people talk naturally in the room, Atmosphere listens locally via the browser's Web Speech API, extracts the most vivid visual nouns, landmarks, and spoken questions using **Google Gemini Flash**, and crossfades 4K/HD landscape photography from **Pexels** and **Wikipedia Commons** in ~1.2 seconds.

👉 **Try the Live Hosted App:** **[https://svsrva.com/atmosphere/](https://svsrva.com/atmosphere/)**

---

## ✨ Key Capabilities

1. **Dual-Mode Gemini Visual Engine (`POST /api/atmosphere/curate`)**
   - **Mode 1 — Smart Question & Debate Resolver:** When someone in the room asks a factual or visual question (*"Does poison ivy have 3 leaves or 5?"*, *"What's that striped forest animal related to a giraffe?"*, *"What did a 1969 Dodge Charger look like?"*), Atmosphere resolves the actual answer (*Okapi*, *Poison Ivy: 3 Leaflets*, *1969 Dodge Charger R/T*) and pulls the authoritative reference photo from Wikipedia/Commons + Pexels with an on-screen answer badge.
   - **Mode 2 — Real-Time Conversational Curation:** Extracts concrete visual subjects, places, animals, bands, and brands from rolling 25-second conversational context while ignoring filler words, idioms, and meta-commentary about the screen.
2. **Zero-OAuth Personal Photo Shared Album Links (`POST /api/atmosphere/album`)**
   - Paste any **Google Photos** (`https://photos.app.goo.gl/...`) or **Apple iCloud** (`https://www.icloud.com/sharedalbum/#...`) shared album link — no Google Cloud OAuth setup or API keys required for personal photos!
   - Automatically indexes album thumbnails once with Gemini Flash Vision (cached by photo hash) so spoken memories matching your personal photos appear first (`📸 Personal • <Topic>`), seamlessly falling back to Pexels & Wikipedia Commons for general topics and Mode 1 Q&A!
3. **Smart Head-Noun & Topic-Root Deduplication**
   - Prevents repetitive photos of the same subject (*"chess club meeting"* → *"people playing chess"*) without blocking new objects that share a modifier (*"baseball diamond"* → *"diamond ring"*).
4. **Zero-Downtime AI Spend Guard**
   - Built-in per-IP and global token bucket rate limiting (`canUseAtmosphereAi`) that seamlessly falls back to a zero-cost deterministic noun extractor if Gemini API quotas are reached.
5. **Living Room TV Ergonomics (`v6.8`)**
   - Dual-layer Ken Burns crossfade canvas with zero black flashes.
   - Wake-Lock + silent Web Audio keep-awake engine so Smart TVs and iPads never dim or sleep during a party.
   - First-time Safari / iOS / macOS microphone & Dictation permission guidance built into the HUD.

---

## 🚀 Quick Start (Local Node.js)

```bash
git clone https://github.com/rpmccormick/Atmosphere.git
cd Atmosphere
npm install
cp .env.example .env
# Add your GEMINI_API_KEY and PEXELS_API_KEY to .env
npm start
```

Then open **`http://localhost:3000`** in Chrome, Edge, or Safari and click **Start Atmosphere**.

---

## 🏗️ Architecture

```
Browser (Web Speech API)
   │  Rolling 25s transcript + session topic history
   ▼
POST /api/atmosphere/curate (Express + Rate Limiter + Spend Guard)
   ├──► Gemini Flash JSON Extractor (Mode 1 Q&A Resolver + Mode 2 Visual Nouns)
   ├──► Topic-Root Deduplicator (filters already-displayed subjects)
   └──► Multi-Source Visual Fetcher (Pexels Landscape API + Wikipedia REST API)
   │
   ▼
Dual-Buffer Ken Burns Crossfade Display + Answer Caption HUD
```

---

## 📄 License

Released under the [MIT License](LICENSE) by **Ryan McCormick** ([Surround View Systems RVA](https://svsrva.com)).
