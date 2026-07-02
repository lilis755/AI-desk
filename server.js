import { createServer } from "node:http";
import { readFile, writeFile, stat } from "node:fs/promises";
import { existsSync, mkdirSync, createReadStream } from "node:fs";
import { extname, join } from "node:path";
import { fileURLToPath } from "node:url";
import crypto from "node:crypto";
import { DatabaseSync } from "node:sqlite";

const __dirname = fileURLToPath(new URL(".", import.meta.url));
const HOST = process.env.HOST || "127.0.0.1";
const PORT = Number(process.env.PORT || 3317);
const ADMIN_EMAIL = process.env.ADMIN_EMAIL || "admin@example.com";
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || "admin123456";
const SESSION_SECRET = process.env.SESSION_SECRET || "dev-session-secret";
const DB_DIR = join(__dirname, "data");
const DB_PATH = join(DB_DIR, "tutorial-forge.sqlite");
const UPLOAD_DIR = join(DB_DIR, "uploads");
const MAX_UPLOAD_BYTES = 80 * 1024 * 1024;

const SITE_NAME = "AI 案头";
const SITE_NAME_EN = "AIDesk";
const SITE_TAGLINE = "放在案头的 AI 实践手册，常读常新。";

if (!existsSync(DB_DIR)) {
  mkdirSync(DB_DIR, { recursive: true });
}
if (!existsSync(UPLOAD_DIR)) {
  mkdirSync(UPLOAD_DIR, { recursive: true });
}

const db = new DatabaseSync(DB_PATH);
db.exec("PRAGMA foreign_keys = ON");

db.exec(`
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  email TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'admin',
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS sessions (
  id TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL,
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS tutorials (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  title TEXT NOT NULL,
  slug TEXT NOT NULL UNIQUE,
  summary TEXT NOT NULL,
  body TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'draft',
  published_at TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS tags (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL UNIQUE
);

CREATE TABLE IF NOT EXISTS tutorial_tags (
  tutorial_id INTEGER NOT NULL,
  tag_id INTEGER NOT NULL,
  PRIMARY KEY (tutorial_id, tag_id),
  FOREIGN KEY (tutorial_id) REFERENCES tutorials(id) ON DELETE CASCADE,
  FOREIGN KEY (tag_id) REFERENCES tags(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS comments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  tutorial_id INTEGER NOT NULL,
  visitor_name TEXT NOT NULL,
  body TEXT NOT NULL,
  admin_reply TEXT,
  status TEXT NOT NULL DEFAULT 'visible',
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  replied_at TEXT,
  FOREIGN KEY (tutorial_id) REFERENCES tutorials(id) ON DELETE CASCADE
);
`);

ensureBodyJsonColumn();
ensureCommentColumns();
migrateAdminRepliesToThreads();
migrateTutorialBlockIds();
seedAdmin();

const UPLOAD_TYPES = {
  png: { mime: "image/png", kind: "image" },
  jpg: { mime: "image/jpeg", kind: "image" },
  jpeg: { mime: "image/jpeg", kind: "image" },
  gif: { mime: "image/gif", kind: "image" },
  webp: { mime: "image/webp", kind: "image" },
  mp3: { mime: "audio/mpeg", kind: "audio" },
  wav: { mime: "audio/wav", kind: "audio" },
  m4a: { mime: "audio/mp4", kind: "audio" },
  aac: { mime: "audio/aac", kind: "audio" },
  ogg: { mime: "audio/ogg", kind: "audio" },
  mp4: { mime: "video/mp4", kind: "video" },
  webm: { mime: "video/webm", kind: "video" },
  mov: { mime: "video/quicktime", kind: "video" },
  ogv: { mime: "video/ogg", kind: "video" }
};

const mimeTypes = {
  ".css": "text/css; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".map": "application/json; charset=utf-8",
  ".png": "image/png",
  ".ico": "image/x-icon"
};

const LOGO_SVG = `<svg class="logo-mark" viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><circle cx="5" cy="12" r="2.1" fill="currentColor"/><circle cx="17.5" cy="5.5" r="2.1" fill="currentColor"/><circle cx="18.5" cy="18" r="2.1" fill="currentColor"/><path d="M6.9 10.8 15.6 6.3M7 13.1 16.5 17.3M17.8 7.6l.5 8.2" stroke="currentColor" stroke-width="1.4" fill="none" stroke-linecap="round"/></svg>`;

const HERO_NET_SVG = `<svg class="hero-net" viewBox="0 0 480 320" aria-hidden="true">
  <g fill="none" stroke="#2563EB" stroke-opacity="0.12" stroke-width="1.2">
    <path d="M40 250 L150 90 L300 150 L430 40"/>
    <path d="M150 90 L260 40 L300 150 L360 260"/>
    <path d="M260 40 L430 40 L360 260"/>
    <path d="M40 250 L200 285 L360 260"/>
  </g>
  <g fill="#2563EB">
    <circle cx="40" cy="250" r="4" fill-opacity="0.25"/>
    <circle cx="150" cy="90" r="5" fill-opacity="0.35"/>
    <circle cx="300" cy="150" r="4" fill-opacity="0.3"/>
    <circle cx="430" cy="40" r="5" fill-opacity="0.35"/>
    <circle cx="260" cy="40" r="3.4" fill-opacity="0.22"/>
    <circle cx="360" cy="260" r="4" fill-opacity="0.28"/>
    <circle cx="200" cy="285" r="3.4" fill-opacity="0.2"/>
  </g>
</svg>`;

function ensureBodyJsonColumn() {
  const columns = db.prepare("PRAGMA table_info(tutorials)").all();
  const hasBodyJson = columns.some((column) => column.name === "body_json");
  if (!hasBodyJson) {
    db.exec("ALTER TABLE tutorials ADD COLUMN body_json TEXT");
  }
}

function ensureCommentColumns() {
  const columns = db.prepare("PRAGMA table_info(comments)").all();
  const names = new Set(columns.map((column) => column.name));
  if (!names.has("selected_text")) db.exec("ALTER TABLE comments ADD COLUMN selected_text TEXT");
  if (!names.has("parent_id")) db.exec("ALTER TABLE comments ADD COLUMN parent_id INTEGER");
  if (!names.has("block_id")) db.exec("ALTER TABLE comments ADD COLUMN block_id TEXT");
  if (!names.has("is_admin")) db.exec("ALTER TABLE comments ADD COLUMN is_admin INTEGER NOT NULL DEFAULT 0");
}

function migrateAdminRepliesToThreads() {
  const pending = db
    .prepare("SELECT * FROM comments WHERE admin_reply IS NOT NULL AND admin_reply != ''")
    .all();
  for (const comment of pending) {
    db.prepare(
      "INSERT INTO comments (tutorial_id, visitor_name, body, status, created_at, parent_id, is_admin) VALUES (?, '作者', ?, 'visible', ?, ?, 1)"
    ).run(comment.tutorial_id, comment.admin_reply, comment.replied_at || comment.created_at, comment.id);
    db.prepare("UPDATE comments SET admin_reply = NULL WHERE id = ?").run(comment.id);
  }
}

/** 老文章保存于 blockId 机制之前，启动时补齐并落库，保证目录和评论锚点可用。 */
function migrateTutorialBlockIds() {
  const tutorials = db.prepare("SELECT id, body, body_json FROM tutorials").all();
  for (const tutorial of tutorials) {
    const doc = parseEditorJson(tutorial.body_json) || legacyTextToEditorJson(tutorial.body || "");
    const missing = (doc.content || []).some((node) => node && node.type !== "text" && !node.attrs?.blockId);
    if (!tutorial.body_json || missing) {
      ensureBlockIds(doc);
      db.prepare("UPDATE tutorials SET body_json = ? WHERE id = ?").run(JSON.stringify(doc), tutorial.id);
    }
  }
}

