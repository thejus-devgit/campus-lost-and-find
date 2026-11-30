const fs = require("fs");
const path = require("path");

const DATA_DIR = path.join(__dirname, "..", "data");
const DATA_FILE = path.join(DATA_DIR, "items.json");

function ensureStore() {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
  if (!fs.existsSync(DATA_FILE)) {
    fs.writeFileSync(DATA_FILE, "[]", "utf8");
  }
}

/**
 * Load all reported items from disk (newest first).
 */
function readItems() {
  ensureStore();
  try {
    const raw = fs.readFileSync(DATA_FILE, "utf8");
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

/**
 * Persist all items atomically using a temporary file.
 */
function writeItems(items) {
  ensureStore();
  const tmpFile = `${DATA_FILE}.tmp`;
  fs.writeFileSync(tmpFile, JSON.stringify(items, null, 2), "utf8");
  fs.renameSync(tmpFile, DATA_FILE);
}

function getAllItems() {
  return readItems();
}

function getItemById(id) {
  return readItems().find(item => item.id === id) || null;
}

function addItem(newItem) {
  const items = readItems();
  const updated = [newItem, ...items];
  writeItems(updated);
  return newItem;
}

function updateItem(id, updater) {
  const items = readItems();
  const idx = items.findIndex(item => item.id === id);
  if (idx === -1) return null;

  const updatedItem = typeof updater === "function"
    ? updater(items[idx])
    : { ...items[idx], ...updater };

  items[idx] = updatedItem;
  writeItems(items);
  return updatedItem;
}

function deleteItem(id) {
  const items = readItems();
  const filtered = items.filter(item => item.id !== id);
  if (filtered.length === items.length) return false;
  writeItems(filtered);
  return true;
}

function clearAllItems() {
  writeItems([]);
}

module.exports = {
  getAllItems,
  getItemById,
  addItem,
  updateItem,
  deleteItem,
  clearAllItems
};
