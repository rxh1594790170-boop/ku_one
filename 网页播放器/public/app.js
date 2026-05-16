const state = {
  interfaces: [],
  config: null,
  site: null,
  mode: "category",
  page: 1,
  pagecount: 0,
  lastKeyword: "",
  derivedCategory: "",
  knownCategories: [],
  knownTypes: [],
  allSearchSites: [],
  allSearchSitesKey: "",
  globalSearchRunning: false,
  currentUrl: "",
  hls: null
};

const el = {
  video: document.querySelector("#video"),
  status: document.querySelector("#status"),
  nowTitle: document.querySelector("#nowTitle"),
  interfaceSelect: document.querySelector("#interfaceSelect"),
  loadInterface: document.querySelector("#loadInterface"),
  customInterface: document.querySelector("#customInterface"),
  addInterface: document.querySelector("#addInterface"),
  siteSelect: document.querySelector("#siteSelect"),
  categoryRail: document.querySelector("#categoryRail"),
  categorySelect: document.querySelector("#categorySelect"),
  typeSelect: document.querySelector("#typeSelect"),
  extraFilters: document.querySelector("#extraFilters"),
  yearInput: document.querySelector("#yearInput"),
  prevPage: document.querySelector("#prevPage"),
  nextPage: document.querySelector("#nextPage"),
  pageInfo: document.querySelector("#pageInfo"),
  keyword: document.querySelector("#keyword"),
  search: document.querySelector("#search"),
  results: document.querySelector("#results"),
  episodes: document.querySelector("#episodes"),
  fullscreenButton: document.querySelector("#fullscreenButton"),
  copyLink: document.querySelector("#copyLink"),
  resultTemplate: document.querySelector("#resultTemplate")
};

function setStatus(text, isError = false) {
  el.status.textContent = text;
  el.status.style.color = isError ? "var(--danger)" : "var(--accent-2)";
}

async function api(path) {
  const response = await fetch(path);
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(payload.error || `请求失败 ${response.status}`);
  return payload;
}

function option(label, value) {
  const item = document.createElement("option");
  item.textContent = label;
  item.value = value;
  return item;
}

function setPageInfo(page = 1, pagecount = 0, total = 0) {
  state.page = Number(page) || 1;
  state.pagecount = Number(pagecount) || 0;
  const suffix = state.pagecount ? ` / ${state.pagecount}` : "";
  const totalText = total ? ` · ${total} 条` : "";
  el.pageInfo.textContent = `第 ${state.page}${suffix} 页${totalText}`;
  el.prevPage.disabled = state.page <= 1;
  el.nextPage.disabled = Boolean(state.pagecount && state.page >= state.pagecount);
}

function normalizeCategories(classes = []) {
  return classes
    .map((item) => ({
      id: typeof item === "string" ? item : String(item.type_id ?? item.id ?? item.value ?? item.v ?? item.key ?? ""),
      name: typeof item === "string" ? item : (item.type_name ?? item.name ?? item.n ?? item.title ?? "")
    }))
    .filter((item) => item.id && item.name);
}

function renderCategories() {
  const current = el.categorySelect.value;
  el.categorySelect.innerHTML = "";
  el.categorySelect.append(option("全部分类", ""));
  for (const item of state.knownCategories) {
    el.categorySelect.append(option(item.name, item.id));
  }
  if (state.knownCategories.some((item) => item.id === current)) {
    el.categorySelect.value = current;
  }
  renderCategoryRail();
  renderExtraFilters();
}

function broadCategoryOf(name = "") {
  const text = String(name || "").trim();
  if (/短剧|微剧|小剧场/.test(text)) return "短剧";
  if (/电视剧|连续剧|剧集|国产剧|港台剧|日韩剧|欧美剧|海外剧|台剧|日剧|韩剧|美剧|泰剧/.test(text)) return "电视剧";
  if (/综艺|真人秀|脱口秀|选秀/.test(text)) return "综艺";
  if (/动漫|动画|番剧|国漫|日漫|少儿/.test(text)) return "动漫";
  if (/电影|影片|影院|蓝光|动作片|喜剧片|爱情片|科幻片|恐怖片|剧情片|战争片|纪录片|记录片/.test(text)) return "电影";
  return "";
}

function categoryRank(label = "") {
  return ["电影", "电视剧", "综艺", "动漫", "短剧"].indexOf(label);
}