function seedAdmin() {
  const existing = db.prepare("SELECT id FROM users WHERE email = ?").get(ADMIN_EMAIL);
  if (!existing) {
    db.prepare("INSERT INTO users (email, password_hash, role) VALUES (?, ?, 'admin')").run(
      ADMIN_EMAIL,
      hashPassword(ADMIN_PASSWORD)
    );
  }
}

function hashPassword(password, salt = crypto.randomBytes(16).toString("hex")) {
  const hash = crypto.pbkdf2Sync(password, salt, 120000, 32, "sha256").toString("hex");
  return `pbkdf2$${salt}$${hash}`;
}

function verifyPassword(password, stored) {
  const [, salt, hash] = stored.split("$");
  const candidate = hashPassword(password, salt).split("$")[2];
  return crypto.timingSafeEqual(Buffer.from(candidate, "hex"), Buffer.from(hash, "hex"));
}

function signSessionId(id) {
  return crypto.createHmac("sha256", SESSION_SECRET).update(id).digest("hex");
}

function createSession(userId) {
  const id = crypto.randomBytes(32).toString("hex");
  const expiresAt = new Date(Date.now() + 1000 * 60 * 60 * 24 * 7).toISOString();
  db.prepare("INSERT INTO sessions (id, user_id, expires_at) VALUES (?, ?, ?)").run(id, userId, expiresAt);
  return `${id}.${signSessionId(id)}`;
}

function parseCookies(req) {
  const raw = req.headers.cookie || "";
  return Object.fromEntries(
    raw
      .split(";")
      .map((part) => part.trim().split("="))
      .filter(([key, value]) => key && value)
      .map(([key, value]) => [key, decodeURIComponent(value)])
  );
}

function getCurrentUser(req) {
  const token = parseCookies(req).tf_session;
  if (!token) return null;
  const [id, signature] = token.split(".");
  if (!id || signature !== signSessionId(id)) return null;
  const session = db
    .prepare(
      "SELECT users.id, users.email, users.role FROM sessions JOIN users ON users.id = sessions.user_id WHERE sessions.id = ? AND sessions.expires_at > CURRENT_TIMESTAMP"
    )
    .get(id);
  return session || null;
}

function clearExpiredSessions() {
  db.prepare("DELETE FROM sessions WHERE expires_at <= CURRENT_TIMESTAMP").run();
}

function send(res, status, body, headers = {}) {
  res.writeHead(status, {
    "Content-Type": "text/html; charset=utf-8",
    ...headers
  });
  res.end(body);
}

function json(res, status, payload, headers = {}) {
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    ...headers
  });
  res.end(JSON.stringify(payload));
}

function redirect(res, location, headers = {}) {
  res.writeHead(303, { Location: encodeURI(location), ...headers });
  res.end();
}

function notFound(res) {
  send(res, 404, renderLayout({ title: "页面不存在", body: "<section class=\"panel\"><h1>页面不存在</h1><p>没有找到这个页面。</p><a class=\"button\" href=\"/\">返回首页</a></section>" }));
}

async function parseBody(req) {
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  const raw = Buffer.concat(chunks).toString("utf8");
  const contentType = req.headers["content-type"] || "";
  if (contentType.includes("application/json")) {
    return raw ? JSON.parse(raw) : {};
  }
  const form = new URLSearchParams(raw);
  return Object.fromEntries(form.entries());
}

function cleanText(value, max = 10000) {
  return String(value || "").trim().slice(0, max);
}

function slugify(input) {
  const base = cleanText(input, 120)
    .toLowerCase()
    .replace(/[^a-z0-9\u4e00-\u9fa5]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return base || `tutorial-${Date.now()}`;
}

function uniqueSlug(title, currentId = null) {
  const base = slugify(title);
  let slug = base;
  let index = 2;
  while (true) {
    const row = db.prepare("SELECT id FROM tutorials WHERE slug = ?").get(slug);
    if (!row || row.id === Number(currentId)) return slug;
    slug = `${base}-${index++}`;
  }
}

function requireAdmin(req, res) {
  const user = getCurrentUser(req);
  if (!user) {
    // 不走 redirect()，避免 encodeURI 把已编码的 next 再编码一次
    res.writeHead(303, { Location: `/admin/login?next=${encodeURIComponent(req.url || "/admin")}` });
    res.end();
    return null;
  }
  return user;
}

function getTagsForTutorial(tutorialId) {
  return db
    .prepare(
      "SELECT tags.name FROM tags JOIN tutorial_tags ON tutorial_tags.tag_id = tags.id WHERE tutorial_tags.tutorial_id = ? ORDER BY tags.name"
    )
    .all(tutorialId)
    .map((tag) => tag.name);
}

function attachTags(tutorial) {
  return tutorial ? { ...tutorial, tags: getTagsForTutorial(tutorial.id) } : null;
}

function syncTags(tutorialId, rawTags) {
  const tags = cleanText(rawTags, 300)
    .split(",")
    .map((tag) => tag.trim())
    .filter(Boolean)
    .slice(0, 8);
  db.prepare("DELETE FROM tutorial_tags WHERE tutorial_id = ?").run(tutorialId);
  for (const tag of [...new Set(tags)]) {
    db.prepare("INSERT OR IGNORE INTO tags (name) VALUES (?)").run(tag);
    const row = db.prepare("SELECT id FROM tags WHERE name = ?").get(tag);
    db.prepare("INSERT OR IGNORE INTO tutorial_tags (tutorial_id, tag_id) VALUES (?, ?)").run(tutorialId, row.id);
  }
}

function getPublishedTutorials({ tag = "", query = "" } = {}) {
  const q = cleanText(query, 100);
  if (tag) {
    return db
      .prepare(
        `SELECT tutorials.* FROM tutorials
         JOIN tutorial_tags ON tutorial_tags.tutorial_id = tutorials.id
         JOIN tags ON tags.id = tutorial_tags.tag_id
         WHERE tutorials.status = 'published' AND tags.name = ?
         AND (? = '' OR tutorials.title LIKE ? OR tutorials.summary LIKE ? OR tutorials.body LIKE ?)
         ORDER BY tutorials.published_at DESC, tutorials.created_at DESC`
      )
      .all(tag, q, `%${q}%`, `%${q}%`, `%${q}%`)
      .map(attachTags);
  }
  return db
    .prepare(
      `SELECT * FROM tutorials
       WHERE status = 'published'
       AND (? = '' OR title LIKE ? OR summary LIKE ? OR body LIKE ?)
       ORDER BY published_at DESC, created_at DESC`
    )
    .all(q, `%${q}%`, `%${q}%`, `%${q}%`)
    .map(attachTags);
}

function getAllTags() {
  return db
    .prepare(
      `SELECT tags.name, COUNT(tutorial_tags.tutorial_id) AS count FROM tags
       JOIN tutorial_tags ON tutorial_tags.tag_id = tags.id
       JOIN tutorials ON tutorials.id = tutorial_tags.tutorial_id
       WHERE tutorials.status = 'published'
       GROUP BY tags.id
       ORDER BY tags.name`
    )
    .all();
}

function getCommentCounts() {
  const rows = db
    .prepare("SELECT tutorial_id, COUNT(*) AS n FROM comments WHERE status = 'visible' GROUP BY tutorial_id")
    .all();
  return new Map(rows.map((row) => [row.tutorial_id, row.n]));
}

function formatDate(value) {
  if (!value) return "未发布";
  return new Intl.DateTimeFormat("zh-CN", { dateStyle: "medium", timeStyle: "short" }).format(new Date(value));
}

function escapeHtml(value) {
  return String(value || "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll("\"", "&quot;")
    .replaceAll("'", "&#39;");
}

function escapeAttribute(value) {
  return escapeHtml(value).replaceAll("\n", "&#10;");
}

function parseEditorJson(value) {
  if (!value) return null;
  try {
    const parsed = JSON.parse(value);
    return parsed && parsed.type === "doc" ? parsed : null;
  } catch {
    return null;
  }
}

function legacyTextToEditorJson(value) {
  const lines = String(value || "").split(/\r?\n/);
  const content = [];
  let bulletItems = [];

  const flushBullets = () => {
    if (!bulletItems.length) return;
    content.push({
      type: "bulletList",
      content: bulletItems.map((text) => ({
        type: "listItem",
        content: [{ type: "paragraph", content: text ? [{ type: "text", text }] : [] }]
      }))
    });
    bulletItems = [];
  };

  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) {
      flushBullets();
      continue;
    }
    if (trimmed.startsWith("- ")) {
      bulletItems.push(trimmed.slice(2));
      continue;
    }
    flushBullets();
    if (trimmed.startsWith("### ")) {
      content.push({ type: "heading", attrs: { level: 3 }, content: [{ type: "text", text: trimmed.slice(4) }] });
    } else if (trimmed.startsWith("## ")) {
      content.push({ type: "heading", attrs: { level: 2 }, content: [{ type: "text", text: trimmed.slice(3) }] });
    } else if (trimmed.startsWith("# ")) {
      content.push({ type: "heading", attrs: { level: 1 }, content: [{ type: "text", text: trimmed.slice(2) }] });
    } else {
      content.push({ type: "paragraph", content: [{ type: "text", text: trimmed }] });
    }
  }
  flushBullets();
  return { type: "doc", content: content.length ? content : [{ type: "paragraph" }] };
}

