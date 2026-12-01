/* ====================================================================
   FRONTEND JS - Connected to Express + Gemini AI Backend
   Falls back gracefully to localStorage if opened without the server.
   ==================================================================== */

const $ = id => document.getElementById(id);

const STORAGE_KEY = "campusLostFoundItems";
const EMOJI = {
  "ID Card": "🪪", "Electronics": "🎧", "Books & Stationery": "📚",
  "Wallet / Bag": "👛", "Keys": "🔑", "Clothing": "🧥", "Other": "📦"
};
const STATUS = {
  open:     { label: "Open",          badge: "text-bg-warning" },
  claimed:  { label: "Claim Pending", badge: "text-bg-info" },
  returned: { label: "Returned",      badge: "text-bg-success" }
};
const VERDICT_BADGE = {
  "Likely Match": "text-bg-success",
  "Needs Review": "text-bg-warning",
  "Low Match":    "text-bg-danger"
};

let items = [];
let typeFilter = "";
let backendOnline = false;
let aiSearchResults = null; // Map(id -> { score, reason }) when AI search is active

/* ---------- API + fallback storage ---------- */
async function api(path, options = {}) {
  const res = await fetch(path, {
    headers: { "Content-Type": "application/json", ...(options.headers || {}) },
    ...options
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.error || `Request failed (${res.status})`);
  }
  return data;
}

function loadLocal() {
  try { return JSON.parse(localStorage.getItem(STORAGE_KEY)) || []; }
  catch { return []; }
}

function saveLocal() {
  try { localStorage.setItem(STORAGE_KEY, JSON.stringify(items)); }
  catch { /* ignore quota issues */ }
}

/* ---------- DOM helpers ---------- */
const el = (tag, cls = "", text) => {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  if (text !== undefined) node.textContent = text;
  return node;
};

const fmtDate = iso => {
  const d = new Date(iso + "T00:00:00");
  return isNaN(d) ? iso : d.toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric" });
};

const showToast = msg => {
  $("toastBody").textContent = msg;
  if (window.bootstrap) {
    bootstrap.Toast.getOrCreateInstance($("toast"), { delay: 3500 }).show();
  }
};

const modal = id => (window.bootstrap ? bootstrap.Modal.getOrCreateInstance($(id)) : null);

let onConfirm = null;
const ask = (message, yesLabel, action) => {
  $("confirmText").textContent = message;
  $("confirmYes").textContent = yesLabel;
  onConfirm = action;
  modal("confirmModal")?.show();
};

$("confirmYes").addEventListener("click", () => {
  modal("confirmModal")?.hide();
  if (onConfirm) onConfirm();
  onConfirm = null;
});

/* ---------- filtering ---------- */
const visibleItems = () => {
  const q = $("q").value.trim().toLowerCase();
  const cat = $("filterCat").value;

  const filtered = items.filter(it => {
    if (typeFilter && it.type !== typeFilter) return false;
    if (cat && it.category !== cat) return false;
    if (aiSearchResults) return aiSearchResults.has(it.id);
    if (q) {
      const haystack = `${it.item} ${it.desc} ${it.location} ${it.category}`.toLowerCase();
      if (!haystack.includes(q)) return false;
    }
    return true;
  });

  if (aiSearchResults) {
    filtered.sort((a, b) => (aiSearchResults.get(b.id)?.score || 0) - (aiSearchResults.get(a.id)?.score || 0));
  }
  return filtered;
};

/* ---------- render: stats ---------- */
const renderStats = () => {
  const total = items.length;
  const returned = items.filter(i => i.status === "returned").length;
  $("stTotal").textContent = total;
  $("stReturned").textContent = returned;
  $("stOpen").textContent = total - returned;
  $("stRate").textContent = total ? `${Math.round(returned / total * 100)}%` : "0%";
};

