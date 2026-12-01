const fs = require("fs");
const path = require("path");
const express = require("express");
const cors = require("cors");

const store = require("./services/store");
const ai = require("./services/aiService");

// Load .env file if present (without overriding existing environment variables)
function loadEnvFile() {
  const envPath = path.join(__dirname, ".env");
  if (!fs.existsSync(envPath)) return;
  const lines = fs.readFileSync(envPath, "utf8").split(/\r?\n/);
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const eqIdx = trimmed.indexOf("=");
    if (eqIdx === -1) continue;
    const key = trimmed.slice(0, eqIdx).trim();
    let val = trimmed.slice(eqIdx + 1).trim();
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1);
    }
    if (key && !(key in process.env)) {
      process.env[key] = val;
    }
  }
}

loadEnvFile();

const app = express();
const PORT = Number(process.env.PORT) || 3000;

app.use(cors());
app.use(express.json({ limit: "3mb" }));
app.use(express.static(path.join(__dirname, "public")));

/* ======================== VALIDATION HELPERS ======================== */

const VALID_ROLES = ["Student", "Faculty", "Staff", "Campus Support / Visitor"];

function validateReportPayload(body) {
  const errors = [];
  const type = body?.type;
  const item = String(body?.item || "").trim();
  const category = String(body?.category || "").trim();
  const date = String(body?.date || "").trim();
  const location = String(body?.location || "").trim();
  const desc = String(body?.desc || "").trim();
  const name = String(body?.name || "").trim();
  const role = String(body?.role || "").trim();
  const usn = String(body?.usn || "").trim().toUpperCase();
  const email = String(body?.email || "").trim();
  const phone = String(body?.phone || "").trim();
  const photo = typeof body?.photo === "string" ? body.photo : "";

  if (type !== "lost" && type !== "found") errors.push("Type must be 'lost' or 'found'.");
  if (item.length < 3) errors.push("Item name must be at least 3 characters.");
  if (!ai.VALID_CATEGORIES.includes(category)) errors.push("Please select a valid category.");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) errors.push("Please provide a valid date (YYYY-MM-DD).");
  if (!location) errors.push("Location is required.");
  if (desc.length < 10) errors.push("Description must be at least 10 characters.");
  if (!/^[A-Za-z ]{3,}$/.test(name)) errors.push("Name must contain letters/spaces (min 3 chars).");
  if (!VALID_ROLES.includes(role)) errors.push("Please select your role on campus.");
  if (usn && !/^[A-Z0-9-]{3,20}$/.test(usn)) errors.push("USN / ID must be 3-20 letters, digits, or hyphens.");
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) errors.push("Valid email is required.");
  if (!/^[6-9]\d{9}$/.test(phone)) errors.push("Valid 10-digit Indian mobile number is required.");
  if (photo && !photo.startsWith("data:image/")) errors.push("Photo must be a valid image data URL.");

  return {
    errors,
    record: {
      id: Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
      type,
      item,
      category,
      date,
      location,
      desc,
      photo,
      name,
      role,
      usn,
      email,
      phone,
      status: "open",
      createdAt: new Date().toISOString()
    }
  };
}

/* ======================== HEALTH & ITEMS API ======================== */

app.get("/api/health", (_req, res) => {
  res.json({
    ok: true,
    ...ai.getAiStatus(),
    totalItems: store.getAllItems().length
  });
});

app.get("/api/items", (req, res) => {
  let items = store.getAllItems();
  const type = String(req.query.type || "").trim();
  const category = String(req.query.category || "").trim();
  const q = String(req.query.q || "").trim().toLowerCase();

  if (type === "lost" || type === "found") {
    items = items.filter(it => it.type === type);
  }
  if (category) {
    items = items.filter(it => it.category === category);
  }
  if (q) {
    items = items.filter(it =>
      `${it.item} ${it.desc} ${it.location} ${it.category}`.toLowerCase().includes(q)
    );
  }

  res.json({ items });
});