function featuredCategories() {
  const groups = new Map();
  for (const item of state.knownCategories) {
    const label = broadCategoryOf(item.name);
    if (!label || groups.has(label)) continue;
    groups.set(label, { label, id: item.id, name: item.name });
  }
  return Array.from(groups.values()).sort((a, b) => categoryRank(a.label) - categoryRank(b.label));
}

function renderCategoryRail() {
  if (!el.categoryRail) return;
  const items = featuredCategories();
  el.categoryRail.innerHTML = "";
  el.categoryRail.classList.toggle("hidden", items.length === 0);

  for (const item of items) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "category-pill";
    button.textContent = item.label;
    button.title = item.name === item.label ? item.label : `${item.label}：${item.name}`;
    button.classList.toggle("active", el.categorySelect.value === item.id);
    button.addEventListener("click", () => {
      el.categorySelect.value = item.id;
      state.lastKeyword = "";
      renderCategoryRail();
      renderExtraFilters();
      fetchList("category", 1).catch((error) => setStatus(error.message, true));
    });
    el.categoryRail.append(button);
  }
}

function setCategories(classes = []) {
  state.knownCategories = normalizeCategories(classes);
  renderCategories();
}

function mergeCategories(classes = []) {
  const merged = new Map(state.knownCategories.map((item) => [item.id, item]));
  for (const item of normalizeCategories(classes)) {
    if (!merged.has(item.id)) merged.set(item.id, item);
  }
  state.knownCategories = Array.from(merged.values());
  renderCategories();
}

function renderTypes() {
  const current = el.typeSelect.value;
  el.typeSelect.innerHTML = "";
  el.typeSelect.append(option("全部类型", ""));
  for (const type of state.knownTypes) {
    el.typeSelect.append(option(type, type));
  }
  if (state.knownTypes.includes(current)) {
    el.typeSelect.value = current;
  }
}

function isBroadCategoryName(value) {
  return /^(电影|电影片|电视剧|连续剧|剧集|国产剧|港台剧|日韩剧|欧美剧|海外剧|综艺|综艺片|动漫|动画|动画片|纪录片|纪录|短剧|体育|直播|新闻|少儿|音乐)$/.test(String(value || "").trim());
}

function isKnownCategoryName(value) {
  const text = String(value || "").trim();
  return state.knownCategories.some((item) => item.name === text || item.id === text);
}

function typesFromList(list = []) {
  return list
    .flatMap((item) => String(item.class || "").split(/[,，/、\s]+/))
    .map((item) => item.trim())
    .filter((item) => item && !isBroadCategoryName(item) && !isKnownCategoryName(item));
}

function setTypesFromList(list = []) {
  state.knownTypes = Array.from(new Set(typesFromList(list)));
  renderTypes();
}

function mergeTypesFromList(list = []) {
  const merged = new Set(state.knownTypes);
  for (const type of typesFromList(list)) merged.add(type);
  state.knownTypes = Array.from(merged);
  renderTypes();
}

function hasRealCategories() {
  return state.knownCategories.length > 0;
}

function deriveCategoriesFromList(list = []) {
  const classes = [];
  const seen = new Set();
  for (const item of list) {
    if (!item.type || seen.has(item.type)) continue;
    seen.add(item.type);
    classes.push({ id: item.typeId || item.type, name: item.type });
  }
  if (classes.length) mergeCategories(classes);
}


function filterTypeValues(category = "") {
  const filters = state.site?.filters || {};
  const groups = [filters[category], filters[""], filters["0"], filters.all].filter(Array.isArray);
  return groups.flatMap((group) => group.flatMap((filter) => {
    const key = String(filter.key || "").toLowerCase();
    const name = String(filter.name || "");
    if (!["class", "genre", "vod_class"].includes(key) && !/类型|题材|剧情|风格|genre|class/i.test(name)) {
      return [];
    }
    return (filter.values || [])
      .map((item) => item.type_name || item.name || item.n || item.value || item.type_id || item.v)
      .map((item) => String(item || "").trim())
      .filter((item) => item && !isBroadCategoryName(item) && !isKnownCategoryName(item));
  }));
}

function mergeTypesFromFilters(category = "") {
  const merged = new Set(state.knownTypes);
  for (const type of filterTypeValues(category)) merged.add(String(type));
  state.knownTypes = Array.from(merged);
  renderTypes();
}