/* ---------- render: cards ---------- */
const renderCards = () => {
  const box = $("cards");
  box.textContent = "";
  const list = visibleItems();
  const hasFilters = Boolean($("q").value.trim() || $("filterCat").value || typeFilter || aiSearchResults);
  $("clearFiltersBtn").hidden = !hasFilters;

  $("resultCount").textContent = items.length
    ? `Showing ${list.length} of ${items.length} items${aiSearchResults ? " (AI ranked)" : ""}`
    : "";

  if (!list.length) {
    const wrap = el("div", "col-12");
    const empty = el("div", "empty-box");
    empty.appendChild(el("strong", "", items.length ? "No items match your search" : "No items reported yet"));
    empty.appendChild(el("p", "mb-2", items.length
      ? "Try a different keyword, run AI Search, or reset your filters."
      : 'Be the first - use the "Report an Item" form below.'));
    if (items.length && hasFilters) {
      const resetBtn = el("button", "btn btn-outline-primary btn-sm", "Reset filters");
      resetBtn.type = "button";
      resetBtn.addEventListener("click", resetFilters);
      empty.appendChild(resetBtn);
    }
    wrap.appendChild(empty);
    box.appendChild(wrap);
    return;
  }

  list.forEach(it => {
    const { id, type, category, status, photo, location: place } = it;

    const col = el("div", "col-12 col-md-6 col-xxl-4");
    const card = el("article", "card item-card h-100" + (status === "returned" ? " done" : ""));

    const slot = Math.max(0, Object.keys(EMOJI).indexOf(category)) % 4 + 1;
    const thumb = el("div", `thumb t${slot}`);
    if (photo) {
      const img = el("img");
      img.src = photo;
      img.alt = it.item;
      thumb.appendChild(img);
    } else {
      thumb.appendChild(el("span", "", EMOJI[category] || "📦"));
    }
    thumb.appendChild(el("span", `badge position-absolute top-0 start-0 m-2 text-uppercase ${type === "lost" ? "text-bg-danger" : "text-bg-success"}`, type));
    card.appendChild(thumb);

    const body = el("div", "card-body d-flex flex-column");
    body.appendChild(el("span", "meta", `${category} · ${fmtDate(it.date)}`));
    const title = el("h4", "card-title h5 mt-1", it.item);
    if (status === "claimed") title.appendChild(el("span", "badge text-bg-info ms-2 align-middle fs-6", "Claim pending"));
    body.appendChild(title);
    body.appendChild(el("p", "mb-2 small", `📍 ${type === "found" ? "Found at" : "Lost at"} ${place}`));
    body.appendChild(el("p", "card-text desc", it.desc));
    const reporterParts = [it.name];
    if (it.role) reporterParts.push(it.role);
    const idSuffix = it.usn ? ` (${it.usn})` : "";
    body.appendChild(el("p", "small text-secondary mb-2", `Reported by ${reporterParts.join(" · ")}${idSuffix}`));

    // AI search reason badge when semantic search is active
    const searchInfo = aiSearchResults?.get(id);
    if (searchInfo?.reason) {
      const note = el("div", "ai-note-box mb-2");
      note.appendChild(el("strong", "", `✨ AI Match (${searchInfo.score}%): `));
      note.appendChild(document.createTextNode(searchInfo.reason));
      body.appendChild(note);
    }

    // Claim + AI verification details when claimed
    if (it.claim && status === "claimed") {
      const claimBox = el("div", "ai-note-box mb-2");
      claimBox.appendChild(el("div", "fw-semibold", `Claimed by ${it.claim.name} (${it.claim.phone})`));
      claimBox.appendChild(el("div", "text-secondary mb-1", `Proof: "${it.claim.proof}"`));
      if (it.claimAnalysis) {
        const vBadge = VERDICT_BADGE[it.claimAnalysis.verdict] || "text-bg-secondary";
        const row = el("div", "d-flex align-items-center gap-1 flex-wrap");
        row.appendChild(el("span", `badge ${vBadge}`, `${it.claimAnalysis.verdict} (${it.claimAnalysis.confidence}%)`));
        row.appendChild(el("span", "text-muted", it.claimAnalysis.reason));
        claimBox.appendChild(row);
      }
      body.appendChild(claimBox);
    }

    const actions = el("div", "d-flex flex-wrap gap-2 mt-auto");
    if (status === "open") {
      const b = el("button", "btn btn-outline-primary btn-sm flex-fill", type === "found" ? "Claim this item" : "I found this");
      b.type = "button"; b.dataset.action = "claim"; b.dataset.id = id;
      actions.appendChild(b);

      if (backendOnline) {
        const m = el("button", "btn btn-navy btn-sm", "✨ Matches");
        m.type = "button"; m.dataset.action = "matches"; m.dataset.id = id;
        actions.appendChild(m);
      }
    } else if (status === "claimed") {
      const r = el("button", "btn btn-outline-primary btn-sm flex-fill", "Mark as returned");
      r.type = "button"; r.dataset.action = "return"; r.dataset.id = id;
      actions.appendChild(r);
    }
    const d = el("button", "btn btn-outline-danger btn-sm", "🗑 Delete");
    d.type = "button"; d.dataset.action = "delete"; d.dataset.id = id;
    d.setAttribute("aria-label", `Delete report: ${it.item}`);
    actions.appendChild(d);
    body.appendChild(actions);

    card.appendChild(body);
    col.appendChild(card);
    box.appendChild(col);
  });
};