app.post("/api/items", async (req, res) => {
  const { errors, record } = validateReportPayload(req.body);
  if (errors.length) {
    return res.status(400).json({ error: errors[0], errors });
  }

  store.addItem(record);

  let matchResult = { source: ai.getAiStatus().aiMode, matches: [] };
  try {
    matchResult = await ai.findMatchesForItem(record, store.getAllItems());
  } catch (err) {
    console.warn("Post-submit match check failed:", err.message);
  }

  return res.status(201).json({
    item: record,
    matchSource: matchResult.source,
    matches: matchResult.matches
  });
});

app.post("/api/items/:id/claim", async (req, res) => {
  const existing = store.getItemById(req.params.id);
  if (!existing) {
    return res.status(404).json({ error: "Item not found." });
  }

  const name = String(req.body?.name || "").trim();
  const phone = String(req.body?.phone || "").trim();
  const proof = String(req.body?.proof || "").trim();

  if (name.length < 3) return res.status(400).json({ error: "Name must be at least 3 characters." });
  if (!/^[6-9]\d{9}$/.test(phone)) return res.status(400).json({ error: "Valid 10-digit mobile number is required." });
  if (proof.length < 5) return res.status(400).json({ error: "Proof must be at least 5 characters." });

  const claim = { name, phone, proof, submittedAt: new Date().toISOString() };
  const claimAnalysis = await ai.verifyClaim(existing, claim);

  const updated = store.updateItem(existing.id, {
    status: "claimed",
    claim,
    claimAnalysis
  });

  return res.json({ item: updated });
});

app.patch("/api/items/:id/return", (req, res) => {
  const updated = store.updateItem(req.params.id, {
    status: "returned",
    returnedAt: new Date().toISOString()
  });
  if (!updated) {
    return res.status(404).json({ error: "Item not found." });
  }
  return res.json({ item: updated });
});

app.delete("/api/items/:id", (req, res) => {
  const removed = store.deleteItem(req.params.id);
  if (!removed) {
    return res.status(404).json({ error: "Item not found." });
  }
  return res.json({ ok: true });
});

app.delete("/api/items", (_req, res) => {
  store.clearAllItems();
  return res.json({ ok: true });
});

/* ======================== AI ENDPOINTS ======================== */

app.post("/api/ai/analyze-photo", async (req, res) => {
  try {
    const analysis = await ai.analyzePhoto(req.body?.image);
    return res.json(analysis);
  } catch (err) {
    const status = err.message === "Invalid image data URL" ? 400 : 502;
    return res.status(status).json({ error: err.message });
  }
});

app.post("/api/ai/search", async (req, res) => {
  try {
    const query = String(req.body?.query || "").trim();
    const type = String(req.body?.type || "").trim();
    const category = String(req.body?.category || "").trim();

    let pool = store.getAllItems();
    if (type === "lost" || type === "found") pool = pool.filter(it => it.type === type);
    if (category) pool = pool.filter(it => it.category === category);

    if (!query) {
      return res.json({
        source: ai.getAiStatus().aiMode,
        results: pool.map(it => ({ id: it.id, score: 100, reason: "" }))
      });
    }

    const searchResult = await ai.semanticSearch(query, pool);
    return res.json(searchResult);
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});

app.get("/api/ai/matches/:id", async (req, res) => {
  const target = store.getItemById(req.params.id);
  if (!target) {
    return res.status(404).json({ error: "Item not found." });
  }
  try {
    const result = await ai.findMatchesForItem(target, store.getAllItems());
    return res.json(result);
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});

app.post("/api/ai/chat", async (req, res) => {
  try {
    const reply = await ai.answerQuestion(req.body?.question, store.getAllItems());
    return res.json(reply);
  } catch (err) {
    const status = err.message === "Question is required" ? 400 : 500;
    return res.status(status).json({ error: err.message });
  }
});

/* ======================== START SERVER ======================== */

app.listen(PORT, () => {
  const status = ai.getAiStatus();
  console.log(`RVU Lost & Found AI Portal running at http://localhost:${PORT}`);
  console.log(`AI Engine: ${status.aiMode} (${status.model})`);
});