function filtersForCurrentCategory() {
  const filters = state.site?.filters || {};
  const category = el.categorySelect.value;
  return filters[category] || filters[""] || filters["0"] || filters.all || [];
}

function renderExtraFilters() {
  if (!el.extraFilters) return;
  el.extraFilters.innerHTML = "";
  for (const filter of filtersForCurrentCategory()) {
    const select = document.createElement("select");
    select.dataset.filterKey = filter.key;
    select.title = filter.name;
    select.append(option(`全部${filter.name}`, ""));
    for (const item of filter.values || []) {
      select.append(option(item.type_name || item.name || item.n || item.value, item.type_id || item.v || item.value));
    }
    select.addEventListener("change", () => {
      state.lastKeyword = "";
      fetchList("category", 1).catch((error) => setStatus(error.message, true));
    });
    el.extraFilters.append(select);
  }
}

function showEmpty(target, text) {
  target.innerHTML = `<div class="empty">${text}</div>`;
}

function switchTab(name) {
  document.querySelectorAll(".tab").forEach((button) => {
    button.classList.toggle("active", button.dataset.tab === name);
  });
  el.results.classList.toggle("hidden", name !== "results");
  el.episodes.classList.toggle("hidden", name !== "episodes");
}

function addInterface(item) {
  if (!item.url || state.interfaces.some((entry) => entry.url === item.url)) return;
  state.interfaces.push(item);
  el.interfaceSelect.append(option(item.name || item.url, item.url));
}

function encodeSite(site) {
  const bytes = new TextEncoder().encode(JSON.stringify(site));
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
}

function siteApiPathFor(site, action, extra = {}) {
  if (site?.adapter === "html-rule") {
    const params = new URLSearchParams({ action, site: encodeSite(site), ...extra });
    return `/api/html-rule?${params.toString()}`;
  }

  const params = new URLSearchParams({ action, api: site.api, type: String(site.type ?? ""), ...extra });
  return `/api/cms?${params.toString()}`;
}

function siteApiPath(action, extra = {}) {
  return siteApiPathFor(state.site, action, extra);
}