/* ---------- render: table ---------- */
const renderLog = () => {
  const tb = $("logBody");
  tb.textContent = "";
  if (!items.length) {
    const tr = el("tr");
    const td = el("td", "text-secondary py-4", "No reports yet.");
    td.colSpan = 5;
    tr.appendChild(td);
    tb.appendChild(tr);
    return;
  }
  items.forEach(it => {
    const tr = el("tr");
    tr.appendChild(el("td", "", fmtDate(it.date)));
    tr.appendChild(el("td", "", it.item));
    tr.appendChild(el("td", "", it.type === "lost" ? "Lost" : "Found"));
    tr.appendChild(el("td", "", it.location));
    const st = el("td");
    const { label, badge } = STATUS[it.status];
    st.appendChild(el("span", `badge ${badge}`, label));
    tr.appendChild(st);
    tb.appendChild(tr);
  });
};

const renderAll = () => { renderStats(); renderCards(); renderLog(); };

/* ---------- AI matches modal ---------- */
function showMatchesModal(targetItem, matches, source) {
  $("matchTitle").textContent = `✨ AI Matches for "${targetItem.item}"`;
  const body = $("matchBody");
  body.textContent = "";

  const subtitle = el(
    "p",
    "small text-secondary",
    `Checked opposite-type open reports using ${source === "gemini" ? "Google Gemini AI" : "Smart Local NLP Matcher"}.`
  );
  body.appendChild(subtitle);

  if (!matches.length) {
    body.appendChild(el("div", "alert alert-light border mb-0", "No strong matches found yet. Your report is live and future reports will be matched automatically."));
  } else {
    const listGroup = el("div", "list-group");
    matches.forEach(m => {
      const row = el("div", "list-group-item");
      const top = el("div", "d-flex justify-content-between align-items-center mb-1");
      top.appendChild(el("strong", "", `${m.item.item} (${m.item.type.toUpperCase()})`));
      top.appendChild(el("span", "badge text-bg-success", `${m.confidence}% match`));
      row.appendChild(top);
      row.appendChild(el("div", "small text-secondary mb-1", `${m.item.category} · ${m.item.location} · ${fmtDate(m.item.date)}`));
      row.appendChild(el("div", "small mb-1", m.item.desc));
      row.appendChild(el("div", "small fw-semibold text-primary", `AI Reason: ${m.reason}`));
      listGroup.appendChild(row);
    });
    body.appendChild(listGroup);
  }

  modal("matchModal")?.show();
}

