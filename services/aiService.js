/**
 * AI Service for the Campus Lost & Found Portal.
 * Uses Google Gemini (REST API) when GEMINI_API_KEY is configured,
 * and falls back cleanly to a local NLP/token-similarity engine otherwise.
 */

const VALID_CATEGORIES = [
  "ID Card",
  "Electronics",
  "Books & Stationery",
  "Wallet / Bag",
  "Keys",
  "Clothing",
  "Other"
];

const SYNONYMS = {
  wallet: ["purse", "billfold", "pouch", "cardholder"],
  purse: ["wallet", "bag", "handbag", "pouch"],
  bag: ["backpack", "rucksack", "tote", "satchel", "sling"],
  backpack: ["bag", "rucksack", "schoolbag"],
  earbuds: ["airpods", "earphones", "headphones", "pods", "tws"],
  airpods: ["earbuds", "earphones", "apple"],
  charger: ["adapter", "cable", "powerbank", "usb", "type-c"],
  phone: ["mobile", "smartphone", "iphone", "android", "cellphone"],
  laptop: ["macbook", "notebook", "computer", "pc"],
  id: ["card", "badge", "rvu", "student", "lanyard"],
  keys: ["keychain", "keyring", "key", "fob"],
  glasses: ["specs", "spectacles", "sunglasses", "eyewear"],
  specs: ["glasses", "spectacles", "frames"],
  book: ["notebook", "textbook", "journal", "diary", "notes"],
  bottle: ["flask", "tumbler", "thermos", "water"],
  jacket: ["hoodie", "coat", "sweater", "blazer", "cardigan"],
  watch: ["smartwatch", "wristwatch", "band", "fitbit"]
};

const STOP_WORDS = new Set([
  "a", "an", "the", "is", "are", "was", "were", "in", "on", "at", "to", "for",
  "of", "with", "and", "or", "my", "i", "it", "this", "that", "near", "around",
  "from", "by", "lost", "found", "item", "something", "someone", "please"
]);

function getGeminiConfig() {
  const apiKey = (process.env.GEMINI_API_KEY || "").trim();
  const model = (process.env.GEMINI_MODEL || "gemini-2.5-flash").trim();
  return { apiKey, model, enabled: Boolean(apiKey) };
}

function getAiStatus() {
  const { model, enabled } = getGeminiConfig();
  return {
    aiMode: enabled ? "gemini" : "local-fallback",
    model: enabled ? model : "local-nlp-matcher",
    visionEnabled: enabled
  };
}

/**
 * Call Gemini generateContent endpoint with structured JSON or plain text output.
 */
