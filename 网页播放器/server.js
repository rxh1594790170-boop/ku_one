const http = require("http");
const fs = require("fs");
const path = require("path");
const os = require("os");
const { URL } = require("url");

const HOST = "0.0.0.0";
const PORT = Number(process.env.PORT || 8899);
const ROOT = __dirname;
const PUBLIC = path.join(ROOT, "public");

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".ico": "image/x-icon"
};

const interfaceCheckCache = new Map();
const INTERFACE_CHECK_TTL_MS = 10 * 60 * 1000;

function send(res, status, body, headers = {}) {
  const payload = typeof body === "string" || Buffer.isBuffer(body) ? body : JSON.stringify(body);
  res.writeHead(status, {
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Headers": "*",
    "Access-Control-Allow-Methods": "GET,POST,OPTIONS",
    ...headers
  });
  res.end(payload);
}

function sendJson(res, status, body) {
  send(res, status, body, { "Content-Type": "application/json; charset=utf-8" });
}

function svgPlaceholder(title = "") {
  const safeTitle = String(title || "无封面")
    .replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", "\"": "&quot;", "'": "&#39;" }[char]))
    .slice(0, 18);
  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="240" height="330" viewBox="0 0 240 330">
  <rect width="240" height="330" rx="12" fill="#22252b"/>
  <rect x="18" y="18" width="204" height="294" rx="10" fill="#15171c" stroke="#353941"/>
  <path d="M78 126h84a12 12 0 0 1 12 12v56a12 12 0 0 1-12 12H78a12 12 0 0 1-12-12v-56a12 12 0 0 1 12-12Zm18 56 18-22 16 17 12-14 28 31H86l10-12Z" fill="#3a3f48"/>
  <text x="120" y="236" text-anchor="middle" font-family="Arial, sans-serif" font-size="22" font-weight="700" fill="#aeb6c2">暂无封面</text>
  <text x="120" y="266" text-anchor="middle" font-family="Arial, sans-serif" font-size="16" fill="#7f8793">${safeTitle}</text>