/* ---------- search & filters ---------- */
function resetFilters() {
  $("q").value = "";
  $("filterCat").value = "";
  typeFilter = "";
  aiSearchResults = null;
  document.querySelectorAll("#typeChips button").forEach(c => {
    const on = c.dataset.type === "";
    c.classList.toggle("active", on);
    c.setAttribute("aria-pressed", on);
  });
  renderCards();
}

$("clearFiltersBtn").addEventListener("click", resetFilters);

$("q").addEventListener("input", () => {
  aiSearchResults = null;
  renderCards();
});

$("filterCat").addEventListener("change", () => {
  aiSearchResults = null;
  renderCards();
});

$("heroSearch").addEventListener("submit", async e => {
  e.preventDefault();
  const query = $("q").value.trim();
  $("items").scrollIntoView({ behavior: "smooth" });

  if (!query || !backendOnline) {
    aiSearchResults = null;
    renderCards();
    return;
  }

  const btn = $("aiSearchBtn");
  btn.disabled = true;
  btn.textContent = "Searching...";
  try {
    const data = await api("/api/ai/search", {
      method: "POST",
      body: JSON.stringify({
        query,
        type: typeFilter,
        category: $("filterCat").value
      })
    });
    aiSearchResults = new Map((data.results || []).map(r => [r.id, r]));
    renderCards();
    showToast(`AI Search found ${aiSearchResults.size} match(es)`);
  } catch (err) {
    aiSearchResults = null;
    renderCards();
    showToast(err.message);
  } finally {
    btn.disabled = false;
    btn.textContent = "✨ AI Search";
  }
});

$("typeChips").addEventListener("click", e => {
  const b = e.target.closest("button[data-type]");
  if (!b) return;
  typeFilter = b.dataset.type;
  aiSearchResults = null;
  document.querySelectorAll("#typeChips button").forEach(c => {
    const on = c === b;
    c.classList.toggle("active", on);
    c.setAttribute("aria-pressed", on);
  });
  renderCards();
});

/* ---------- report form + photo AI ---------- */
const form = $("reportForm");
let photoData = "";
const today = new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10);
$("date").max = today;
$("date").value = today;

$("photo").addEventListener("change", function () {
  const f = this.files[0];
  $("photoErr").textContent = "";
  photoData = "";
  $("photoPreview").hidden = true;
  $("aiAnalyzePhotoBtn").hidden = true;
  if (!f) return;

  if (!f.type.startsWith("image/")) {
    $("photoErr").textContent = "Please choose an image file.";
    this.value = "";
    return;
  }

  const reader = new FileReader();
  reader.onload = () => {
    const img = new Image();
    img.onerror = () => {
      $("photoErr").textContent = "Could not read this image file.";
    };
    img.onload = () => {
      const max = 420;
      const scale = Math.min(1, max / Math.max(img.width, img.height));
      const c = document.createElement("canvas");
      c.width = Math.round(img.width * scale);
      c.height = Math.round(img.height * scale);
      c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
      photoData = c.toDataURL("image/jpeg", 0.7);
      $("photoPreview").src = photoData;
      $("photoPreview").hidden = false;
      $("aiAnalyzePhotoBtn").hidden = !backendOnline;
    };
    img.src = reader.result;
  };
  reader.readAsDataURL(f);
});

$("aiAnalyzePhotoBtn").addEventListener("click", async () => {
  if (!photoData) return;
  const btn = $("aiAnalyzePhotoBtn");
  btn.disabled = true;
  btn.textContent = "Analyzing photo...";
  try {
    const res = await api("/api/ai/analyze-photo", {
      method: "POST",
      body: JSON.stringify({ image: photoData })
    });
    if (!res.supported) {
      showToast(res.message || "Add GEMINI_API_KEY in .env for photo AI.");
      return;
    }
    if (res.item) $("item").value = res.item;
    if (res.category) $("category").value = res.category;
    if (res.desc) $("desc").value = res.desc;
    showToast("AI filled in item details from your photo!");
  } catch (err) {
    showToast(`Photo AI error: ${err.message}`);
  } finally {
    btn.disabled = false;
    btn.textContent = "✨ AI Auto-Fill from Photo";
  }
});