function getEditorJsonForTutorial(tutorial) {
  return parseEditorJson(tutorial?.body_json) || legacyTextToEditorJson(tutorial?.body || "");
}

/**
 * 给顶层块节点分配稳定 blockId：已有 ID 保留，新块补发。
 * 评论锚点依赖这个 ID 在多次编辑之间保持不变。
 */
function ensureBlockIds(doc) {
  const used = new Set();
  for (const node of doc.content || []) {
    if (!node || node.type === "text") continue;
    node.attrs = node.attrs || {};
    let id = typeof node.attrs.blockId === "string" && /^[a-z0-9]{6,20}$/.test(node.attrs.blockId) ? node.attrs.blockId : "";
    if (!id || used.has(id)) id = crypto.randomBytes(5).toString("hex");
    node.attrs.blockId = id;
    used.add(id);
  }
  return doc;
}

function getDocBlockIds(doc) {
  return new Set((doc.content || []).map((node) => node?.attrs?.blockId).filter(Boolean));
}

function safeMediaSrc(src) {
  const value = String(src || "");
  if (value.startsWith("/uploads/") && /^[/a-zA-Z0-9._-]+$/.test(value)) return value;
  if (/^https?:\/\//i.test(value)) return value;
  return "";
}

function renderInlineContent(content = []) {
  return content.map((child) => renderJsonNode(child, false)).join("");
}

function renderTextNode(node) {
  let html = escapeHtml(node.text || "");
  for (const mark of node.marks || []) {
    if (mark.type === "bold") html = `<strong>${html}</strong>`;
    if (mark.type === "italic") html = `<em>${html}</em>`;
  }
  return html;
}

function renderJsonNode(node, topLevel = false) {
  if (!node || typeof node !== "object") return "";
  if (node.type === "text") return renderTextNode(node);
  if (node.type === "hardBreak") return "<br>";

  const idAttr = topLevel && node.attrs?.blockId ? ` data-block-id="${escapeAttribute(node.attrs.blockId)}"` : "";

  if (node.type === "image") {
    const src = safeMediaSrc(node.attrs?.src);
    if (!src) return "";
    const alt = escapeAttribute(node.attrs?.alt || "");
    return `<figure class="media-figure"${idAttr}><img src="${escapeAttribute(src)}" alt="${alt}" loading="lazy"></figure>`;
  }
  if (node.type === "audio") {
    const src = safeMediaSrc(node.attrs?.src);
    if (!src) return "";
    return `<div class="media-audio"${idAttr}><audio controls preload="metadata" src="${escapeAttribute(src)}"></audio></div>`;
  }
  if (node.type === "video") {
    const src = safeMediaSrc(node.attrs?.src);
    if (!src) return "";
    return `<div class="media-video"${idAttr}><video controls preload="metadata" playsinline src="${escapeAttribute(src)}"></video></div>`;
  }

  const children = renderInlineContent(node.content || []);
  if (node.type === "doc") return (node.content || []).map((child) => renderJsonNode(child, true)).join("");
  if (node.type === "paragraph") return `<p${idAttr}>${children || "<br>"}</p>`;
  if (node.type === "heading") {
    const level = [1, 2, 3].includes(node.attrs?.level) ? node.attrs.level : 2;
    return `<h${level}${idAttr}>${children}</h${level}>`;
  }
  if (node.type === "bulletList") return `<ul${idAttr}>${children}</ul>`;
  if (node.type === "orderedList") return `<ol${idAttr}>${children}</ol>`;
  if (node.type === "listItem") return `<li>${children}</li>`;
  if (node.type === "blockquote") return `<blockquote${idAttr}>${children}</blockquote>`;
  if (node.type === "codeBlock") {
    const language = cleanText(node.attrs?.language || "", 40);
    const code = (node.content || []).map((child) => child.text || "").join("");
    const label = language || "code";
    return `<div class="code-card"${idAttr}><div class="code-head"><span>${escapeHtml(label)}</span><button type="button" class="copy-code">复制</button></div><pre><code>${escapeHtml(code)}</code></pre></div>`;
  }
  return children;
}

function editorJsonToPlainText(doc) {
  const lines = [];
  const walk = (node) => {
    if (!node) return "";
    if (node.type === "text") return node.text || "";
    const text = (node.content || []).map(walk).join(node.type === "hardBreak" ? "\n" : "");
    if (["paragraph", "heading", "listItem", "blockquote", "codeBlock"].includes(node.type) && text.trim()) {
      lines.push(text.trim());
    }
    return text;
  };
  walk(doc);
  return lines.join("\n").slice(0, 30000);
}

function docHasMedia(doc) {
  return (doc.content || []).some((node) => ["image", "audio", "video"].includes(node?.type));
}

function readSubmittedEditorJson(body) {
  const parsed = parseEditorJson(body.bodyJson);
  if (parsed) return parsed;
  return legacyTextToEditorJson(body.body || "");
}

function renderArticleContent(tutorial) {
  return renderJsonNode(getEditorJsonForTutorial(tutorial), false);
}

function renderLayout({ title, body, user = null, extraScripts = "", wide = false }) {
  return `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="description" content="${escapeAttribute(SITE_TAGLINE)}">
  <title>${escapeHtml(title)} · ${SITE_NAME} ${SITE_NAME_EN}</title>
  <link rel="stylesheet" href="/public/styles.css">
  <script src="/public/app.js" defer></script>
  ${extraScripts}
</head>
<body>
  <header class="site-header">
    <a class="brand" href="/">${LOGO_SVG}<span class="brand-cn">${SITE_NAME}</span><span class="brand-en">${SITE_NAME_EN}</span></a>
    <nav>
      ${user ? `<a href="/admin">后台</a><form class="inline-form" method="post" action="/admin/logout"><button type="submit">退出</button></form>` : ""}
    </nav>
  </header>
  <main class="shell${wide ? " wide" : ""}">${body}</main>
  <footer class="site-footer">
    <div class="footer-brand">
      <span>${SITE_NAME} · ${SITE_NAME_EN}</span>
      <p>${SITE_TAGLINE}</p>
    </div>
    <span class="footer-meta">© ${new Date().getFullYear()} ${SITE_NAME_EN} · <a class="footer-admin" href="${user ? "/admin" : "/admin/login"}">管理</a></span>
  </footer>
</body>
</html>`;
}

function renderEntry(tutorial, commentCount) {
  return `<article class="entry">
    <a class="entry-title" href="/tutorials/${tutorial.slug}">${escapeHtml(tutorial.title)}</a>
    <p class="entry-summary">${escapeHtml(tutorial.summary)}</p>
    <div class="entry-meta">
      <span>${formatDate(tutorial.published_at)}</span>
      ${tutorial.tags.map((tag) => `<a class="entry-tag" href="/?tag=${encodeURIComponent(tag)}">${escapeHtml(tag)}</a>`).join("")}
      ${commentCount ? `<span>${commentCount} 条讨论</span>` : ""}
    </div>
  </article>`;
}

function renderHome(req, res) {
  const user = getCurrentUser(req);
  const url = new URL(req.url, `http://${req.headers.host}`);
  const selectedTag = cleanText(url.searchParams.get("tag") || "", 80);
  const query = cleanText(url.searchParams.get("q") || "", 100);
  const tutorials = getPublishedTutorials({ tag: selectedTag, query });
  const tags = getAllTags();
  const counts = getCommentCounts();
  const searchParams = query ? `&q=${encodeURIComponent(query)}` : "";
  const body = `
    <section class="hero">
      ${HERO_NET_SVG}
      <p class="eyebrow">AI DESK · 常读常新</p>
      <h1>把好用的 AI 教程<br>放在案头，常翻常新</h1>
      <p class="hero-sub">像书一样收藏，像工具书一样查阅。每篇教程都可以选中文字、发起讨论。</p>
      <form class="hero-search" method="get" action="/">
        ${selectedTag ? `<input type="hidden" name="tag" value="${escapeAttribute(selectedTag)}">` : ""}
        <input name="q" value="${escapeAttribute(query)}" placeholder="搜索教程、工具、关键词">
        <button class="button" type="submit">搜索</button>
        ${query ? `<a class="button quiet" href="${selectedTag ? `/?tag=${encodeURIComponent(selectedTag)}` : "/"}">清除</a>` : ""}
      </form>
    </section>
    <nav class="tag-row" aria-label="按标签筛选">
      <a class="tag ${selectedTag ? "" : "active"}" href="/${query ? `?q=${encodeURIComponent(query)}` : ""}">全部</a>
      ${tags
        .map(
          (tag) =>
            `<a class="tag ${selectedTag === tag.name ? "active" : ""}" href="/?tag=${encodeURIComponent(tag.name)}${searchParams}">${escapeHtml(tag.name)}<span>${tag.count}</span></a>`
        )
        .join("")}
    </nav>
    <section class="entry-list">
      <h2 class="list-title">${query ? `搜索：${escapeHtml(query)}` : selectedTag ? `标签：${escapeHtml(selectedTag)}` : "最新教程"}</h2>
      ${
        tutorials.length
          ? tutorials.map((tutorial) => renderEntry(tutorial, counts.get(tutorial.id) || 0)).join("")
          : `<div class="empty-state"><p>暂无匹配教程。</p><p class="muted">换一个关键词，或者<a class="text-link" href="/">查看全部</a>。</p></div>`
      }
    </section>`;
  send(res, 200, renderLayout({ title: "首页", body, user }));
}

function renderCommentItem(comment) {
  return `<div class="comment-item${comment.is_admin ? " is-admin" : ""}">
    <div class="comment-head">
      <strong>${escapeHtml(comment.visitor_name)}</strong>
      ${comment.is_admin ? '<span class="author-badge">作者</span>' : ""}
      <time>${formatDate(comment.created_at)}</time>
    </div>
    <p>${escapeHtml(comment.body)}</p>
  </div>`;
}

function countSubtree(id, childrenMap) {
  const kids = childrenMap.get(id) || [];
  return kids.reduce((sum, kid) => sum + 1 + countSubtree(kid.id, childrenMap), 0);
}

function renderReplyForm(tutorial, parentId) {
  return `<form class="form reply-form" method="post" action="/tutorials/${tutorial.slug}/comments" hidden>
      <input type="hidden" name="parentId" value="${parentId}">
      <input class="hp-field" type="text" name="website" tabindex="-1" autocomplete="off" aria-hidden="true">
      <input name="visitorName" maxlength="40" required placeholder="你的称呼">
      <textarea name="body" maxlength="1200" required rows="3" placeholder="回复这条评论"></textarea>
      <div class="form-actions"><button class="button" type="submit">发布回复</button></div>
    </form>`;
}

/** 一条评论及其嵌套回复：回复折叠在"展开回复"里，层层缩进。 */
function renderCommentNode(tutorial, comment, childrenMap, { quote = null } = {}) {
  const kids = childrenMap.get(comment.id) || [];
  const descendants = countSubtree(comment.id, childrenMap);
  return `<div class="comment-node" id="c-${comment.id}">
    ${quote ? `<blockquote class="thread-quote small">${escapeHtml(quote)}</blockquote>` : ""}
    ${renderCommentItem(comment)}
    <div class="node-actions">
      <button class="reply-toggle" type="button">回复</button>
      ${descendants ? `<button class="replies-toggle" type="button">展开 ${descendants} 条回复</button>` : ""}
    </div>
    ${renderReplyForm(tutorial, comment.id)}
    ${
      kids.length
        ? `<div class="comment-children" hidden>${kids
            .map((kid) => renderCommentNode(tutorial, kid, childrenMap))
            .join("")}</div>`
        : ""
    }
  </div>`;
}

/** 同一处内容（同一锚点）的全部讨论聚合在一个固定高度、内部滚动的盒子里。 */
function renderAnchorGroup(tutorial, groupRoots, childrenMap, docBlockIds) {
  const blockId = groupRoots[0]?.block_id || "";
  const orphaned = blockId && !docBlockIds.has(blockId);
  const total = groupRoots.reduce((sum, root) => sum + 1 + countSubtree(root.id, childrenMap), 0);
  const headQuote = blockId ? groupRoots.find((root) => root.selected_text)?.selected_text || "" : "";
  return `<section class="anchor-group" id="g-${escapeAttribute(blockId || "general")}" data-block-id="${escapeAttribute(blockId)}">
    <header class="group-head">
      ${
        blockId
          ? `<blockquote class="thread-quote">${escapeHtml(headQuote)}${
              orphaned ? '<span class="orphan-note">原文已修改</span>' : ""
            }</blockquote>`
          : '<span class="general-label">全文评论</span>'
      }
      <span class="group-count">${total} 条</span>
    </header>
    <div class="group-scroll">
      ${groupRoots.map((root) =>
          renderCommentNode(tutorial, root, childrenMap, {
            quote: root.selected_text && root.selected_text !== headQuote ? root.selected_text : null
          })
        ).join("")}
    </div>
  </section>`;
}

/** 整行加粗且没有句读的短段落，视作"标题样段落"收进目录。 */
function isHeadingLikeParagraph(node, text) {
  if (text.length < 2 || text.length > 30) return false;
  if (/[。！？；，.!?;,]/.test(text) || /[：:]$/.test(text)) return false;
  const inline = (node.content || []).filter((child) => child.type === "text" && (child.text || "").trim());
  return inline.length > 0 && inline.every((child) => (child.marks || []).some((mark) => mark.type === "bold"));
}

function buildTocItems(doc) {
  const items = [];
  for (const node of doc.content || []) {
    if (!node?.attrs?.blockId) continue;
    const text = (node.content || []).map((child) => child.text || "").join("").trim();
    if (!text) continue;
    if (node.type === "heading") {
      const level = [1, 2, 3, 4].includes(node.attrs?.level) ? node.attrs.level : 2;
      items.push({ level, text, blockId: node.attrs.blockId });
      continue;
    }
    // 兼容没用标题格式的文章："一、二、三、"编号行或整行加粗的短标题
    if (node.type === "paragraph" && (/^[一二三四五六七八九十百零]+、/.test(text) || isHeadingLikeParagraph(node, text))) {
      items.push({ level: 2, text, blockId: node.attrs.blockId });
    }
  }
  return items;
}

function renderTutorialDetail(req, res, slug) {
  const user = getCurrentUser(req);
  const tutorial = attachTags(
    db.prepare("SELECT * FROM tutorials WHERE slug = ? AND status = 'published'").get(slug)
  );
  if (!tutorial) return notFound(res);

  const rows = db
    .prepare("SELECT * FROM comments WHERE tutorial_id = ? AND status = 'visible' ORDER BY created_at ASC, id ASC")
    .all(tutorial.id);
  const roots = rows.filter((row) => !row.parent_id);
  const childrenMap = new Map();
  for (const row of rows) {
    if (!row.parent_id) continue;
    if (!childrenMap.has(row.parent_id)) childrenMap.set(row.parent_id, []);
    childrenMap.get(row.parent_id).push(row);
  }
  const doc = getEditorJsonForTutorial(tutorial);
  const docBlockIds = getDocBlockIds(doc);
  // 目录至少包含文章标题，正文里的 H1-H4 依次列出
  const tocItems = [{ level: 1, text: tutorial.title, blockId: "__top" }, ...buildTocItems(doc)];
  const total = rows.length;

  // 按锚点聚合：全文评论组排最前，其余按最早评论时间排序
  const groupsMap = new Map();
  groupsMap.set("", []); // 全文评论组始终存在
  for (const root of roots) {
    const key = root.block_id || "";
    if (!groupsMap.has(key)) groupsMap.set(key, []);
    groupsMap.get(key).push(root);
  }
  const threadsHtml = [...groupsMap.entries()]
    .sort((a, b) => (a[0] ? 1 : 0) - (b[0] ? 1 : 0))
    .map(([, groupRoots]) => renderAnchorGroup(tutorial, groupRoots, childrenMap, docBlockIds))
    .join("");

  const body = `
    <div class="article-layout">
    <aside class="toc-panel" data-toc hidden aria-label="目录大纲">
      <header class="panel-head">
        <strong>目录</strong>
        <button type="button" class="panel-close" data-toc-close aria-label="收起目录">◂</button>
      </header>
      <nav class="toc-list">
        ${tocItems
          .map(
            (item) =>
              `<a class="toc-item lvl-${item.level}" href="#" data-target-block="${escapeAttribute(item.blockId)}">${escapeHtml(item.text)}</a>`
          )
          .join("")}
      </nav>
    </aside>
    <div class="article-main">
      <article class="article-view">
        <a class="subtle-link back-home" href="/">← 返回首页</a>
        <div class="meta">
          <span>${formatDate(tutorial.published_at)}</span>
          ${tutorial.tags.map((tag) => `<a class="entry-tag" href="/?tag=${encodeURIComponent(tag)}">${escapeHtml(tag)}</a>`).join("")}
        </div>
        <h1>${escapeHtml(tutorial.title)}</h1>
        <p class="lead">${escapeHtml(tutorial.summary)}</p>
        <div class="article-content" data-commentable data-slug="${escapeAttribute(tutorial.slug)}">${renderArticleContent(tutorial)}</div>
      </article>
    </div>
    <aside class="discussion-panel" data-drawer hidden aria-label="词组讨论" id="comments">
      <header class="panel-head">
        <div class="panel-title"><strong>词组讨论</strong><span class="discussion-count">${total}</span></div>
        <button type="button" class="panel-close" data-drawer-close aria-label="关闭讨论">×</button>
      </header>
      <div class="drawer-body">
        <div class="thread-list">
          ${threadsHtml || '<p class="muted" style="padding:16px">还没有讨论。选中正文里的一句话点"评论这段"，做第一个发言的人。</p>'}
        </div>
      </div>
    </aside>
    </div>
    <button class="toc-fab" type="button" data-toc-open>目录<span class="fab-arrow">▸</span></button>
    <button class="discussion-fab" type="button" data-drawer-open>讨论<span>${total}</span></button>
    <button class="selection-comment-button" type="button" hidden>评论这段</button>
    <div class="selection-popover" data-selection-popover hidden>
      <p class="popover-quote" data-popover-quote></p>
      <form data-popover-form>
        <input type="hidden" name="blockId">
        <input type="hidden" name="selectedText">
        <input class="hp-field" type="text" name="website" tabindex="-1" autocomplete="off" aria-hidden="true">
        <input name="visitorName" maxlength="40" required placeholder="你的称呼">
        <textarea name="body" maxlength="1200" required rows="3" placeholder="针对这段内容说点什么…"></textarea>
        <div class="form-actions">
          <button type="button" class="button quiet" data-popover-cancel>取消</button>
          <button class="button" type="submit">发布评论</button>
        </div>
      </form>
    </div>`;
  send(res, 200, renderLayout({ title: tutorial.title, body, user, wide: true }));
}

function renderLogin(req, res, error = "") {
  const user = getCurrentUser(req);
  if (user) return redirect(res, "/admin");
  const url = new URL(req.url, `http://${req.headers.host}`);
  const rawNext = url.searchParams.get("next") || "";
  const next = rawNext.startsWith("/admin") ? rawNext : "";
  const body = `<section class="auth-panel">
    <p class="eyebrow">管理员入口</p>
    <h1>登录后台</h1>
    <p>访客没有登录入口。管理员用账号进入后台写教程和回复评论。</p>
    ${error ? `<p class="error">${escapeHtml(error)}</p>` : ""}
    <form class="form" method="post" action="/admin/login">
      ${next ? `<input type="hidden" name="next" value="${escapeAttribute(next)}">` : ""}
      <label>邮箱<input name="email" type="email" required autocomplete="username"></label>
      <label>密码<input name="password" type="password" required autocomplete="current-password"></label>
      <button class="button" type="submit">登录</button>
    </form>
  </section>`;
  send(res, 200, renderLayout({ title: "管理员登录", body }));
}

function renderAdmin(req, res) {
  const user = requireAdmin(req, res);
  if (!user) return;
  const tutorials = db.prepare("SELECT * FROM tutorials ORDER BY updated_at DESC").all().map(attachTags);
  const pendingComments = db
    .prepare(
      `SELECT comments.*, tutorials.title, tutorials.slug FROM comments
       JOIN tutorials ON tutorials.id = comments.tutorial_id
       WHERE comments.parent_id IS NULL AND comments.status = 'visible' AND comments.is_admin = 0
       AND NOT EXISTS (SELECT 1 FROM comments replies WHERE replies.parent_id = comments.id AND replies.is_admin = 1)
       ORDER BY comments.created_at DESC`
    )
    .all();
  const body = `
    <section class="admin-bar">
      <div>
        <p class="eyebrow">管理员后台</p>
        <h1>内容管理</h1>
        <p>当前账号：${escapeHtml(user.email)}</p>
      </div>
      <div class="actions">
        <a class="button" href="/admin/tutorials/new">新建教程</a>
        <a class="button secondary" href="/admin/comments">查看评论</a>
      </div>
    </section>
    <section class="metrics-line">
      <span>${tutorials.length} 篇教程</span>
      <span>${tutorials.filter((item) => item.status === "published").length} 篇已发布</span>
      <span>${pendingComments.length} 条待回复</span>
    </section>
    <section class="panel">
      <div class="section-head"><h2>教程列表</h2><a class="text-link" href="/admin/tutorials/new">新增</a></div>
      ${
        tutorials.length
          ? `<table><thead><tr><th>标题</th><th>状态</th><th>标签</th><th>更新时间</th><th></th></tr></thead><tbody>${tutorials
              .map(
                (tutorial) => `<tr>
                  <td>${escapeHtml(tutorial.title)}</td>
                  <td>${tutorial.status === "published" ? "已发布" : "草稿"}</td>
                  <td>${tutorial.tags.map(escapeHtml).join(", ") || "无"}</td>
                  <td>${formatDate(tutorial.updated_at)}</td>
                  <td><a class="text-link" href="/admin/tutorials/${tutorial.id}/edit">编辑</a></td>
                </tr>`
              )
              .join("")}</tbody></table>`
          : "<p class=\"muted\">还没有教程。</p>"
      }
    </section>
    <section class="panel">
      <div class="section-head"><h2>待回复讨论</h2><a class="text-link" href="/admin/comments">全部评论</a></div>
      ${
        pendingComments.length
          ? pendingComments
              .slice(0, 5)
              .map(
                (comment) => `<article class="comment">
                  <div class="comment-head"><strong>${escapeHtml(comment.visitor_name)}</strong><span>${escapeHtml(comment.title)}</span></div>
                  ${comment.selected_text ? `<blockquote class="thread-quote">${escapeHtml(comment.selected_text)}</blockquote>` : ""}
                  <p>${escapeHtml(comment.body)}</p>
                  <a class="text-link" href="/admin/comments#comment-${comment.id}">回复</a>
                </article>`
              )
              .join("")
          : "<p class=\"muted\">暂无待回复讨论。</p>"
      }
    </section>`;
  send(res, 200, renderLayout({ title: "后台", body, user }));
}

function renderTutorialForm(req, res, tutorial = null, error = "") {
  const user = requireAdmin(req, res);
  if (!user) return;
  const isEdit = Boolean(tutorial);
  const url = new URL(req.url, `http://${req.headers.host}`);
  const justSaved = url.searchParams.get("saved") === "1";
  const tags = tutorial ? getTagsForTutorial(tutorial.id).join(", ") : "";
  const editorJson = JSON.stringify(tutorial ? getEditorJsonForTutorial(tutorial) : legacyTextToEditorJson(""));
  const status = tutorial?.status === "published" ? "published" : "draft";
  const body = `<form class="editor-workspace" method="post" action="${isEdit ? `/admin/tutorials/${tutorial.id}/edit` : "/admin/tutorials/new"}">
    <header class="editor-topbar">
      <div class="topbar-left">
        <a class="icon-link" href="/admin">←</a>
        <div>
          <p class="eyebrow">教程编辑</p>
          <h1>${isEdit ? "编辑教程" : "新建教程"}</h1>
        </div>
      </div>
      <div class="topbar-actions">
        <span class="save-state" data-save-state>${justSaved ? "已保存" : "未保存"}</span>
        ${isEdit && tutorial.status === "published" ? `<a class="button quiet" href="/tutorials/${tutorial.slug}">预览</a>` : ""}
        <button class="button" type="submit">${isEdit ? "保存" : "创建"}</button>
      </div>
    </header>
    ${error ? `<p class="error">${escapeHtml(error)}</p>` : ""}
    <div class="editor-grid">
      <section class="doc-canvas">
        <input class="doc-title-input" name="title" maxlength="120" required value="${escapeAttribute(tutorial?.title || "")}" placeholder="输入教程标题">
        <textarea class="doc-summary-input" name="summary" maxlength="500" required rows="2" placeholder="写一句读者能快速理解的摘要">${escapeHtml(tutorial?.summary || "")}</textarea>
        <div class="editor-toolbar" role="toolbar" aria-label="正文格式">
          <button type="button" data-command="paragraph">正文</button>
          <button type="button" data-command="heading" data-level="1">H1</button>
          <button type="button" data-command="heading" data-level="2">H2</button>
          <button type="button" data-command="bulletList">列表</button>
          <button type="button" data-command="orderedList">编号</button>
          <button type="button" data-command="blockquote">引用</button>
          <button type="button" data-command="codeBlock">代码</button>
          <span class="toolbar-separator"></span>
          <button type="button" data-command="bold">B</button>
          <button type="button" data-command="italic">I</button>
          <span class="toolbar-separator"></span>
          <button type="button" data-upload="image">图片</button>
          <button type="button" data-upload="audio">音频</button>
          <button type="button" data-upload="video">视频</button>
          <span class="toolbar-separator"></span>
          <button type="button" data-command="undo">撤销</button>
          <button type="button" data-command="redo">重做</button>
        </div>
        <input type="file" hidden data-upload-input="image" accept="image/png,image/jpeg,image/gif,image/webp">
        <input type="file" hidden data-upload-input="audio" accept="audio/*,.mp3,.wav,.m4a,.aac,.ogg">
        <input type="file" hidden data-upload-input="video" accept="video/*,.mp4,.webm,.mov,.ogv">
        <div id="editor" class="article-content editor-surface"></div>
        <textarea class="legacy-fallback" name="body" maxlength="30000">${escapeHtml(tutorial?.body || "")}</textarea>
        <input type="hidden" id="bodyJson" name="bodyJson" value="${escapeAttribute(editorJson)}">
      </section>
      <aside class="settings-rail">
        <section class="settings-card">
          <h2>发布设置</h2>
          <label>状态
            <select name="status">
              <option value="draft" ${status !== "published" ? "selected" : ""}>草稿</option>
              <option value="published" ${status === "published" ? "selected" : ""}>发布</option>
            </select>
          </label>
          <label>标签
            <input name="tags" maxlength="300" value="${escapeAttribute(tags)}" placeholder="入门, 工具, 案例">
          </label>
        </section>
        <section class="settings-card">
          <h2>信息</h2>
          <dl class="info-list">
            <div><dt>更新时间</dt><dd>${tutorial ? formatDate(tutorial.updated_at) : "尚未创建"}</dd></div>
            <div><dt>发布时间</dt><dd>${tutorial ? formatDate(tutorial.published_at) : "尚未发布"}</dd></div>
          </dl>
        </section>
      </aside>
    </div>
  </form>`;
  send(
    res,
    200,
    renderLayout({
      title: isEdit ? "编辑教程" : "新建教程",
      body,
      user,
      extraScripts: '<script src="/public/editor.bundle.js" defer></script>'
    })
  );
}

function renderCommentsAdmin(req, res) {
  const user = requireAdmin(req, res);
  if (!user) return;
  const rows = db
    .prepare(
      `SELECT comments.*, tutorials.title, tutorials.slug FROM comments
       JOIN tutorials ON tutorials.id = comments.tutorial_id
       ORDER BY comments.created_at DESC, comments.id DESC`
    )
    .all();
  const roots = rows.filter((row) => !row.parent_id);
  const childrenMap = new Map();
  for (const row of rows) {
    if (!row.parent_id) continue;
    if (!childrenMap.has(row.parent_id)) childrenMap.set(row.parent_id, []);
    childrenMap.get(row.parent_id).push(row);
  }
  const collectDescendants = (id) => {
    const kids = (childrenMap.get(id) || []).slice().sort((a, b) => a.id - b.id);
    return kids.flatMap((kid) => [kid, ...collectDescendants(kid.id)]);
  };
  const body = `<section class="admin-bar">
    <div>
      <p class="eyebrow">评论管理</p>
      <h1>访客讨论与回复</h1>
    </div>
    <a class="button secondary" href="/admin">返回后台</a>
  </section>
  <section class="panel">
    ${
      roots.length
        ? roots
            .map((root) => {
              const children = collectDescendants(root.id);
              return `<article class="comment admin-comment${root.status === "hidden" ? " is-hidden" : ""}" id="comment-${root.id}">
                <div class="comment-head">
                  <strong>${escapeHtml(root.visitor_name)}</strong>
                  ${root.is_admin ? '<span class="author-badge">作者</span>' : ""}
                  ${root.status === "hidden" ? '<span class="hidden-badge">已隐藏</span>' : ""}
                  <span><a href="/tutorials/${root.slug}#c-${root.id}">${escapeHtml(root.title)}</a> · ${formatDate(root.created_at)}</span>
                </div>
                ${root.selected_text ? `<blockquote class="thread-quote">${escapeHtml(root.selected_text)}</blockquote>` : ""}
                <p>${escapeHtml(root.body)}</p>
                ${children.map(renderCommentItem).join("")}
                <div class="admin-comment-actions">
                  <form class="inline-form" method="post" action="/admin/comments/${root.id}/toggle">
                    <button class="text-link" type="submit">${root.status === "hidden" ? "恢复显示" : "隐藏该讨论"}</button>
                  </form>
                  <form class="inline-form" method="post" action="/admin/comments/${root.id}/delete" onsubmit="return confirm('确定彻底删除这条讨论及其全部回复吗？此操作不可恢复。')">
                    <button class="text-link danger-link" type="submit">删除</button>
                  </form>
                </div>
                <form class="form reply-form" method="post" action="/admin/comments/${root.id}/reply">
                  <textarea name="adminReply" maxlength="1200" rows="3" required placeholder="以作者身份回复"></textarea>
                  <div class="form-actions"><button class="button" type="submit">发布回复</button></div>
                </form>
              </article>`;
            })
            .join("")
        : "<p class=\"muted\">还没有访客评论。</p>"
    }
  </section>`;
  send(res, 200, renderLayout({ title: "评论管理", body, user }));
}

async function handleUpload(req, res) {
  const user = getCurrentUser(req);
  if (!user) return json(res, 401, { error: "未登录" });
  const url = new URL(req.url, `http://${req.headers.host}`);
  const original = cleanText(url.searchParams.get("filename"), 200);
  const ext = extname(original).toLowerCase().replace(".", "");
  const type = UPLOAD_TYPES[ext];
  if (!type) return json(res, 400, { error: "不支持的文件类型" });

  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > MAX_UPLOAD_BYTES) {
      return json(res, 413, { error: "文件超过 80MB 限制" });
    }
    chunks.push(chunk);
  }
  const buffer = Buffer.concat(chunks);
  if (!buffer.length) return json(res, 400, { error: "空文件" });

  const name = `${Date.now().toString(36)}-${crypto.randomBytes(4).toString("hex")}.${ext}`;
  await writeFile(join(UPLOAD_DIR, name), buffer);
  return json(res, 200, { url: `/uploads/${name}`, kind: type.kind });
}