</svg>`;
}

function detectImageContentType(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 12) return "";
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) return "image/jpeg";
  if (buffer.slice(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return "image/png";
  if (buffer.slice(0, 6).toString("ascii") === "GIF87a" || buffer.slice(0, 6).toString("ascii") === "GIF89a") return "image/gif";
  if (buffer.slice(0, 4).toString("ascii") === "RIFF" && buffer.slice(8, 12).toString("ascii") === "WEBP") return "image/webp";
  if (buffer.slice(0, 2).toString("ascii") === "BM") return "image/bmp";
  return "";
}

function decodeBody(buffer, contentType = "") {
  const lower = contentType.toLowerCase();
  const charset = lower.match(/charset=([^;\s]+)/)?.[1];
  const candidates = [charset, "utf-8", "gb18030", "gbk"].filter(Boolean);

  for (const name of candidates) {
    try {
      const text = new TextDecoder(name, { fatal: false }).decode(buffer);
      if (text && !text.includes("\uFFFD")) return text;
    } catch {
      // Try the next decoder.
    }
  }

  return buffer.toString("utf8");
}

async function fetchBuffer(url, reqHeaders = {}, timeoutMs = 20000) {
  const headers = {
    "User-Agent": "Mozilla/5.0 lan-video-player/1.0",
    Accept: "*/*",
    ...Object.fromEntries(
      Object.entries(reqHeaders || {}).filter(([key, value]) =>
        value !== undefined &&
        value !== null &&
        value !== "" &&
        !/^host$/i.test(key) &&
        !/^connection$/i.test(key)
      )
    )
  };

  if (reqHeaders.range) headers.Range = reqHeaders.range;
  if (reqHeaders.referer) headers.Referer = reqHeaders.referer;

  const response = await fetch(url, {
    headers,
    redirect: "follow",
    signal: AbortSignal.timeout(timeoutMs)
  });
  const arrayBuffer = await response.arrayBuffer();
  return {
    ok: response.ok,
    status: response.status,
    contentType: response.headers.get("content-type") || "",
    headers: response.headers,
    buffer: Buffer.from(arrayBuffer),
    finalUrl: response.url
  };
}

function extractJson(text) {
  const trimmed = text.replace(/^\uFEFF/, "").trim();
  const start = Math.min(
    ...["{", "["].map((char) => {
      const index = trimmed.indexOf(char);
      return index === -1 ? Number.POSITIVE_INFINITY : index;
    })
  );

  if (!Number.isFinite(start)) return null;
  try {
    return JSON.parse(trimmed.slice(start));
  } catch {
    return null;
  }
}

function looksLikeCmsUrl(url) {
  return /api\.php|provide\/vod|apijson|xml\.php|apple_m3u8/i.test(url);
}

function isSupportedCmsSite(site) {
  const type = Number(site.type ?? 1);
  const api = String(site.api || "");
  if (!/^https?:\/\//i.test(api)) return false;
  if (type === 0 || type === 1) return true;
  return looksLikeCmsUrl(api);
}

function parseLooseMap(text) {
  const map = {};
  for (const part of String(text || "").split(/\s*,\s*/)) {
    const index = part.indexOf(":");
    if (index > 0) {
      map[part.slice(0, index).trim()] = part.slice(index + 1).trim();
    }
  }
  return map;
}

function parseRuleExt(ext) {
  if (!ext) return {};
  if (typeof ext === "object") return ext;
  const text = String(ext).trim();
  if (!text) return {};

  if (/^https?:\/\//i.test(text)) {
    return { "分类url": text };
  }

  if (text.startsWith("{")) {
    try {
      return JSON.parse(text);
    } catch {
      return parseLooseMap(text);
    }
  }

  return parseLooseMap(text);
}

function htmlRuleHeaders(ext = {}) {
  const headers = {
    Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8"
  };
  const text = String(ext["请求头"] || ext.headers || "");
  if (/MOBILE_UA/i.test(text)) {
    headers["User-Agent"] = "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1";
  } else if (/PC_UA|Chrome/i.test(text)) {
    headers["User-Agent"] = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36";
  }

  for (const part of text.split(/[|&]/)) {
    const index = part.indexOf("$");
    if (index <= 0) continue;
    const key = part.slice(0, index).trim();
    const value = part.slice(index + 1).trim();
    if (!key || /User-Agent/i.test(key)) continue;
    headers[key] = value;
  }
  return headers;
}

function parseJsonLike(text) {
  const withoutComments = String(text || "")
    .replace(/^\uFEFF/, "")
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/(^|[^:])\/\/.*$/gm, "$1");
  try {
    return JSON.parse(withoutComments);
  } catch {
    return {};
  }
}

function parseJsStringProperty(text, key) {
  return String(text || "").match(new RegExp(`(?:^|[,{;\\s])${key}\\s*:\\s*(['"\`])([\\s\\S]*?)\\1`, "i"))?.[2] || "";
}

function parseDrpyJsRule(text) {
  const host = parseJsStringProperty(text, "host");
  const url = parseJsStringProperty(text, "url");
  const homeUrl = parseJsStringProperty(text, "homeUrl");
  const searchUrl = parseJsStringProperty(text, "searchUrl");
  const className = parseJsStringProperty(text, "class_name");
  const classUrl = parseJsStringProperty(text, "class_url");
  const title = parseJsStringProperty(text, "title");

  if (!host && !url && !homeUrl && !searchUrl && !className) return {};

  const ext = {};
  if (title) ext["站名"] = title;
  if (host) ext.host = host;
  if (homeUrl) ext.homeUrl = absolutize(host || "", homeUrl);
  if (url) ext["分类url"] = absolutize(host || "", url);
  if (searchUrl) ext["搜索url"] = absolutize(host || "", searchUrl);
  if (className) ext["分类"] = className;
  if (classUrl) ext["分类值"] = classUrl;
  return ext;
}

async function loadRuleExt(site) {
  let ext = parseRuleExt(site.ext);
  if (typeof site.ext === "string" && /^https?:\/\//i.test(site.ext.trim())) {
    try {
      const fetched = await fetchBuffer(site.ext.trim(), {}, 12000);
      const text = decodeBody(fetched.buffer, fetched.contentType);
      const loaded = parseJsonLike(text);
      const jsRule = Object.keys(loaded).length ? {} : parseDrpyJsRule(text);
      ext = Object.keys(loaded).length ? loaded : ext;
      if (Object.keys(jsRule).length) ext = jsRule;
    } catch {
      // Keep the lightweight URL rule if the external rule file is unavailable.
    }
  }

  if (ext.list?.url && !ext["分类url"]) ext["分类url"] = ext.list.url;
  if (ext.list?.["1"] && !ext["分类首页url"]) ext["分类首页url"] = ext.list["1"];
  if (ext.homeUrl && !ext["分类url"] && /\{cateId\}/.test(ext.homeUrl)) ext["分类url"] = ext.homeUrl;
  if (ext["主页url"] && !ext.homeUrl) ext.homeUrl = ext["主页url"];
  if (ext["首页"] && !ext.homeUrl) ext.homeUrl = ext["首页"];
  if (ext.homeUrl && !ext.host) {
    try {
      const url = new URL(ext.homeUrl);
      ext.host = `${url.protocol}//${url.host}`;
    } catch {
      // Keep going without a host; the rule may still contain absolute URLs.
    }
  }
  if (ext.host) {
    for (const key of ["分类url", "分类首页url", "搜索url", "homeUrl"]) {
      if (ext[key]) ext[key] = absolutize(ext.host, ext[key]);
    }
  }
  if (ext.search?.url && !ext["搜索url"]) ext["搜索url"] = ext.search.url;
  return ext;
}

function isHtmlRuleSite(site) {
  const api = String(site.api || "");
  const ext = parseRuleExt(site.ext);
  const hasRuleApi = /XBiu|XBPQ|xBPQ|XYQHiker/i.test(api);
  if (!hasRuleApi) return false;
  if (typeof site.ext === "string" && /^https?:\/\//i.test(site.ext.trim())) return true;
  return Boolean(ext["分类url"] || ext["搜索url"] || ext.homeUrl || ext.list?.url || ext.search?.url);
}

function absolutize(baseUrl, maybeUrl) {
  if (!maybeUrl) return maybeUrl;
  try {
    return new URL(maybeUrl, baseUrl).toString();
  } catch {
    return maybeUrl;
  }
}

function proxyUrl(target) {
  return `/proxy?url=${encodeURIComponent(target)}`;
}

function rewriteM3u8(text, sourceUrl) {
  return text
    .split(/\r?\n/)
    .map((line) => {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith("#")) {
        if (trimmed.startsWith("#EXT-X-KEY")) {
          return line.replace(/URI="([^"]+)"/, (_, keyUrl) => `URI="${proxyUrl(absolutize(sourceUrl, keyUrl))}"`);
        }
        return line;
      }

      return proxyUrl(absolutize(sourceUrl, trimmed));
    })
    .join("\n");
}

function parseLocalCandidates() {
  const file = [
    path.join(ROOT, "1.md"),
    path.join(ROOT, "..", "接口测试器", "1.md")
  ].find((candidate) => fs.existsSync(candidate));
  if (!file) return [];

  const text = fs.readFileSync(file, "utf8");
  const items = [];
  const lines = text.split(/\r?\n/);
  let name = "";

  for (const line of lines) {
    const nameMatch = line.match(/^\s*-\s+name:\s*["']?(.+?)["']?\s*$/);
    if (nameMatch) {
      name = nameMatch[1];
      continue;
    }

    const pathMatch = line.match(/^\s*path:\s*["']?(.+?)["']?\s*$/);
    if (pathMatch) {
      const url = pathMatch[1];
      if (/^https?:\/\//i.test(url)) {
        items.push({ name: name || url, url });
      }
    }
  }

  const seen = new Set();
  return items.filter((item) => {
    if (seen.has(item.url)) return false;
    seen.add(item.url);
    return true;
  });
}

function absolutizeConfigValue(baseUrl, value) {
  if (typeof value !== "string") return value;
  const text = value.trim();
  if (!text) return value;
  if (/^https?:\/\//i.test(text)) return text;
  if (/^(?:\.{1,2}\/|\/)/.test(text)) return absolutize(baseUrl, text);
  return value;
}

function normalizeSites(config, baseUrl = "") {
  const sites = Array.isArray(config?.sites) ? config.sites : [];
  return sites
    .filter((site) => site && site.api)
    .map((site) => {
      const normalizedSite = {
        ...site,
        api: absolutizeConfigValue(baseUrl, site.api),
        ext: absolutizeConfigValue(baseUrl, site.ext)
      };
      const htmlRule = isHtmlRuleSite(normalizedSite);
      const cmsSupported = isSupportedCmsSite(normalizedSite);
      const ext = parseRuleExt(normalizedSite.ext);
      const categories = normalizeCategoryItems(site.categories?.length ? site.categories : parseRuleCategories(ext));
      const filters = normalizeSiteFilters(normalizedSite, ext);
      return {
        key: site.key || site.name || site.api,
        name: site.name || site.key || site.api,
        type: site.type,
        api: normalizedSite.api,
        searchable: site.searchable !== 0,
        quickSearch: site.quickSearch !== 0,
        categories,
        filters,
        playerType: site.playerType,
        ext: normalizedSite.ext,
        adapter: cmsSupported ? "cms" : htmlRule ? "html-rule" : "",
        supported: cmsSupported || htmlRule,
        unsupportedReason: cmsSupported || htmlRule ? "" : "网页播放器暂不支持 csp/jar/js 插件站"
      };
    });
}

function parseRuleCategories(ext) {
  if (ext?.cateManual && typeof ext.cateManual === "object") {
    return Object.entries(ext.cateManual).map(([name, id]) => ({ type_name: name, type_id: String(id) }));
  }

  const names = String(ext["分类"] || "").split(/[&#]/).map((item) => item.trim()).filter(Boolean);
  const values = String(ext["分类值"] || "").split(/[&#]/).map((item) => item.trim()).filter(Boolean);
  return names.map((name, index) => {
    const nameParts = name.split("$");
    return {
      type_name: nameParts[0],
      type_id: nameParts[1] || values[index] || nameParts[0]
    };
  });
}

function normalizeCategoryItems(items) {
  if (!Array.isArray(items)) return [];
  return items.map((item) => {
    if (typeof item === "string") {
      return { type_id: item, type_name: item };
    }
    return {
      type_id: String(item.type_id ?? item.id ?? item.tid ?? item.value ?? item.v ?? item.key ?? item.type_name ?? item.name ?? ""),
      type_name: item.type_name ?? item.name ?? item.title ?? item.n ?? item.value ?? item.v ?? ""
    };
  }).filter((item) => item.type_id && item.type_name);
}

function normalizeSiteFilters(site, ext = {}) {
  const source = site.filter || ext.filter || {};
  if (!source || typeof source !== "object" || Array.isArray(source)) return {};

  const normalized = {};
  for (const [categoryId, filters] of Object.entries(source)) {
    if (!Array.isArray(filters)) continue;
    normalized[categoryId] = filters.map((filter) => ({
      key: String(filter.key || filter.id || filter.name || ""),
      name: filter.name || filter.key || "筛选",
      values: normalizeCategoryItems(filter.value || filter.values || filter.items || [])
    })).filter((filter) => filter.key && filter.values.length);
  }
  return normalized;
}

function normalizeWarehouses(config, baseUrl) {
  const urls = Array.isArray(config?.urls) ? config.urls : [];
  return urls
    .map((item) => ({
      name: item.name || item.url || item,
      url: absolutize(baseUrl, item.url || item)
    }))
    .filter((item) => /^https?:\/\//i.test(item.url));
}

function directCmsSite(url, config = null) {
  return {
    key: url,
    name: config?.name || config?.title || "当前 CMS 接口",
    type: /xml|at\/xml/i.test(url) ? 0 : 1,
    api: url,
    searchable: true,
    quickSearch: true,
    categories: normalizeCategoryItems(config?.class),
    supported: true,
    unsupportedReason: ""
  };
}

async function analyzeInterface(target, timeoutMs = 8000) {
  const fetched = await fetchBuffer(target, {}, timeoutMs);
  if (!fetched.ok) {
    return { ok: false, reason: `HTTP ${fetched.status}` };
  }

  const text = decodeBody(fetched.buffer, fetched.contentType);
  const config = extractJson(text);

  if (!config) {
    if (looksLikeCmsUrl(target) || /<\?xml|<rss|<list|<video/i.test(text)) {
      return { ok: true, kind: "cms", sites: 1, warehouses: 0 };
    }
    return { ok: false, reason: "不是可识别的 JSON/XML 接口" };
  }

  const warehouses = normalizeWarehouses(config, target);
  if (warehouses.length) {
    return { ok: true, kind: "warehouse", sites: 0, warehouses: warehouses.length };
  }

  const sites = normalizeSites(config, target);
  const supportedSites = sites.filter((site) => site.supported).length;
  if (supportedSites > 0) {
    return { ok: true, kind: "tvbox", sites: supportedSites, warehouses: 0 };
  }

  if (looksLikeCmsUrl(target) || Array.isArray(config.list) || Array.isArray(config.class)) {
    return { ok: true, kind: "cms", sites: 1, warehouses: 0 };
  }

  return { ok: false, reason: "没有网页可直连的 CMS 站点" };
}

async function checkInterface(item) {
  const cached = interfaceCheckCache.get(item.url);
  if (cached && cached.expires > Date.now()) {
    return cached.result;
  }

  let result;
  try {
    result = await analyzeInterface(item.url);
  } catch (error) {
    result = { ok: false, reason: error.message || "请求失败" };
  }

  interfaceCheckCache.set(item.url, {
    expires: Date.now() + INTERFACE_CHECK_TTL_MS,
    result
  });
  return result;
}

async function mapLimit(items, limit, worker) {
  const results = new Array(items.length);
  let cursor = 0;

  async function run() {
    while (cursor < items.length) {
      const index = cursor;
      cursor += 1;
      results[index] = await worker(items[index], index);
    }
  }

  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, run));
  return results;
}

async function handleInterfaces(reqUrl, res) {
  const items = parseLocalCandidates();
  if (reqUrl.searchParams.get("usable") !== "1") {
    return sendJson(res, 200, { items, total: items.length });
  }

  const checked = await mapLimit(items, 6, async (item) => {
    const result = await checkInterface(item);
    return result.ok ? { ...item, kind: result.kind, sites: result.sites, warehouses: result.warehouses } : null;
  });
  const usable = checked.filter(Boolean);
  sendJson(res, 200, {
    items: usable,
    total: items.length,
    hidden: items.length - usable.length
  });
}

function joinCmsUrl(base, params) {
  const url = new URL(base);
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== null && value !== "") {
      url.searchParams.set(key, value);
    }
  }
  return url.toString();
}

function normalizeVodList(payload) {
  const list = payload?.list || payload?.data?.list || payload?.data || [];
  if (!Array.isArray(list)) return [];
  return list.map((item) => ({
    id: item.vod_id ?? item.id ?? item.vodId,
    name: item.vod_name ?? item.name ?? item.title ?? "",
    pic: item.vod_pic ?? item.pic ?? item.cover ?? "",
    remarks: item.vod_remarks ?? item.remarks ?? item.note ?? "",
    year: item.vod_year ?? item.year ?? "",
    area: item.vod_area ?? item.area ?? "",
    typeId: String(item.type_id ?? item.tid ?? item.category_id ?? ""),
    type: item.type_name ?? item.type ?? "",
    class: item.vod_class ?? item.class ?? item.genre ?? ""
  })).filter((item) => item.id && item.name);
}

function normalizeJsonClasses(payload) {
  const classes = payload?.class || payload?.classes || payload?.type || [];
  return normalizeCategoryItems(classes);
}

function deriveClassesFromVodList(list) {
  const seen = new Set();
  const classes = [];
  for (const item of list || []) {
    const name = item.type || "";
    if (!name || seen.has(name)) continue;
    seen.add(name);
    classes.push({
      type_id: item.typeId || name,
      type_name: name
    });
  }
  return classes;
}

function jsonPageInfo(payload) {
  return {
    page: Number(payload?.page || payload?.data?.page || 1),
    pagecount: Number(payload?.pagecount || payload?.data?.pagecount || 0),
    total: Number(payload?.total || payload?.data?.total || 0)
  };
}

function textOf(xml, tag) {
  const match = xml.match(new RegExp(`<${tag}[^>]*>([\\s\\S]*?)<\\/${tag}>`, "i"));
  if (!match) return "";
  return match[1]
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .replace(/<[^>]+>/g, "")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, "\"")
    .replace(/&#39;/g, "'")
    .trim();
}

function normalizeXmlVodList(xml) {
  const videos = xml.match(/<video[\s\S]*?<\/video>/gi) || [];
  return videos.map((item) => ({
    id: textOf(item, "id") || textOf(item, "vod_id"),
    name: textOf(item, "name") || textOf(item, "vod_name"),
    pic: textOf(item, "pic") || textOf(item, "vod_pic"),
    remarks: textOf(item, "note") || textOf(item, "remarks") || textOf(item, "vod_remarks"),
    year: textOf(item, "year") || textOf(item, "vod_year"),
    area: textOf(item, "area") || textOf(item, "vod_area"),
    typeId: textOf(item, "tid") || textOf(item, "type_id"),
    type: textOf(item, "type") || textOf(item, "type_name"),
    class: textOf(item, "class") || textOf(item, "vod_class")
  })).filter((item) => item.id && item.name);
}

function normalizeXmlClasses(xml) {
  const classes = [];
  for (const match of xml.matchAll(/<ty\b([^>]*)>([\s\S]*?)<\/ty>/gi)) {
    const id = match[1].match(/\bid=["']?([^"'\s>]+)["']?/i)?.[1] || "";
    const name = stripHtml(match[2]);
    if (id && name) classes.push({ type_id: id, type_name: name });
  }
  return classes;
}

function xmlPageInfo(xml) {
  const attrs = xml.match(/<list\b([^>]*)>/i)?.[1] || "";
  const read = (name) => Number(attrs.match(new RegExp(`\\b${name}=["']?([^"'\\s>]+)["']?`, "i"))?.[1] || 0);
  return {
    page: read("page") || 1,
    pagecount: read("pagecount"),
    total: read("recordcount")
  };
}

function splitXmlPlayGroups(videoXml) {
  const groups = [];
  const dds = videoXml.match(/<dd\b[\s\S]*?<\/dd>/gi) || [];
  for (const [index, dd] of dds.entries()) {
    const flag = dd.match(/\bflag=["']([^"']+)["']/i)?.[1] || `线路 ${index + 1}`;
    const playText = textOf(dd, "dd") || dd.replace(/<[^>]+>/g, "").trim();
    const episodes = playText.split("#").map((part, episodeIndex) => {
      const sep = part.includes("$") ? "$" : part.includes("|") ? "|" : null;
      const title = sep ? part.split(sep)[0] : `第 ${episodeIndex + 1} 集`;
      const url = sep ? part.slice(part.indexOf(sep) + 1) : part;
      return { title: title || `第 ${episodeIndex + 1} 集`, url };
    }).filter((item) => item.url);
    if (episodes.length) groups.push({ name: flag, episodes });
  }
  return groups;
}

function stripHtml(value) {
  return String(value || "")
    .replace(/<script[\s\S]*?<\/script>/gi, "")
    .replace(/<style[\s\S]*?<\/style>/gi, "")
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, "\"")
    .replace(/&#39;/g, "'")
    .trim();
}

function textBetween(html, startPattern, endPattern) {
  const start = html.search(startPattern);
  if (start < 0) return "";
  const rest = html.slice(start);
  const end = rest.search(endPattern);
  return end > 0 ? rest.slice(0, end) : rest;
}

function parseHtmlPageInfo(html, pageUrl) {
  const title = stripHtml(
    html.match(/<h1\b[\s\S]*?<\/h1>/i)?.[0] ||
    html.match(/<title\b[^>]*>([\s\S]*?)<\/title>/i)?.[1] ||
    ""
  ).replace(/在线观看.*$|在线播放.*$|_.*$/g, "").trim();

  const description = attrOf(html.match(/<meta\b[^>]+name=["']description["'][^>]*>/i)?.[0] || "", "content");
  const posterScope = textBetween(html, /class=["'][^"']*(?:poster|pic|cover|stui-content__thumb|module-item-pic)[^"']*["']/i, /<\/(?:div|a)>/i) || html;
  const pic = imageOf(posterScope);

  return {
    name: title,
    pic: pic ? absolutize(pageUrl, pic) : "",
    content: stripHtml(description),
    director: stripHtml((html.match(/导演[:：]\s*([\s\S]{0,120}?)(?:<|主演|$)/i) || [])[1] || ""),
    actor: stripHtml((html.match(/主演[:：]\s*([\s\S]{0,180}?)(?:<|类型|$)/i) || [])[1] || ""),
    year: stripHtml((html.match(/年份[:：]\s*([\s\S]{0,40}?)(?:<|地区|$)/i) || [])[1] || ""),
    area: stripHtml((html.match(/地区[:：]\s*([\s\S]{0,40}?)(?:<|语言|$)/i) || [])[1] || "")
  };
}

function attrOf(html, attr) {
  return html.match(new RegExp(`${attr}\\s*=\\s*["']([^"']+)["']`, "i"))?.[1] || "";
}

function stripRuleDirectives(rule = "") {
  return String(rule || "").replace(/\[[^\]]+\]/g, "").trim();
}

function ruleReplacements(rule = "") {
  const text = String(rule || "");
  const match = text.match(/\[替换:([^\]]+)\]/);
  if (!match) return [];
  return match[1]
    .split(/&&|\|\|/)
    .map((item) => item.split(">>"))
    .filter((parts) => parts.length >= 2)
    .map(([from, to]) => ({ from, to: to === "空" ? "" : to }));
}

function applyRuleTransforms(value = "", rule = "") {
  let output = stripHtml(value);
  for (const item of ruleReplacements(rule)) {
    output = output.split(item.from).join(item.to);
  }
  return output.trim();
}

function extractByRule(source = "", rule = "") {
  const cleanRule = stripRuleDirectives(rule);
  if (!cleanRule) return "";
  if (!cleanRule.includes("&&")) return "";
  const [left, right = ""] = cleanRule.split("&&");
  const start = left ? source.indexOf(left) : 0;
  if (start < 0) return "";
  const from = start + left.length;
  const end = right ? source.indexOf(right, from) : source.length;
  if (end < 0 || end < from) return "";
  return applyRuleTransforms(source.slice(from, end), rule);
}

function extractBlocksByRule(source = "", rule = "") {
  const cleanRule = stripRuleDirectives(rule);
  if (!cleanRule || !cleanRule.includes("&&")) return [];
  const [left, right = ""] = cleanRule.split("&&");
  if (!left || !right) return [];
  const blocks = [];
  let cursor = 0;
  while (cursor < source.length && blocks.length < 80) {
    const start = source.indexOf(left, cursor);
    if (start < 0) break;
    const end = source.indexOf(right, start + left.length);
    if (end < 0) break;
    blocks.push(source.slice(start, end + right.length));
    cursor = end + right.length;
  }
  return blocks;
}

function cleanHtmlUrl(value = "") {
  return String(value || "")
    .replace(/\\\//g, "/")
    .replace(/&amp;/g, "&")
    .replace(/^url\((['"]?)(.*?)\1\)$/i, "$2")
    .trim();
}

function imageOf(html = "") {
  for (const attr of ["data-original", "data-src", "data-lazy", "data-url", "data-img", "data-cover", "data-background", "lay-src", "src", "poster"]) {
    const value = cleanHtmlUrl(attrOf(html, attr));
    if (value && !/^data:image/i.test(value)) return value;
  }

  const srcset = attrOf(html, "srcset");
  if (srcset) {
    const first = cleanHtmlUrl(srcset.split(",")[0]?.trim().split(/\s+/)[0]);
    if (first) return first;
  }

  const style = attrOf(html, "style");
  const background = style.match(/background(?:-image)?\s*:\s*url\((['"]?)(.*?)\1\)/i)?.[2];
  if (background) return cleanHtmlUrl(background);

  return "";
}

function metaOf(html = "") {
  const text = stripHtml(html);
  const year = (text.match(/\b(19\d{2}|20\d{2})\b/) || [])[1] || "";
  const remarks = stripHtml(
    html.match(/class=["'][^"']*(?:remarks|note|tag|score|module-item-note|pic-text|vodtag)[^"']*["'][^>]*>([\s\S]{0,80}?)<\/[^>]+>/i)?.[1] || ""
  );
  const type = stripHtml(
    html.match(/class=["'][^"']*(?:type|class|category|cat)[^"']*["'][^>]*>([\s\S]{0,80}?)<\/[^>]+>/i)?.[1] || ""
  );
  return { remarks, year, type };
}

function parseHtmlCategories(html = "", pageUrl = "") {
  const wanted = ["电影", "电视剧", "综艺", "动漫", "短剧"];
  const seen = new Set();
  const classes = [];
  for (const match of html.matchAll(/<a\b[\s\S]*?<\/a>/gi)) {
    const block = match[0];
    const name = stripHtml(block);
    if (!wanted.includes(name) || seen.has(name)) continue;
    const href = attrOf(block, "href");
    if (!href || /^javascript:|^#/i.test(href)) continue;
    seen.add(name);
    classes.push({ type_id: absolutize(pageUrl, href), type_name: name });
  }
  return classes;
}

function blockedHtmlReason(html = "") {
  const text = String(html || "");
  const title = stripHtml(text.match(/<title\b[^>]*>([\s\S]*?)<\/title>/i)?.[1] || "");
  if (/Cloudflare|522:|521:|520:|Connection timed out|Attention Required|Just a moment/i.test(text)) {
    return title || "网页被 Cloudflare 或源站防护拦截";
  }
  if (/Access Denied|Forbidden|验证|安全检查|人机/i.test(title)) {
    return title;
  }
  return "";
}

function makeRuleUrl(pattern, values, baseUrl = "") {
  let url = String(pattern || "").replace(/%7B/gi, "{").replace(/%7D/gi, "}");
  const firstBracket = url.match(/\[([^\]]+)\]/)?.[1];
  url = url.replace(/\[[^\]]+\]/g, "");
  for (const [key, value] of Object.entries(values)) {
    url = url.replaceAll(`{${key}}`, value).replaceAll(`fy${key}`, value);
  }
  url = url
    .replaceAll("{datePg}", values.catePg || values.page || "1")
    .replaceAll("fypage", values.page || "1")
    .replaceAll("fyclass", values.cateId || "")
    .replaceAll("fyfilter", "")
    .replaceAll("{wd}", encodeURIComponent(values.wd || ""))
    .replaceAll("**", encodeURIComponent(values.wd || ""));
  url = url.replace(/\{(area|class|year|by|lang|letter|sort)\}/g, (_, key) => values[key] || "");
  if (values.page === "1" && firstBracket) url = firstBracket;
  return absolutize(baseUrl, url);
}

function firstRuleValue(ext, keys = []) {
  for (const key of keys) {
    const value = key.split(".").reduce((obj, part) => obj?.[part], ext);
    if (value) return value;
  }
  return "";
}

function guessSearchUrl(ext, keyword) {
  const pattern = firstRuleValue(ext, ["搜索url", "搜索Url", "搜索URL", "searchUrl", "search.url"]);
  if (pattern) {
    return makeRuleUrl(pattern, { wd: keyword, page: "1", catePg: "1" });
  }
  const category = firstRuleValue(ext, ["分类url", "分类Url", "分类URL", "cateUrl", "list.url", "homeUrl"]) || ext.homeUrl || "";
  if (!category) return "";
  const base = new URL(makeRuleUrl(category, { cateId: "", catePg: "1", page: "1" }));
  const host = `${base.protocol}//${base.host}`;
  const encoded = encodeURIComponent(keyword);
  return `${host}/vodsearch/${encoded}----------1---.html`;
}

function parseHtmlList(html, pageUrl, ext = {}) {
  if (blockedHtmlReason(html)) return [];

  const ruleItems = parseHtmlListByRule(html, pageUrl, ext);
  if (ruleItems.length) return ruleItems;

  const items = [];
  const seen = new Set();
  const linkPrefix = ext["链接前缀"] || "";
  const linkSuffix = ext["链接后缀"] || "";
  let scope = html;
  const region = ext.list?.region || ext.region;
  if (Array.isArray(region) && region.length >= 2) {
    const start = scope.indexOf(region[0]);
    const end = start >= 0 ? scope.indexOf(region[1], start + region[0].length) : -1;
    if (start >= 0 && end > start) scope = scope.slice(start, end + region[1].length);
  }

  const preferred = Array.from(scope.matchAll(/<a\b(?=[^>]*(?:myui-vodlist__thumb|stui-vodlist__thumb|module-item-pic|module-poster-item|vodlist__thumb|lazyload))[\s\S]*?<\/a>/gi));
  const blocks = preferred.length ? preferred : Array.from(scope.matchAll(/<a\b[\s\S]*?<\/a>/gi));

  for (const match of blocks) {
    const block = match[0];
    const href = attrOf(block, "href");
    if (!href || /^javascript:|^#/i.test(href)) continue;
    const title = attrOf(block, "title") || attrOf(block, "alt") || stripHtml(block);
    if (!title || title.length < 2 || title.length > 80) continue;
    if (/^(首页|分类|留言|求片|播放记录|排行榜|更多|上一页|下一页|登录|注册)$/i.test(title)) continue;
    const absolute = absolutize(pageUrl, `${linkPrefix}${href}${linkSuffix}`);
    if (seen.has(absolute)) continue;
    seen.add(absolute);
    const near = scope.slice(Math.max(0, match.index - 800), Math.min(scope.length, match.index + block.length + 800));
    const img = imageOf(block) || imageOf(near);
    const meta = metaOf(`${block}${near}`);
    items.push({
      id: absolute,
      name: title,
      pic: img ? absolutize(pageUrl, img) : "",
      remarks: meta.remarks,
      year: meta.year,
      area: "",
      type: meta.type
    });
    if (items.length >= 60) break;
  }

  return items;
}

function parseHtmlListByRule(html, pageUrl, ext = {}) {
  const arrayRule = ext["搜索数组"] || ext["数组"] || ext.list?.array;
  const blocks = extractBlocksByRule(html, arrayRule);
  if (!blocks.length) return [];

  const titleRule = ext["搜索标题"] || ext["标题"] || ext.list?.title;
  const picRule = ext["搜索图片"] || ext["图片"] || ext.list?.pic;
  const linkRule = ext["搜索链接"] || ext["链接"] || ext["链接url"] || ext.list?.link;
  const noteRule = ext["搜索副标题"] || ext["副标题"] || ext["更新"] || ext.list?.remarks;
  const linkPrefix = ext["链接前缀"] || "";
  const linkSuffix = ext["链接后缀"] || "";
  const seen = new Set();
  const items = [];

  for (const block of blocks) {
    const title = extractByRule(block, titleRule) || attrOf(block, "title") || attrOf(block, "alt") || stripHtml(block);
    const href = extractByRule(block, linkRule) || attrOf(block, "href");
    if (!title || !href || /^javascript:|^#/i.test(href)) continue;
    const absolute = absolutize(pageUrl, `${linkPrefix}${href}${linkSuffix}`);
    if (seen.has(absolute)) continue;
    seen.add(absolute);

    const pic = extractByRule(block, picRule) || imageOf(block);
    const remarks = extractByRule(block, noteRule);
    const meta = metaOf(block);
    items.push({
      id: absolute,
      name: title,
      pic: pic ? absolutize(pageUrl, pic) : "",
      remarks: remarks || meta.remarks,
      year: meta.year,
      area: "",
      type: meta.type
    });
  }

  return items;
}

function findMediaUrls(html, pageUrl) {
  const urls = [];
  const seen = new Set();
  const add = (url) => {
    const clean = String(url || "").replace(/\\\//g, "/").replace(/&amp;/g, "&");
    if (!clean || seen.has(clean)) return;
    seen.add(clean);
    urls.push(absolutize(pageUrl, clean));
  };

  for (const match of html.matchAll(/https?:\\?\/\\?\/[^"'<>\\\s]+?\.(?:m3u8|mp4)(?:\?[^"'<>\\\s]*)?/gi)) {
    add(match[0]);
  }
  for (const match of html.matchAll(/["']([^"']+\.(?:m3u8|mp4)(?:\?[^"']*)?)["']/gi)) {
    add(match[1]);
  }
  for (const match of html.matchAll(/base64decode\(["']([A-Za-z0-9+/=_-]+)["']\)/gi)) {
    try {
      add(Buffer.from(match[1].replace(/-/g, "+").replace(/_/g, "/"), "base64").toString("utf8"));
    } catch {
      // Ignore malformed embedded values.
    }
  }
  return urls;
}

function parseHtmlDetail(html, pageUrl, ext = {}) {
  const media = findMediaUrls(html, pageUrl);
  if (media.length) {
    return [{ name: "播放", episodes: media.map((url, index) => ({ title: `线路 ${index + 1}`, url })) }];
  }

  const ruleGroups = parseHtmlDetailByRule(html, pageUrl, ext);
  if (ruleGroups.length) return ruleGroups;

  let scope = html;
  const region = ext.playlist?.region || ext["播放区域"];
  let scoped = false;
  if (Array.isArray(region) && region.length >= 2) {
    const start = scope.indexOf(region[0]);
    const end = start >= 0 ? scope.indexOf(region[1], start + region[0].length) : -1;
    if (start >= 0 && end > start) {
      scope = scope.slice(start, end + region[1].length);
      scoped = true;
    }
  }

  const episodes = [];
  const anchors = scope.match(/<a\b[\s\S]*?<\/a>/gi) || [];
  for (const block of anchors) {
    const href = attrOf(block, "href");
    if (!href || /^javascript:|^#/i.test(href)) continue;
    const title = stripHtml(block);
    if (!title || title.length > 40) continue;
    if (/域名|访问|首页|反馈/i.test(title)) continue;
    if (!scoped && !/第|集|播放|正片|HD|BD|TC|抢先|超清|高清|\d+/i.test(title)) continue;
    episodes.push({ title, url: absolutize(pageUrl, href) });
    if (episodes.length >= 200) break;
  }

  return episodes.length ? [{ name: "网页线路", episodes }] : [];
}

function parseHtmlDetailByRule(html, pageUrl, ext = {}) {
  const playArrayRule = ext["播放数组"] || ext.playlist?.array;
  const playBlocks = extractBlocksByRule(html, playArrayRule);
  if (!playBlocks.length) return [];

  const lineNames = [];
  const lineScope = extractByRule(html, ext["线路二次截取"] || "") || html;
  for (const block of extractBlocksByRule(lineScope, ext["线路数组"] || "")) {
    const name = extractByRule(block, ext["线路标题"] || "") || stripHtml(block);
    if (name) lineNames.push(name);
  }

  const groups = [];
  playBlocks.forEach((block, index) => {
    const episodes = [];
    for (const anchor of block.match(/<a\b[\s\S]*?<\/a>/gi) || []) {
      const href = attrOf(anchor, "href");
      if (!href || /^javascript:|^#/i.test(href)) continue;
      const title = stripHtml(anchor) || `第 ${episodes.length + 1} 集`;
      episodes.push({ title, url: absolutize(pageUrl, href) });
    }
    if (episodes.length) {
      groups.push({ name: lineNames[index] || `线路 ${index + 1}`, episodes });
    }
  });

  return groups;
}

async function handleHtmlRule(reqUrl, res) {
  const siteText = reqUrl.searchParams.get("site");
  if (!siteText) return sendJson(res, 400, { error: "Missing site" });

  const site = JSON.parse(Buffer.from(siteText, "base64url").toString("utf8"));
  const ext = await loadRuleExt(site);
  const action = reqUrl.searchParams.get("action") || "search";

  if (action === "detail") {
    const page = reqUrl.searchParams.get("ids") || "";
    const fetched = await fetchBuffer(page, htmlRuleHeaders(ext), 15000);
    const html = decodeBody(fetched.buffer, fetched.contentType);
    const blocked = blockedHtmlReason(html);
    if (blocked) {
      return sendJson(res, 200, {
        target: page,
        detail: {
          id: page,
          name: blocked,
          pic: "",
          remarks: "网页被防护或源站超时，无法解析播放列表",
          groups: []
        }
      });
    }
    return sendJson(res, 200, {
      target: page,
      detail: {
        ...parseHtmlPageInfo(html, fetched.finalUrl),
        id: page,
        remarks: "",
        groups: parseHtmlDetail(html, fetched.finalUrl, ext)
      }
    });
  }

  let target = "";
  const keyword = reqUrl.searchParams.get("wd") || "";
  if (action === "category" || !keyword) {
    const categories = site.categories?.length ? site.categories : parseRuleCategories(ext);
    const firstCategory = categories[0]?.type_id || "";
    const pg = reqUrl.searchParams.get("pg") || "1";
    const categoryHome = firstRuleValue(ext, ["分类首页url", "分类首页Url", "cateManualUrl", "list.1"]);
    const categoryUrl = firstRuleValue(ext, ["分类url", "分类Url", "分类URL", "cateUrl", "list.url", "homeUrl"]) || ext.homeUrl;
    const pattern = pg === "1" ? (categoryHome || categoryUrl) : categoryUrl;
    const selectedCategory = reqUrl.searchParams.get("t") || firstCategory;
    target = /^https?:\/\//i.test(selectedCategory) ? selectedCategory : makeRuleUrl(pattern, {
      cateId: selectedCategory,
      catePg: pg,
      page: pg,
      area: reqUrl.searchParams.get("area") || "",
      class: reqUrl.searchParams.get("class") || "",
      year: reqUrl.searchParams.get("year") || "",
      by: reqUrl.searchParams.get("by") || reqUrl.searchParams.get("sort") || "",
      lang: reqUrl.searchParams.get("lang") || "",
      letter: reqUrl.searchParams.get("letter") || ""
    });
  } else {
    target = guessSearchUrl(ext, keyword);
  }

  if (!target) return sendJson(res, 422, { error: "这个规则没有可用的分类或搜索地址。" });
  const fetched = await fetchBuffer(target, htmlRuleHeaders(ext), 15000);
  const html = decodeBody(fetched.buffer, fetched.contentType);
  const blocked = blockedHtmlReason(html);
  const configuredClasses = site.categories?.length ? site.categories : parseRuleCategories(ext);
  const htmlClasses = parseHtmlCategories(html, fetched.finalUrl);
  sendJson(res, 200, {
    target,
    list: blocked ? [] : parseHtmlList(html, fetched.finalUrl, ext),
    classes: configuredClasses.length ? configuredClasses : htmlClasses,
    page: Number(reqUrl.searchParams.get("pg") || 1),
    pagecount: 0,
    total: 0,
    warning: blocked ? `网页规则源无法访问：${blocked}` : "",
    raw: null
  });
}

function splitPlayGroups(detail) {
  const froms = String(detail.vod_play_from || detail.play_from || "默认").split("$$$");
  const urls = String(detail.vod_play_url || detail.play_url || "").split("$$$");
  return urls.map((group, index) => ({
    name: froms[index] || `线路 ${index + 1}`,
    episodes: group.split("#").map((part, episodeIndex) => {
      const sep = part.includes("$") ? "$" : part.includes("|") ? "|" : null;
      const title = sep ? part.split(sep)[0] : `第 ${episodeIndex + 1} 集`;
      const url = sep ? part.slice(part.indexOf(sep) + 1) : part;
      return { title: title || `第 ${episodeIndex + 1} 集`, url };
    }).filter((item) => item.url)
  })).filter((group) => group.episodes.length);
}

async function handleConfig(reqUrl, res) {
  const target = reqUrl.searchParams.get("url");
  if (!target) return sendJson(res, 400, { error: "Missing url" });

  const fetched = await fetchBuffer(target);
  const text = decodeBody(fetched.buffer, fetched.contentType);
  const config = extractJson(text);
  if (!config) {
    if (looksLikeCmsUrl(target) || /<\?xml|<rss|<list|<video/i.test(text)) {
      return sendJson(res, 200, {
        kind: "cms",
        name: target,
        raw: null,
        sites: [directCmsSite(target)]
      });
    }
    return sendJson(res, 422, { error: "这个地址不是 TVBox 配置、多仓或 CMS 采集接口。" });
  }

  const warehouses = normalizeWarehouses(config, target);
  const sites = normalizeSites(config, target);

  if (!sites.length && warehouses.length) {
    return sendJson(res, 200, {
      kind: "warehouse",
      name: config.name || target,
      raw: config,
      warehouses,
      sites: []
    });
  }

  if (!sites.length && (looksLikeCmsUrl(target) || Array.isArray(config.list) || Array.isArray(config.class))) {
    return sendJson(res, 200, {
      kind: "cms",
      name: config.name || target,
      raw: config,
      sites: [directCmsSite(target, config)]
    });
  }

  sendJson(res, 200, {
    kind: "tvbox",
    name: config.name || target,
    raw: config,
    warehouses,
    sites
  });
}

async function handleCms(reqUrl, res) {
  const base = reqUrl.searchParams.get("api");
  const action = reqUrl.searchParams.get("action") || "search";
  const siteType = Number(reqUrl.searchParams.get("type") || 1);
  if (!base) return sendJson(res, 400, { error: "Missing api" });

  const params = { ac: siteType === 0 ? "videolist" : "detail" };
  if (action === "search") {
    params.wd = reqUrl.searchParams.get("wd") || "";
    params.pg = reqUrl.searchParams.get("pg") || "1";
  }
  if (action === "category") {
    params.t = reqUrl.searchParams.get("t") || "";
    params.pg = reqUrl.searchParams.get("pg") || "1";
  }
  if (action === "detail") params.ids = reqUrl.searchParams.get("ids") || "";
  const year = reqUrl.searchParams.get("year") || "";
  if (year) params.year = year;
  for (const key of ["area", "class", "by", "sort", "lang", "letter"]) {
    const value = reqUrl.searchParams.get(key) || "";
    if (value) params[key] = value;
  }

  const target = joinCmsUrl(base, params);
  const fetched = await fetchBuffer(target);
  const text = decodeBody(fetched.buffer, fetched.contentType);
  const payload = extractJson(text);
  const isXml = !payload && /<video|<list|<rss|<\?xml/i.test(text);
  if (!payload && !isXml) return sendJson(res, 422, { error: "CMS 接口没有返回可解析的 JSON/XML。", target });

  if (action === "detail") {
    if (isXml) {
      const videoXml = (text.match(/<video[\s\S]*?<\/video>/i) || [""])[0];
      return sendJson(res, 200, {
        target,
        detail: {
          id: textOf(videoXml, "id"),
          name: textOf(videoXml, "name"),
          pic: textOf(videoXml, "pic"),
          remarks: textOf(videoXml, "note"),
          content: textOf(videoXml, "des"),
          director: textOf(videoXml, "director"),
          actor: textOf(videoXml, "actor"),
          year: textOf(videoXml, "year"),
          area: textOf(videoXml, "area"),
          groups: splitXmlPlayGroups(videoXml)
        }
      });
    }

    const detail = Array.isArray(payload.list) ? payload.list[0] : payload.data?.list?.[0] || payload.data?.[0] || {};
    return sendJson(res, 200, {
      target,
      detail: {
        id: detail.vod_id ?? detail.id,
        name: detail.vod_name ?? detail.name ?? "",
        pic: detail.vod_pic ?? detail.pic ?? "",
        remarks: detail.vod_remarks ?? "",
        content: String(detail.vod_content || detail.content || "").replace(/<[^>]+>/g, ""),
        director: detail.vod_director || "",
        actor: detail.vod_actor || "",
        year: detail.vod_year || "",
        area: detail.vod_area || "",
        groups: splitPlayGroups(detail)
      }
    });
  }

  const list = isXml ? normalizeXmlVodList(text) : normalizeVodList(payload);
  const explicitClasses = isXml ? normalizeXmlClasses(text) : normalizeJsonClasses(payload);
  const pageInfo = isXml ? xmlPageInfo(text) : jsonPageInfo(payload);
  sendJson(res, 200, {
    target,
    list,
    classes: explicitClasses.length ? explicitClasses : deriveClassesFromVodList(list),
    ...pageInfo,
    raw: payload || null
  });
}

async function handleProxy(req, reqUrl, res) {
  let target = reqUrl.searchParams.get("url");
  if (!target) return send(res, 400, "Missing url", { "Content-Type": "text/plain; charset=utf-8" });
  target = target.trim();
  if (target.startsWith("//")) target = `https:${target}`;
  const wantsImage = reqUrl.searchParams.get("as") === "image";
  if (wantsImage && target === "/missing-poster") {
    return send(res, 200, svgPlaceholder(reqUrl.searchParams.get("title") || ""), {
      "Content-Type": "image/svg+xml; charset=utf-8",
      "Cache-Control": "public, max-age=3600"
    });
  }

  const targetOrigin = (() => {
    try {
      return new URL(target).origin + "/";
    } catch {
      return "";
    }
  })();

  if (wantsImage) {
    const requestedReferer = reqUrl.searchParams.get("referer") || "";
    const referers = Array.from(new Set([requestedReferer, targetOrigin, ""].filter((item) => item !== undefined)));
    for (const referer of referers) {
      try {
        const fetchedImage = await fetchBuffer(target, { ...req.headers, referer });
        const detectedType = detectImageContentType(fetchedImage.buffer);
        const imageType = /^image\//i.test(fetchedImage.contentType) ? fetchedImage.contentType : detectedType;
        if (fetchedImage.ok && fetchedImage.buffer.length > 0 && imageType) {
          return send(res, fetchedImage.status, fetchedImage.buffer, {
            "Content-Type": imageType,
            "Cache-Control": "public, max-age=3600"
          });
        }
      } catch {
        // Try the next referer; image hosts often reject one header shape but accept another.
      }
    }

    return send(res, 200, svgPlaceholder(reqUrl.searchParams.get("title") || ""), {
      "Content-Type": "image/svg+xml; charset=utf-8",
      "Cache-Control": "public, max-age=3600"
    });
  }

  const proxyHeaders = {
    ...req.headers,
    referer: reqUrl.searchParams.get("referer") || targetOrigin
  };
  const fetched = await fetchBuffer(target, proxyHeaders);
  const contentType = fetched.contentType || "application/octet-stream";

  if (/mpegurl|m3u8/i.test(contentType) || /\.m3u8(\?|$)/i.test(target)) {
    const text = decodeBody(fetched.buffer, contentType);
    return send(res, fetched.status, rewriteM3u8(text, fetched.finalUrl), {
      "Content-Type": "application/vnd.apple.mpegurl; charset=utf-8",
      "Cache-Control": "no-store"
    });
  }

  if (/text\/html/i.test(contentType)) {
    const html = decodeBody(fetched.buffer, contentType);
    const media = findMediaUrls(html, fetched.finalUrl)[0];
    if (media) {
      reqUrl.searchParams.set("url", media);
      return await handleProxy(req, reqUrl, res);
    }
  }

  const headers = {
    "Content-Type": contentType,
    "Cache-Control": "public, max-age=120"
  };
  const contentRange = fetched.headers.get("content-range");
  if (contentRange) headers["Content-Range"] = contentRange;
  const acceptRanges = fetched.headers.get("accept-ranges");
  if (acceptRanges) headers["Accept-Ranges"] = acceptRanges;

  send(res, fetched.status, fetched.buffer, headers);
}

function serveStatic(reqUrl, res) {
  const pathname = decodeURIComponent(reqUrl.pathname === "/" ? "/index.html" : reqUrl.pathname);
  const file = path.normalize(path.join(PUBLIC, pathname));
  if (!file.startsWith(PUBLIC) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
    return send(res, 404, "Not found", { "Content-Type": "text/plain; charset=utf-8" });
  }

  const ext = path.extname(file).toLowerCase();
  send(res, 200, fs.readFileSync(file), { "Content-Type": MIME[ext] || "application/octet-stream" });
}

const server = http.createServer(async (req, res) => {
  if (req.method === "OPTIONS") return send(res, 204, "");

  try {
    const reqUrl = new URL(req.url, `http://${req.headers.host || "localhost"}`);
    if (reqUrl.pathname === "/api/interfaces") return await handleInterfaces(reqUrl, res);
    if (reqUrl.pathname === "/api/config") return await handleConfig(reqUrl, res);
    if (reqUrl.pathname === "/api/cms") return await handleCms(reqUrl, res);
    if (reqUrl.pathname === "/api/html-rule") return await handleHtmlRule(reqUrl, res);
    if (reqUrl.pathname === "/proxy") return await handleProxy(req, reqUrl, res);
    serveStatic(reqUrl, res);
  } catch (error) {
    sendJson(res, 500, { error: error.message || String(error) });
  }
});

server.listen(PORT, HOST, () => {
  const addresses = Object.values(os.networkInterfaces())
    .flat()
    .filter((item) => item && item.family === "IPv4" && !item.internal)
    .map((item) => item.address);

  console.log(`Local:   http://localhost:${PORT}`);
  for (const address of addresses) console.log(`LAN:     http://${address}:${PORT}`);
  console.log("Press Ctrl+C to stop.");
});

function shutdown() {
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 1000).unref();
}

process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