form.addEventListener("submit", async e => {
  e.preventDefault();
  if (!form.checkValidity()) {
    form.classList.add("was-validated");
    const firstBad = form.querySelector(":invalid");
    if (firstBad) firstBad.focus();
    return;
  }

  const data = new FormData(form);
  const payload = {
    type: data.get("type"),
    item: data.get("item").trim(),
    category: data.get("category"),
    date: data.get("date"),
    location: data.get("location"),
    desc: data.get("desc").trim(),
    photo: photoData,
    name: data.get("name").trim(),
    role: data.get("role"),
    usn: data.get("usn").trim().toUpperCase(),
    email: data.get("email").trim(),
    phone: data.get("phone").trim()
  };

  const btn = $("submitReportBtn");
  btn.disabled = true;
  btn.textContent = "Submitting...";

  try {
    if (backendOnline) {
      const res = await api("/api/items", {
        method: "POST",
        body: JSON.stringify(payload)
      });
      items = [res.item, ...items];
      saveLocal();
      form.reset();
      renderAll();
      showToast(`Report submitted: ${res.item.item}`);
      $("items").scrollIntoView({ behavior: "smooth" });
      if (res.matches?.length) {
        showMatchesModal(res.item, res.matches, res.matchSource);
      }
    } else {
      const localItem = {
        ...payload,
        id: Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
        status: "open"
      };
      items = [localItem, ...items];
      saveLocal();
      form.reset();
      renderAll();
      showToast(`Saved locally: ${localItem.item}`);
      $("items").scrollIntoView({ behavior: "smooth" });
    }
  } catch (err) {
    showToast(err.message);
  } finally {
    btn.disabled = false;
    btn.textContent = "Submit Report";
  }
});

form.addEventListener("reset", () => {
  photoData = "";
  $("photoPreview").hidden = true;
  $("aiAnalyzePhotoBtn").hidden = true;
  $("photoErr").textContent = "";
  form.classList.remove("was-validated");
  setTimeout(() => { $("date").value = today; }, 0);
});

/* ---------- card actions (claim, AI matches, return, delete) ---------- */
let claimId = null;
const find = id => items.find(i => i.id === id);

$("cards").addEventListener("click", async e => {
  const b = e.target.closest("button[data-action]");
  if (!b) return;
  const it = find(b.dataset.id);
  if (!it) return;

  if (b.dataset.action === "claim") {
    claimId = it.id;
    const found = it.type === "found";
    $("claimTitle").textContent = found ? `Claim: ${it.item}` : `You found: ${it.item}`;
    $("claimSub").textContent = found
      ? "Describe something only the owner would know. AI will assist the office in verifying ownership."
      : "Tell us where the item is now so the owner can be contacted.";
    $("cProofText").textContent = found ? "Proof of ownership" : "Where is the item now?";
    $("claimForm").reset();
    $("claimForm").classList.remove("was-validated");
    modal("claimModal")?.show();
  }

  if (b.dataset.action === "matches") {
    b.disabled = true;
    try {
      const res = await api(`/api/ai/matches/${encodeURIComponent(it.id)}`);
      showMatchesModal(it, res.matches || [], res.source);
    } catch (err) {
      showToast(err.message);
    } finally {
      b.disabled = false;
    }
  }

  if (b.dataset.action === "return") {
    try {
      if (backendOnline) {
        const res = await api(`/api/items/${encodeURIComponent(it.id)}/return`, { method: "PATCH" });
        items = items.map(x => (x.id === it.id ? res.item : x));
      } else {
        it.status = "returned";
      }
      saveLocal();
      renderAll();
      showToast("Marked as returned");
    } catch (err) {
      showToast(err.message);
    }
  }

  if (b.dataset.action === "delete") {
    ask(`Delete the report "${it.item}"?`, "Delete", async () => {
      try {
        if (backendOnline) {
          await api(`/api/items/${encodeURIComponent(it.id)}`, { method: "DELETE" });
        }
        items = items.filter(i => i.id !== it.id);
        saveLocal();
        renderAll();
        showToast("Report deleted");
      } catch (err) {
        showToast(err.message);
      }
    });
  }
});