async function serveUpload(req, res, pathname) {
  const filename = pathname.replace(/^\/uploads\//, "");
  if (!/^[a-zA-Z0-9._-]+$/.test(filename)) return notFound(res);
  const path = join(UPLOAD_DIR, filename);
  let info;
  try {
    info = await stat(path);
  } catch {
    return notFound(res);
  }
  const ext = extname(path).toLowerCase().replace(".", "");
  const mime = UPLOAD_TYPES[ext]?.mime || "application/octet-stream";
  const range = req.headers.range;

  // 音视频拖动进度条依赖 Range 请求（Safari 甚至强制要求）
  if (range) {
    const match = range.match(/bytes=(\d*)-(\d*)/);
    let start = match && match[1] ? Number(match[1]) : 0;
    let end = match && match[2] ? Number(match[2]) : info.size - 1;
    if (!Number.isFinite(start) || !Number.isFinite(end)) return notFound(res);
    end = Math.min(end, info.size - 1);
    if (start > end || start >= info.size) {
      res.writeHead(416, { "Content-Range": `bytes */${info.size}` });
      return res.end();
    }
    res.writeHead(206, {
      "Content-Type": mime,
      "Content-Range": `bytes ${start}-${end}/${info.size}`,
      "Content-Length": end - start + 1,
      "Accept-Ranges": "bytes",
      "Cache-Control": "public, max-age=31536000, immutable"
    });
    return createReadStream(path, { start, end }).pipe(res);
  }

  res.writeHead(200, {
    "Content-Type": mime,
    "Content-Length": info.size,
    "Accept-Ranges": "bytes",
    "Cache-Control": "public, max-age=31536000, immutable"
  });
  createReadStream(path).pipe(res);
}

async function handlePost(req, res, pathname) {
  if (pathname === "/admin/login") {
    const body = await parseBody(req);
    const email = cleanText(body.email, 200).toLowerCase();
    const password = cleanText(body.password, 200);
    const rawNext = cleanText(body.next, 300);
    const next = rawNext.startsWith("/admin") ? rawNext : "/admin";
    const user = db.prepare("SELECT * FROM users WHERE email = ? AND role = 'admin'").get(email);
    if (!user || !verifyPassword(password, user.password_hash)) {
      return renderLogin(req, res, "邮箱或密码不正确。");
    }
    clearExpiredSessions();
    const token = createSession(user.id);
    return redirect(res, next, {
      "Set-Cookie": `tf_session=${encodeURIComponent(token)}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${60 * 60 * 24 * 7}`
    });
  }

  if (pathname === "/admin/logout") {
    const token = parseCookies(req).tf_session;
    if (token) {
      const [id] = token.split(".");
      db.prepare("DELETE FROM sessions WHERE id = ?").run(id);
    }
    return redirect(res, "/", {
      "Set-Cookie": "tf_session=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0"
    });
  }

  if (pathname === "/admin/uploads") {
    return handleUpload(req, res);
  }

  const commentMatch = pathname.match(/^\/tutorials\/([^/]+)\/comments$/);
  if (commentMatch) {
    const slug = decodeURIComponent(commentMatch[1]);
    const tutorial = db.prepare("SELECT * FROM tutorials WHERE slug = ? AND status = 'published'").get(slug);
    if (!tutorial) return notFound(res);
    const body = await parseBody(req);
    const wantsJson = (req.headers["content-type"] || "").includes("application/json");
    const fallback = `/tutorials/${tutorial.slug}#comments`;

    // 蜜罐字段：正常用户看不到，被填写视为机器人，假装成功
    if (cleanText(body.website, 200)) {
      return wantsJson ? json(res, 200, { ok: true, redirect: fallback }) : redirect(res, fallback);
    }

    const user = getCurrentUser(req);
    const visitorName = user ? "作者" : cleanText(body.visitorName, 40);
    const commentBody = cleanText(body.body, 1200);
    if (!visitorName || !commentBody) {
      return wantsJson ? json(res, 400, { error: "称呼和内容都必须填写" }) : redirect(res, fallback);
    }

    let parentId = null;
    let blockId = null;
    let selectedText = null;
    const rawParentId = Number(body.parentId) || 0;
    if (rawParentId) {
      const parent = db
        .prepare("SELECT * FROM comments WHERE id = ? AND tutorial_id = ? AND status = 'visible'")
        .get(rawParentId, tutorial.id);
      if (!parent) {
        return wantsJson ? json(res, 400, { error: "回复的讨论不存在" }) : redirect(res, fallback);
      }
      parentId = parent.id;
    } else {
      blockId = cleanText(body.blockId, 40) || null;
      selectedText = cleanText(body.selectedText, 500) || null;
    }

    const result = db
      .prepare(
        "INSERT INTO comments (tutorial_id, visitor_name, body, selected_text, block_id, parent_id, is_admin) VALUES (?, ?, ?, ?, ?, ?, ?)"
      )
      .run(tutorial.id, visitorName, commentBody, selectedText, blockId, parentId, user ? 1 : 0);
    const id = result.lastInsertRowid;
    const redirectUrl = `/tutorials/${tutorial.slug}?c=${id}#c-${id}`;
    return wantsJson ? json(res, 200, { ok: true, id, redirect: redirectUrl }) : redirect(res, redirectUrl);
  }

  if (pathname === "/admin/tutorials/new") {
    const user = requireAdmin(req, res);
    if (!user) return;
    const body = await parseBody(req);
    const title = cleanText(body.title, 120);
    const summary = cleanText(body.summary, 500);
    const editorJson = ensureBlockIds(readSubmittedEditorJson(body));
    const bodyJson = JSON.stringify(editorJson);
    const tutorialBody = editorJsonToPlainText(editorJson);
    const status = body.status === "published" ? "published" : "draft";
    if (!title || !summary || (!tutorialBody && !docHasMedia(editorJson))) {
      return renderTutorialForm(req, res, null, "标题、摘要和正文都必须填写。");
    }
    const slug = uniqueSlug(title);
    const publishedAt = status === "published" ? new Date().toISOString() : null;
    const result = db
      .prepare(
        "INSERT INTO tutorials (title, slug, summary, body, body_json, status, published_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)"
      )
      .run(title, slug, summary, tutorialBody, bodyJson, status, publishedAt);
    syncTags(result.lastInsertRowid, body.tags);
    return redirect(res, `/admin/tutorials/${result.lastInsertRowid}/edit?saved=1`);
  }

  const editMatch = pathname.match(/^\/admin\/tutorials\/(\d+)\/edit$/);
  if (editMatch) {
    const user = requireAdmin(req, res);
    if (!user) return;
    const tutorial = db.prepare("SELECT * FROM tutorials WHERE id = ?").get(Number(editMatch[1]));
    if (!tutorial) return notFound(res);
    const body = await parseBody(req);
    const title = cleanText(body.title, 120);
    const summary = cleanText(body.summary, 500);
    const editorJson = ensureBlockIds(readSubmittedEditorJson(body));
    const bodyJson = JSON.stringify(editorJson);
    const tutorialBody = editorJsonToPlainText(editorJson);
    const status = body.status === "published" ? "published" : "draft";
    if (!title || !summary || (!tutorialBody && !docHasMedia(editorJson))) {
      return renderTutorialForm(req, res, tutorial, "标题、摘要和正文都必须填写。");
    }
    const slug = uniqueSlug(title, tutorial.id);
    const publishedAt =
      status === "published" ? tutorial.published_at || new Date().toISOString() : null;
    db.prepare(
      "UPDATE tutorials SET title = ?, slug = ?, summary = ?, body = ?, body_json = ?, status = ?, published_at = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?"
    ).run(title, slug, summary, tutorialBody, bodyJson, status, publishedAt, tutorial.id);
    syncTags(tutorial.id, body.tags);
    return redirect(res, `/admin/tutorials/${tutorial.id}/edit?saved=1`);
  }

  const replyMatch = pathname.match(/^\/admin\/comments\/(\d+)\/reply$/);
  if (replyMatch) {
    const user = requireAdmin(req, res);
    if (!user) return;
    const body = await parseBody(req);
    const adminReply = cleanText(body.adminReply, 1200);
    const target = db.prepare("SELECT * FROM comments WHERE id = ?").get(Number(replyMatch[1]));
    if (!target) return notFound(res);
    if (adminReply) {
      db.prepare(
        "INSERT INTO comments (tutorial_id, visitor_name, body, parent_id, is_admin) VALUES (?, '作者', ?, ?, 1)"
      ).run(target.tutorial_id, adminReply, target.id);
    }
    return redirect(res, `/admin/comments#comment-${target.parent_id || target.id}`);
  }

  const deleteMatch = pathname.match(/^\/admin\/comments\/(\d+)\/delete$/);
  if (deleteMatch) {
    const user = requireAdmin(req, res);
    if (!user) return;
    // 递归收集整棵回复树再删除
    const ids = [Number(deleteMatch[1])];
    for (let i = 0; i < ids.length; i++) {
      const kids = db.prepare("SELECT id FROM comments WHERE parent_id = ?").all(ids[i]);
      for (const kid of kids) ids.push(kid.id);
    }
    db.prepare(`DELETE FROM comments WHERE id IN (${ids.map(() => "?").join(",")})`).run(...ids);
    return redirect(res, "/admin/comments");
  }

  const toggleMatch = pathname.match(/^\/admin\/comments\/(\d+)\/toggle$/);
  if (toggleMatch) {
    const user = requireAdmin(req, res);
    if (!user) return;
    db.prepare(
      "UPDATE comments SET status = CASE WHEN status = 'hidden' THEN 'visible' ELSE 'hidden' END WHERE id = ?"
    ).run(Number(toggleMatch[1]));
    return redirect(res, `/admin/comments#comment-${toggleMatch[1]}`);
  }

  return notFound(res);
}

async function serveStatic(req, res, pathname) {
  const filename = pathname.replace(/^\/public\//, "");
  if (!/^[a-zA-Z0-9._-]+$/.test(filename)) return notFound(res);
  const path = join(__dirname, "public", filename);
  try {
    const file = await readFile(path);
    res.writeHead(200, { "Content-Type": mimeTypes[extname(path)] || "application/octet-stream" });
    res.end(file);
  } catch {
    notFound(res);
  }
}

const server = createServer(async (req, res) => {
  try {
    const url = new URL(req.url, `http://${req.headers.host}`);
    const pathname = decodeURIComponent(url.pathname);
    if (pathname.startsWith("/public/")) return serveStatic(req, res, pathname);
    if (pathname.startsWith("/uploads/")) return serveUpload(req, res, pathname);
    if (req.method === "POST") return handlePost(req, res, pathname);
    if (req.method !== "GET") return json(res, 405, { error: "Method not allowed" });

    if (pathname === "/") return renderHome(req, res);
    if (pathname === "/admin/login") return renderLogin(req, res);
    if (pathname === "/admin") return renderAdmin(req, res);
    if (pathname === "/admin/tutorials/new") return renderTutorialForm(req, res);
    if (pathname === "/admin/comments") return renderCommentsAdmin(req, res);

    const editMatch = pathname.match(/^\/admin\/tutorials\/(\d+)\/edit$/);
    if (editMatch) {
      const tutorial = db.prepare("SELECT * FROM tutorials WHERE id = ?").get(Number(editMatch[1]));
      if (!tutorial) return notFound(res);
      return renderTutorialForm(req, res, tutorial);
    }

    const tutorialMatch = pathname.match(/^\/tutorials\/([^/]+)$/);
    if (tutorialMatch) return renderTutorialDetail(req, res, decodeURIComponent(tutorialMatch[1]));

    notFound(res);
  } catch (error) {
    console.error(error);
    json(res, 500, { error: "Server error" });
  }
});

server.listen(PORT, HOST, () => {
  console.log(`${SITE_NAME_EN} running at http://${HOST}:${PORT}`);
  console.log(`Admin email: ${ADMIN_EMAIL}`);
  if (ADMIN_PASSWORD === "admin123456") {
    console.log("Default admin password: admin123456");
  }
});