async function callGemini({ parts, jsonSchema = false, temperature = 0.2 }) {
  const { apiKey, model, enabled } = getGeminiConfig();
  if (!enabled) {
    throw new Error("GEMINI_API_KEY_NOT_SET");
  }

  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`;
  const body = {
    contents: [{ role: "user", parts }],
    generationConfig: {
      temperature,
      ...(jsonSchema ? { responseMimeType: "application/json" } : {})
    }
  };

  const res = await fetch(endpoint, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-goog-api-key": apiKey
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(20000)
  });

  if (!res.ok) {
    const errText = await res.text().catch(() => "");
    throw new Error(`Gemini API ${res.status}: ${errText.slice(0, 200)}`);
  }

  const data = await res.json();
  const text = data?.candidates?.[0]?.content?.parts
    ?.map(p => p.text || "")
    .join("")
    .trim();

  if (!text) {
    throw new Error("Gemini returned an empty response");
  }

  if (!jsonSchema) return text;

  const cleaned = text.replace(/^```json\s*/i, "").replace(/```$/i, "").trim();
  return JSON.parse(cleaned);
}

/* ======================== LOCAL NLP FALLBACK HELPERS ======================== */

function tokenize(text) {
  const base = String(text || "")
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .split(/\s+/)
    .filter(w => w.length > 1 && !STOP_WORDS.has(w));

  const expanded = new Set(base);
  for (const word of base) {
    if (SYNONYMS[word]) {
      for (const syn of SYNONYMS[word]) expanded.add(syn);
    }
  }
  return { base: new Set(base), expanded };
}

function scoreLocalSimilarity(textA, textB, sameCategory = false, sameLocation = false) {
  const a = tokenize(textA);
  const b = tokenize(textB);
  if (!a.base.size || !b.base.size) return 0;

  let overlap = 0;
  for (const token of a.expanded) {
    if (b.expanded.has(token)) overlap++;
  }

  const unionSize = new Set([...a.expanded, ...b.expanded]).size || 1;
  let score = (overlap / Math.min(a.expanded.size, b.expanded.size)) * 65 + (overlap / unionSize) * 15;
  if (sameCategory) score += 15;
  if (sameLocation) score += 10;
  return Math.min(98, Math.round(score));
}

function summarizeItemForPrompt(it) {
  return {
    id: it.id,
    type: it.type,
    item: it.item,
    category: it.category,
    date: it.date,
    location: it.location,
    desc: it.desc,
    status: it.status
  };
}

function parseDataUrl(dataUrl) {
  const match = String(dataUrl || "").match(/^data:(image\/[a-zA-Z0-9.+-]+);base64,(.+)$/);
  if (!match) return null;
  return { mimeType: match[1], data: match[2] };
}

/* ======================== 1. PHOTO AUTO-FILL (VISION) ======================== */

async function analyzePhoto(imageDataUrl) {
  const parsed = parseDataUrl(imageDataUrl);
  if (!parsed) {
    throw new Error("Invalid image data URL");
  }

  const { enabled } = getGeminiConfig();
  if (!enabled) {
    return {
      source: "local-fallback",
      supported: false,
      message: "Photo AI vision requires GEMINI_API_KEY in .env. Please fill in the item details manually."
    };
  }

  const prompt = [
    "You are helping a student fill out a Campus Lost & Found report form from an uploaded photo.",
    `Choose the closest category strictly from this exact list: ${JSON.stringify(VALID_CATEGORIES)}.`,
    'Return ONLY a JSON object with keys: "item" (short 2-5 word title), "category" (exact string from the list), and "desc" (concise 1-2 sentence visual description mentioning color, brand/model if visible, and distinguishing marks).'
  ].join("\n");

  const result = await callGemini({
    parts: [
      { text: prompt },
      { inlineData: { mimeType: parsed.mimeType, data: parsed.data } }
    ],
    jsonSchema: true,
    temperature: 0.2
  });

  const category = VALID_CATEGORIES.includes(result.category) ? result.category : "Other";
  return {
    source: "gemini",
    supported: true,
    item: String(result.item || "").trim().slice(0, 80),
    category,
    desc: String(result.desc || "").trim().slice(0, 400)
  };
}

/* ======================== 2. SMART LOST <-> FOUND MATCHING ======================== */

async function findMatchesForItem(targetItem, allItems) {
  const oppositeType = targetItem.type === "lost" ? "found" : "lost";
  const candidates = allItems.filter(
    it => it.id !== targetItem.id && it.type === oppositeType && it.status !== "returned"
  );

  if (!candidates.length) {
    return { source: getAiStatus().aiMode, matches: [] };
  }

  const { enabled } = getGeminiConfig();
  if (enabled) {
    try {
      const prompt = [
        "You match Lost and Found items on a college campus.",
        "Compare the TARGET item against CANDIDATE items of the opposite type.",
        "Return ONLY JSON: { \"matches\": [ { \"id\": string, \"confidence\": number (0-100), \"reason\": string } ] }.",
        "Include only plausible matches with confidence >= 35, sorted highest confidence first (max 5).",
        `TARGET: ${JSON.stringify(summarizeItemForPrompt(targetItem))}`,
        `CANDIDATES: ${JSON.stringify(candidates.slice(0, 40).map(summarizeItemForPrompt))}`
      ].join("\n\n");

      const data = await callGemini({ parts: [{ text: prompt }], jsonSchema: true });
      const validIds = new Set(candidates.map(c => c.id));
      const matches = (Array.isArray(data.matches) ? data.matches : [])
        .filter(m => validIds.has(m.id) && Number(m.confidence) >= 35)
        .slice(0, 5)
        .map(m => ({
          id: m.id,
          confidence: Math.min(100, Math.max(0, Math.round(Number(m.confidence)))),
          reason: String(m.reason || "Similar item attributes"),
          item: candidates.find(c => c.id === m.id)
        }));

      return { source: "gemini", matches };
    } catch (err) {
      console.warn("Gemini matching failed, falling back to local matcher:", err.message);
    }
  }

  // Local NLP fallback
  const targetText = `${targetItem.item} ${targetItem.desc} ${targetItem.category} ${targetItem.location}`;
  const matches = candidates
    .map(cand => {
      const candText = `${cand.item} ${cand.desc} ${cand.category} ${cand.location}`;
      const confidence = scoreLocalSimilarity(
        targetText,
        candText,
        cand.category === targetItem.category,
        cand.location === targetItem.location
      );
      const reasons = [];
      if (cand.category === targetItem.category) reasons.push(`same category (${cand.category})`);
      if (cand.location === targetItem.location) reasons.push(`same location (${cand.location})`);
      if (!reasons.length) reasons.push("matching keywords in title/description");
      return {
        id: cand.id,
        confidence,
        reason: `Local match based on ${reasons.join(" and ")}.`,
        item: cand
      };
    })
    .filter(m => m.confidence >= 30)
    .sort((a, b) => b.confidence - a.confidence)
    .slice(0, 5);

  return { source: "local-fallback", matches };
}

/* ======================== 3. SEMANTIC SEARCH ======================== */

async function semanticSearch(query, items) {
  const cleanQuery = String(query || "").trim();
  if (!cleanQuery || !items.length) {
    return { source: getAiStatus().aiMode, results: [] };
  }

  const { enabled } = getGeminiConfig();
  if (enabled) {
    try {
      const prompt = [
        "You are a semantic search engine for a university Lost & Found portal.",
        "Rank items that match the user's natural-language query (including synonyms, brands, use cases, colors, or campus locations).",
        'Return ONLY JSON: { "results": [ { "id": string, "score": number (0-100), "reason": string } ] }.',
        "Include only relevant matches with score >= 30, sorted descending.",
        `QUERY: ${JSON.stringify(cleanQuery)}`,
        `ITEMS: ${JSON.stringify(items.slice(0, 60).map(summarizeItemForPrompt))}`
      ].join("\n\n");

      const data = await callGemini({ parts: [{ text: prompt }], jsonSchema: true });
      const byId = new Map(items.map(it => [it.id, it]));
      const results = (Array.isArray(data.results) ? data.results : [])
        .filter(r => byId.has(r.id) && Number(r.score) >= 30)
        .map(r => ({
          id: r.id,
          score: Math.min(100, Math.max(0, Math.round(Number(r.score)))),
          reason: String(r.reason || "Semantic match")
        }));

      return { source: "gemini", results };
    } catch (err) {
      console.warn("Gemini semantic search failed, using local fallback:", err.message);
    }
  }

  // Local NLP fallback with synonym expansion
  const qLower = cleanQuery.toLowerCase();
  const results = items
    .map(it => {
      const text = `${it.item} ${it.desc} ${it.category} ${it.location}`;
      let score = scoreLocalSimilarity(cleanQuery, text, false, false);
      if (text.toLowerCase().includes(qLower)) score = Math.max(score, 90);
      return {
        id: it.id,
        score,
        reason: score >= 75 ? "Strong keyword/synonym match" : "Related terms found"
      };
    })
    .filter(r => r.score >= 25)
    .sort((a, b) => b.score - a.score);

  return { source: "local-fallback", results };
}

/* ======================== 4. CLAIM VERIFICATION ======================== */

async function verifyClaim(item, claim) {
  const { enabled } = getGeminiConfig();
  if (enabled) {
    try {
      const parts = [
        {
          text: [
            "You assist the RV University Lost & Found office in evaluating whether a claimant's proof matches a reported item.",
            'Return ONLY JSON: { "verdict": "Likely Match" | "Needs Review" | "Low Match", "confidence": number (0-100), "reason": string }.',
            "Keep reason to 1-2 clear sentences for the office staff.",
            `REPORTED ITEM: ${JSON.stringify(summarizeItemForPrompt(item))}`,
            `CLAIM SUBMISSION: ${JSON.stringify({ claimantName: claim.name, proofOrLocationNote: claim.proof })}`
          ].join("\n\n")
        }
      ];

      const parsedPhoto = parseDataUrl(item.photo);
      if (parsedPhoto) {
        parts.push({ inlineData: { mimeType: parsedPhoto.mimeType, data: parsedPhoto.data } });
      }

      const data = await callGemini({ parts, jsonSchema: true });
      const allowed = new Set(["Likely Match", "Needs Review", "Low Match"]);
      return {
        source: "gemini",
        verdict: allowed.has(data.verdict) ? data.verdict : "Needs Review",
        confidence: Math.min(100, Math.max(0, Math.round(Number(data.confidence || 50)))),
        reason: String(data.reason || "Evaluated against reported item details.")
      };
    } catch (err) {
      console.warn("Gemini claim verification failed, using local fallback:", err.message);
    }
  }

  const itemText = `${item.item} ${item.desc} ${item.location} ${item.category}`;
  const score = scoreLocalSimilarity(itemText, claim.proof, false, false);
  let verdict = "Needs Review";
  if (score >= 55) verdict = "Likely Match";
  else if (score < 20) verdict = "Low Match";

  return {
    source: "local-fallback",
    verdict,
    confidence: Math.max(15, score),
    reason: verdict === "Likely Match"
      ? "Claimant's proof shares specific details with the item report."
      : "Requires in-person ID & ownership check at the Admin Block office."
  };
}

/* ======================== 5. CAMPUS LOST & FOUND ASSISTANT ======================== */

async function answerQuestion(question, items) {
  const q = String(question || "").trim();
  if (!q) throw new Error("Question is required");

  const { enabled } = getGeminiConfig();
  if (enabled) {
    try {
      const prompt = [
        "You are the friendly AI Assistant for the RV University Campus Lost & Found Portal.",
        "Office details: Admin Block, Ground Floor | Hours: Mon-Fri 9:00 AM - 5:00 PM, Sat 9:00 AM - 1:00 PM, Sun Closed | Email: lostfound@campus.example | Unclaimed items kept 60 days.",
        "Answer the user's question concisely using ONLY the live items list and office details below. Do not invent items that are not in the list.",
        `LIVE ITEMS (${items.length} total): ${JSON.stringify(items.slice(0, 50).map(summarizeItemForPrompt))}`,
        `USER QUESTION: ${q}`
      ].join("\n\n");

      const answer = await callGemini({ parts: [{ text: prompt }], jsonSchema: false, temperature: 0.3 });
      return { source: "gemini", answer };
    } catch (err) {
      console.warn("Gemini chat failed, using local fallback:", err.message);
    }
  }

  // Local fallback assistant
  const { results } = await semanticSearch(q, items);
  const byId = new Map(items.map(i => [i.id, i]));
  const top = results.slice(0, 3).map(r => byId.get(r.id)).filter(Boolean);

  if (/(hour|time|open|office|where|contact|email|claim|policy|days)/i.test(q)) {
    return {
      source: "local-fallback",
      answer: "The RVU Lost & Found Office is in the Admin Block (Ground Floor), open Mon–Fri 9:00 AM–5:00 PM and Sat 9:00 AM–1:00 PM (closed Sunday). Email: lostfound@campus.example. Bring your college ID and proof of ownership to claim an item (kept for 60 days)."
    };
  }

  if (!top.length) {
    return {
      source: "local-fallback",
      answer: items.length
        ? `I couldn't find a close match for "${q}" among the ${items.length} reported items. Try submitting a report in the form below so you get notified of matches!`
        : "There are no items reported on the portal yet. Use the Report an Item form below to add the first report!"
    };
  }

  const lines = top.map(it => `• [${it.type.toUpperCase()}] ${it.item} (${it.category}) at ${it.location} — status: ${it.status}`);
  return {
    source: "local-fallback",
    answer: `Here are the closest matches I found:\n${lines.join("\n")}\n\nVisit the Admin Block Lost & Found Office with your college ID to verify and claim.`
  };
}

module.exports = {
  VALID_CATEGORIES,
  getAiStatus,
  analyzePhoto,
  findMatchesForItem,
  semanticSearch,
  verifyClaim,
  answerQuestion
};