$("claimForm").addEventListener("submit", async e => {
  e.preventDefault();
  const f = $("claimForm");
  if (!f.checkValidity()) {
    f.classList.add("was-validated");
    return;
  }

  const claimPayload = {
    name: $("cName").value.trim(),
    phone: $("cPhone").value.trim(),
    proof: $("cProof").value.trim()
  };

  const btn = $("claimSubmitBtn");
  btn.disabled = true;
  btn.textContent = "Verifying...";

  try {
    if (backendOnline) {
      const res = await api(`/api/items/${encodeURIComponent(claimId)}/claim`, {
        method: "POST",
        body: JSON.stringify(claimPayload)
      });
      items = items.map(x => (x.id === claimId ? res.item : x));
      saveLocal();
      renderAll();
      const verdict = res.item?.claimAnalysis?.verdict;
      showToast(verdict ? `Claim submitted — AI Verdict: ${verdict}` : "Claim submitted");
    } else {
      const it = find(claimId);
      if (it) {
        it.status = "claimed";
        it.claim = claimPayload;
        saveLocal();
        renderAll();
      }
      showToast("Claim submitted locally");
    }
    modal("claimModal")?.hide();
  } catch (err) {
    showToast(err.message);
  } finally {
    btn.disabled = false;
    btn.textContent = "Submit & Verify";
  }
});

/* ---------- AI Assistant Chat ---------- */
$("aiChatForm").addEventListener("submit", async e => {
  e.preventDefault();
  const q = $("aiChatInput").value.trim();
  if (!q) return;

  const ansBox = $("aiChatAnswer");
  const btn = $("aiChatBtn");
  btn.disabled = true;
  btn.textContent = "...";
  ansBox.hidden = false;
  ansBox.textContent = "Thinking...";

  try {
    if (!backendOnline) {
      ansBox.textContent = "Backend server is offline. Start `npm start` to enable the Campus AI Assistant.";
      return;
    }
    const res = await api("/api/ai/chat", {
      method: "POST",
      body: JSON.stringify({ question: q })
    });
    ansBox.textContent = res.answer;
  } catch (err) {
    ansBox.textContent = `Error: ${err.message}`;
  } finally {
    btn.disabled = false;
    btn.textContent = "Ask";
  }
});

/* ---------- clear everything ---------- */
$("clearAll").addEventListener("click", () => {
  if (!items.length) {
    showToast("There is nothing to clear");
    return;
  }
  ask("Delete ALL reports? This cannot be undone.", "Delete all", async () => {
    try {
      if (backendOnline) await api("/api/items", { method: "DELETE" });
      items = [];
      aiSearchResults = null;
      saveLocal();
      renderAll();
      showToast("All data cleared");
    } catch (err) {
      showToast(err.message);
    }
  });
});

/* ---------- bootstrap app ---------- */
async function init() {
  try {
    const [health, listData] = await Promise.all([
      api("/api/health"),
      api("/api/items")
    ]);
    backendOnline = true;
    items = listData.items || [];
    saveLocal();
    $("aiStatusPill").textContent = health.aiMode === "gemini"
      ? `✨ AI: ${health.model}`
      : "✨ AI: Smart Local Mode";
    $("aiStatusPill").title = health.aiMode === "gemini"
      ? "Connected to Google Gemini AI"
      : "Running local NLP matcher. Add GEMINI_API_KEY in .env for Gemini Vision & LLM.";
  } catch {
    backendOnline = false;
    items = loadLocal();
    $("aiStatusPill").textContent = "Offline (localStorage)";
  }
  renderAll();
}

init();