function normalizeResourceUrl(url, base = "") {
  const raw = String(url || "").trim().replaceAll("&amp;", "&");
  if (!raw) return "";
  if (raw === "/missing-poster") return raw;
  const imageMatch = raw.match(/(?:https?:)?\/\/[^\s"'<>|]+?\.(?:jpe?g|png|webp|gif|bmp)(?:\?[^\s"'<>|]*)?/i);
  const splitMatch = raw
    .split(/[$\r\n\t]/)
    .map((item) => item.trim())
    .find((item) => /^(?:https?:)?\/\//i.test(item));
  const cleaned = (imageMatch?.[0] || splitMatch || raw).replace(/[;,，。]+$/, "");
  if (cleaned.startsWith("//")) return `https:${cleaned}`;
  try {
    return new URL(cleaned, base || state.site?.api || window.location.href).toString();
  } catch {
    return cleaned.replace(/\s/g, "%20");
  }
}

function proxyResource(url, referer = "", options = {}) {
  if (!url) return "";
  const base = referer || state.site?.api || window.location.href;
  const normalizedUrl = normalizeResourceUrl(url, base);
  const normalizedReferer = normalizeResourceUrl(base, window.location.href);
  const params = new URLSearchParams({ url: normalizedUrl });
  if (normalizedReferer) params.set("referer", normalizedReferer);
  if (options.as) params.set("as", options.as);
  if (options.title) params.set("title", options.title);
  return `/proxy?${params.toString()}`;
}

function posterUrl(item, referer = "") {
  if (!item?.pic) {
    return proxyResource("/missing-poster", "", { as: "image", title: item?.name || "" });
  }
  return proxyResource(item.pic, referer || item._referer || item._site?.api || state.site?.api || "", {
    as: "image",
    title: item.name || ""
  });
}

async function loadInterfaces() {
  setStatus("正在检测可用接口...");
  const data = await api("/api/interfaces?usable=1");
  data.items.forEach(addInterface);
  if (!state.interfaces.length) {
    showEmpty(el.results, "没有筛到网页播放器可用的接口，可以手动粘贴一个 CMS 或 TVBox 配置试试");
    setStatus("没有找到可用接口", true);
    return;
  }
  const hiddenText = data.hidden ? `，已隐藏 ${data.hidden} 个不可直连接口` : "";
  setStatus(`已筛出 ${data.items.length} 个可用接口${hiddenText}`);
}

async function mapLimit(items, limit, worker, onProgress = null) {
  const results = new Array(items.length);
  let cursor = 0;
  let done = 0;

  async function run() {
    while (cursor < items.length) {
      const index = cursor;
      cursor += 1;
      try {
        results[index] = await worker(items[index], index);
      } finally {
        done += 1;
        if (onProgress) onProgress(done, items.length);
      }
    }
  }

  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, run));
  return results;
}

function searchSiteKey(site) {
  return [site.adapter, site.api, site.ext || "", site.key || site.name || ""].join("|");
}

async function discoverAllSearchSites(force = false) {
  const key = state.interfaces.map((item) => item.url).join("\n");
  if (!force && state.allSearchSites.length && state.allSearchSitesKey === key) {
    return state.allSearchSites;
  }

  const discovered = [];
  const seen = new Set();
  const queue = [...state.interfaces];
  const queued = new Set(queue.map((item) => item.url));

  await mapLimit(queue, 4, async (item) => {
    try {
      const data = await api(`/api/config?url=${encodeURIComponent(item.url)}`);
      if (data.kind === "warehouse" && data.warehouses?.length) {
        for (const warehouse of data.warehouses) {
          if (!warehouse.url || queued.has(warehouse.url)) continue;
          queued.add(warehouse.url);
          addInterface(warehouse);
          queue.push(warehouse);
        }
        return;
      }

      for (const site of data.sites || []) {
        if (!site.supported || site.searchable === false) continue;
        const siteKey = searchSiteKey(site);
        if (seen.has(siteKey)) continue;
        seen.add(siteKey);
        discovered.push({ ...site, interfaceName: item.name || item.url });
      }
    } catch {
      // Some public interfaces are intermittent; global search should keep going.
    }
  }, (done, total) => {
    setStatus(`正在准备全局搜索源 ${done}/${total}`);
  });

  state.allSearchSites = discovered;
  state.allSearchSitesKey = state.interfaces.map((item) => item.url).join("\n");
  return discovered;
}

async function loadConfig(url) {
  if (!url) return;
  setStatus("正在载入接口...");
  el.loadInterface.disabled = true;
  el.siteSelect.innerHTML = "";
  setCategories([]);
  setTypesFromList([]);
  el.yearInput.value = "";
  setPageInfo(1, 0, 0);
  showEmpty(el.results, "接口载入中");
  showEmpty(el.episodes, "还没有选集");

  try {
    const data = await api(`/api/config?url=${encodeURIComponent(url)}`);
    state.config = data;
    if (data.kind === "warehouse" && data.warehouses?.length) {
      data.warehouses.forEach(addInterface);
      showEmpty(el.results, "这是多仓接口，已把里面的接口加入上方下拉框，请重新选择一个载入");
      setStatus(`多仓已展开 ${data.warehouses.length} 个接口`);
      return;
    }

    const sites = (data.sites || []).filter((site) => site.supported);
    sites.forEach((site, index) => {
      el.siteSelect.append(option(`${site.name}${site.adapter === "html-rule" ? " · 网页规则" : ""}`, String(index)));
    });
    if (!sites.length) {
      const total = data.sites?.length || 0;
      state.config.usableSites = [];
      state.site = null;
      el.siteSelect.append(option("全局搜索（全部接口）", ""));
      showEmpty(
        el.results,
        total
          ? "这个接口主要是 TVBox 插件站，不能单站浏览；可以直接输入片名进行全局搜索"
          : "没有识别到可单站浏览的资源站；可以直接输入片名进行全局搜索"
      );
      setStatus("可用全局搜索，单站分类浏览需要选择网页直连资源站");
      return;
    }

    state.config.usableSites = sites;
    el.siteSelect.value = "0";
    state.site = sites[0];
    setCategories(state.site.categories || []);
    showEmpty(el.results, "输入片名开始搜索");
    setStatus(`已载入 ${sites.length} 个资源站`);
    loadHomeListIfNeeded();
  } catch (error) {
    showEmpty(el.results, error.message);
    setStatus(error.message, true);
  } finally {
    el.loadInterface.disabled = false;
  }
}

function loadHomeListIfNeeded() {
  if (!state.site) return;
  fetchList("category", 1).catch(() => {
    showEmpty(el.results, "输入片名开始搜索");
    setStatus(`当前资源站：${state.site.name}，可输入片名搜索`);
  });
}

function listParams(page) {
  const params = { pg: String(page) };
  const category = el.categorySelect.value;
  const year = el.yearInput.value.trim();
  if (category) params.t = category;
  if (year) params.year = year;
  el.extraFilters?.querySelectorAll("select[data-filter-key]").forEach((select) => {
    if (select.value) params[select.dataset.filterKey] = select.value;
  });
  return params;
}

async function search() {
  const keyword = el.keyword.value.trim();
  if (!state.interfaces.length) return setStatus("没有可搜索的接口", true);
  if (!keyword) return el.keyword.focus();

  state.lastKeyword = keyword;
  setStatus(`正在全局搜索：${keyword}`);
  el.search.disabled = true;

  try {
    await globalSearch(1);
  } catch (error) {
    showEmpty(el.results, error.message);
    setStatus(error.message, true);
  } finally {
    el.search.disabled = false;
  }
}

async function globalSearch(page = 1) {
  if (state.globalSearchRunning) return;
  state.globalSearchRunning = true;
  state.mode = "global-search";
  state.page = Math.max(1, Number(page) || 1);
  switchTab("results");
  showEmpty(el.results, "全局搜索中");
  showEmpty(el.episodes, "还没有选集");
  setPageInfo(state.page, 0, 0);

  try {
    const sites = await discoverAllSearchSites();
    if (!sites.length) {
      showEmpty(el.results, "没有可搜索的网页资源站");
      setStatus("没有可搜索的网页资源站", true);
      return;
    }

    const keyword = state.lastKeyword;
    const rows = [];
    let okCount = 0;
    await mapLimit(sites, 8, async (site) => {
      const params = { wd: keyword, pg: String(state.page) };
      const data = await api(siteApiPathFor(site, "search", params));
      const list = Array.isArray(data.list) ? data.list : [];
      if (list.length) okCount += 1;
      for (const item of list.slice(0, 20)) {
        rows.push({
          ...item,
          _site: site,
          _siteName: site.name,
          _interfaceName: site.interfaceName,
          _referer: data.target || site.api
        });
      }
    }, (done, total) => {
      setStatus(`全局搜索中：${done}/${total} 个资源站，已找到 ${rows.length} 条`);
    });

    const deduped = dedupeSearchResults(rows);
    renderResults(deduped);
    state.pagecount = 0;
    setPageInfo(state.page, 0, deduped.length);
    el.nextPage.disabled = false;
    setStatus(`全局搜索完成：${okCount}/${sites.length} 个资源站有结果，共 ${deduped.length} 条`);
  } finally {
    state.globalSearchRunning = false;
  }
}

function dedupeSearchResults(list = []) {
  const seen = new Set();
  const output = [];
  for (const item of list) {
    const key = `${String(item.name || "").trim()}|${item.year || ""}|${item._siteName || ""}`;
    if (seen.has(key)) continue;
    seen.add(key);
    output.push(item);
  }
  return output;
}

async function fetchList(mode, page = 1) {
  if (!state.site) return;
  state.mode = mode;
  state.page = Math.max(1, Number(page) || 1);
  showEmpty(el.results, mode === "search" ? "搜索中" : "正在载入列表");
  switchTab("results");

  const params = mode === "search" ? { pg: String(state.page) } : listParams(state.page);
  if (mode === "search") params.wd = state.lastKeyword;

  if (mode !== "search") {
    mergeTypesFromFilters(el.categorySelect.value);
  }

  const data = await api(siteApiPath(mode, params));
  if (data.classes?.length) mergeCategories(data.classes);
  deriveCategoriesFromList(data.list);
  if (mode !== "search") {
    mergeTypesFromFilters(el.categorySelect.value);
    mergeTypesFromList(data.list);
  }

  const selectedType = mode === "search" ? "" : el.typeSelect.value;
  const displayList = data.list.filter((item) => {
    if (selectedType && !typesFromList([item]).includes(selectedType)) return false;
    return true;
  });
  renderResults(displayList, data.target);
  setPageInfo(data.page || state.page, data.pagecount || 0, data.total || 0);
  const label = mode === "search" ? `找到 ${displayList.length} 条结果` : `已显示 ${displayList.length} 条内容`;
  setStatus(data.warning || `当前资源站：${state.site.name}，${label}`, Boolean(data.warning));
}

function renderResults(list, referer = "") {
  el.results.innerHTML = "";
  if (!list.length) return showEmpty(el.results, "没有搜到结果，换个资源站或关键词试试");

  for (const item of list) {
    const node = el.resultTemplate.content.firstElementChild.cloneNode(true);
    const img = node.querySelector("img");
    img.src = posterUrl(item, referer);
    img.alt = item.name;
    img.loading = "lazy";
    img.onerror = () => {
      img.src = proxyResource("/missing-poster", "", { as: "image", title: item.name || "" });
      img.classList.add("broken");
    };
    node.querySelector("strong").textContent = item.name;
    node.querySelector("small").textContent = [
      item._siteName ? `来源：${item._siteName}` : "",
      item.remarks,
      item.year,
      item.area,
      item.type,
      item.class
    ].filter(Boolean).join(" · ");
    node.addEventListener("click", () => loadDetail(item));
    el.results.append(node);
  }
}

async function loadDetail(item) {
  setStatus(`正在读取：${item.name}`);
  showEmpty(el.episodes, "详情载入中");
  switchTab("episodes");

  try {
    const site = item._site || state.site;
    const data = await api(siteApiPathFor(site, "detail", { ids: item.id }));
    const detail = {
      ...data.detail,
      name: data.detail.name || item.name,
      pic: data.detail.pic || item.pic,
      remarks: data.detail.remarks || item.remarks,
      year: data.detail.year || item.year,
      area: data.detail.area || item.area,
      type: data.detail.type || item.type
    };
    renderEpisodes(detail, item._referer || site?.api || "");
    el.nowTitle.textContent = detail.name || item.name;
    setStatus(item._siteName ? `来源：${item._siteName}，选一集开始播放` : "选一集开始播放");
  } catch (error) {
    showEmpty(el.episodes, error.message);
    setStatus(error.message, true);
  }
}

function renderDetailCard(detail, referer = "") {
  const card = document.createElement("section");
  card.className = "detail-card";

  const img = document.createElement("img");
  img.alt = detail.name || "";
  img.src = posterUrl(detail, referer);
  img.onerror = () => {
    img.src = proxyResource("/missing-poster", "", { as: "image", title: detail.name || "" });
    img.classList.add("broken");
  };

  const body = document.createElement("div");
  const title = document.createElement("h2");
  title.textContent = detail.name || "未命名";

  const meta = document.createElement("p");
  meta.className = "meta";
  meta.textContent = [detail.remarks, detail.year, detail.area, detail.type].filter(Boolean).join(" · ");

  const people = document.createElement("p");
  people.className = "people";
  people.textContent = [
    detail.director ? `导演：${detail.director}` : "",
    detail.actor ? `主演：${detail.actor}` : ""
  ].filter(Boolean).join("  ");

  const desc = document.createElement("p");
  desc.className = "desc";
  desc.textContent = detail.content || "暂无简介";

  body.append(title, meta, people, desc);
  card.append(img, body);
  return card;
}

function renderEpisodes(detail, referer = "") {
  el.episodes.innerHTML = "";
  el.episodes.append(renderDetailCard(detail, referer));

  if (!detail.groups?.length) {
    const empty = document.createElement("div");
    empty.className = "empty";
    empty.textContent = "没有解析到播放列表";
    el.episodes.append(empty);
    return;
  }

  for (const group of detail.groups) {
    const title = document.createElement("div");
    title.className = "line-title";
    title.textContent = group.name;
    el.episodes.append(title);

    for (const episode of group.episodes) {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "episode";
      button.innerHTML = `<strong></strong><small></small>`;
      button.querySelector("strong").textContent = episode.title;
      button.querySelector("small").textContent = episode.url;
      button.addEventListener("click", () => play(episode.url, `${detail.name} - ${episode.title}`));
      el.episodes.append(button);
    }
  }
}

function proxiedMediaUrl(url) {
  return proxyResource(url);
}

function enterFullscreen() {
  if (!state.currentUrl && !el.video.currentSrc && !el.video.src) {
    setStatus("请先选择一集播放", true);
    return;
  }

  const video = el.video;
  const target = document.querySelector(".player-pane") || video;

  try {
    if (typeof video.webkitEnterFullscreen === "function") {
      video.webkitEnterFullscreen();
      return;
    }

    const requestFullscreen =
      video.requestFullscreen ||
      video.webkitRequestFullscreen ||
      target.requestFullscreen ||
      target.webkitRequestFullscreen;

    if (typeof requestFullscreen === "function") {
      const fullscreenTarget =
        video.requestFullscreen || video.webkitRequestFullscreen ? video : target;
      requestFullscreen.call(fullscreenTarget);
      return;
    }

    setStatus("当前浏览器不支持网页全屏，请使用 Safari 的视频控制条全屏", true);
  } catch (error) {
    setStatus("无法进入全屏，请先点播放后再点全屏", true);
  }
}

function play(url, title) {
  state.currentUrl = url;
  el.nowTitle.textContent = title;
  setStatus("正在打开播放地址...");

  if (state.hls) {
    state.hls.destroy();
    state.hls = null;
  }

  const src = proxiedMediaUrl(url);
  const isHls = /\.m3u8(\?|$)/i.test(url);

  if (isHls && window.Hls?.isSupported()) {
    state.hls = new Hls({ lowLatencyMode: false });
    state.hls.loadSource(src);
    state.hls.attachMedia(el.video);
    state.hls.on(Hls.Events.ERROR, (_, data) => {
      if (data.fatal) setStatus(`播放失败：${data.details || data.type}`, true);
    });
  } else {
    el.video.src = src;
  }

  el.video.play().catch(() => setStatus("已载入，点播放按钮开始"));
}

document.querySelectorAll(".tab").forEach((button) => {
  button.addEventListener("click", () => switchTab(button.dataset.tab));
});

el.loadInterface.addEventListener("click", () => loadConfig(el.interfaceSelect.value));
el.addInterface.addEventListener("click", () => {
  const url = el.customInterface.value.trim();
  if (!/^https?:\/\//i.test(url)) return setStatus("请粘贴 http 或 https 接口", true);
  addInterface({ name: url, url });
  el.interfaceSelect.value = url;
  loadConfig(url);
});

el.siteSelect.addEventListener("change", () => {
  state.site = state.config?.usableSites?.[Number(el.siteSelect.value)] || null;
  setCategories(state.site?.categories || []);
  setTypesFromList([]);
  el.yearInput.value = "";
  state.lastKeyword = "";
  state.mode = "category";
  setPageInfo(1, 0, 0);
  showEmpty(el.results, "输入片名开始搜索");
  showEmpty(el.episodes, "还没有选集");
  setStatus(state.site ? `当前资源站：${state.site.name}` : "未选择资源站");
  loadHomeListIfNeeded();
});

el.categorySelect.addEventListener("change", () => {
  state.lastKeyword = "";
  renderExtraFilters();
  fetchList("category", 1).catch((error) => setStatus(error.message, true));
});

el.typeSelect.addEventListener("change", () => {
  fetchList(state.mode, 1).catch((error) => setStatus(error.message, true));
});

el.yearInput.addEventListener("keydown", (event) => {
  if (event.key === "Enter") {
    state.lastKeyword = "";
    fetchList("category", 1).catch((error) => setStatus(error.message, true));
  }
});

el.yearInput.addEventListener("change", () => {
  state.lastKeyword = "";
  fetchList("category", 1).catch((error) => setStatus(error.message, true));
});

el.prevPage.addEventListener("click", () => {
  const page = Math.max(1, state.page - 1);
  if (state.mode === "global-search") {
    globalSearch(page).catch((error) => setStatus(error.message, true));
    return;
  }
  fetchList(state.mode, page).catch((error) => setStatus(error.message, true));
});

el.nextPage.addEventListener("click", () => {
  if (state.mode === "global-search") {
    globalSearch(state.page + 1).catch((error) => setStatus(error.message, true));
    return;
  }
  fetchList(state.mode, state.page + 1).catch((error) => setStatus(error.message, true));
});

el.search.addEventListener("click", search);
el.keyword.addEventListener("keydown", (event) => {
  if (event.key === "Enter") search();
});

el.fullscreenButton.addEventListener("click", enterFullscreen);

el.copyLink.addEventListener("click", async () => {
  if (!state.currentUrl) return;
  await navigator.clipboard.writeText(state.currentUrl).catch(() => {});
  setStatus("播放地址已复制");
});

loadInterfaces()
  .then(() => {
    if (el.interfaceSelect.value) {
      showEmpty(el.results, "请选择接口后点击载入");
      setStatus("接口列表已加载，请选择接口后点击载入");
    }
  })
  .catch((error) => setStatus(error.message, true));

