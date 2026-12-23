(() => {
  'use strict';

  const STORAGE_KEYS = {
    theme: 'ai-radar-theme',
    bookmarks: 'ai-radar-bookmarks-v1',
  };

  const PAGE_SIZE = 24;

  const DEFAULT_CONFIG = {
    site_title: 'AI Radar',
    tagline: 'Релізи моделей, скидання лімітів, безкоштовні курси та халява — в одному місці.',
    telegram_url: '',
    repo_url: '',
  };

  const CATEGORY_META = {
    release: { label: 'Релізи', emoji: '🚀', badgeClass: 'badge-release' },
    limits: { label: 'Ліміти і промо', emoji: '⚡', badgeClass: 'badge-limits' },
    course: { label: 'Курси', emoji: '🎓', badgeClass: 'badge-course' },
    freebie: { label: 'Халява', emoji: '🎁', badgeClass: 'badge-freebie' },
  };

  const OFFICIAL_HOSTS = new Set([
    'openai.com',
    'anthropic.com',
    'deepmind.google',
    'blog.google',
    'ai.google.dev',
    'ai.meta.com',
    'mistral.ai',
    'huggingface.co',
    'github.blog',
    'qwenlm.github.io',
    'deepseek.com',
    'x.ai',
    'cohere.com',
    'blogs.nvidia.com',
    'developer.nvidia.com',
    'blogs.microsoft.com',
    'aws.amazon.com',
    'news.ycombinator.com',
  ]);

  const state = {
    config: { ...DEFAULT_CONFIG },
    items: [],
    meta: null,
    category: 'all',
    query: '',
    onlyHot: false,
    onlyFree: false,
    onlySaved: false,
    sort: 'newest',
    visibleCount: PAGE_SIZE,
    bookmarks: loadBookmarks(),
    loadError: null,
    loading: true,
    filteredCache: [],
  };

  const dom = {
    siteTitle: document.getElementById('site-title'),
    footerTitle: document.getElementById('footer-title'),
    siteTagline: document.getElementById('site-tagline'),
    brandIconImg: document.getElementById('brand-icon-img'),
    brandIconFallback: document.getElementById('brand-icon-fallback'),
    statusPillBtn: document.getElementById('status-pill-btn'),
    statusDot: document.getElementById('status-dot'),
    statusText: document.getElementById('status-text'),
    telegramLink: document.getElementById('telegram-link'),
    telegramSetupBtn: document.getElementById('telegram-setup-btn'),
    sourcesBtn: document.getElementById('sources-btn'),
    footerSourcesBtn: document.getElementById('footer-sources-btn'),
    footerRepoLink: document.getElementById('footer-repo-link'),
    footerAiNote: document.getElementById('footer-ai-note'),
    themeToggle: document.getElementById('theme-toggle'),
    searchInput: document.getElementById('search-input'),
    searchClear: document.getElementById('search-clear'),
    sortSelect: document.getElementById('sort-select'),
    filterToolbar: document.getElementById('filter-toolbar'),
    toggleHot: document.getElementById('toggle-hot'),
    toggleFree: document.getElementById('toggle-free'),
    toggleSaved: document.getElementById('toggle-saved'),
    statAll: document.getElementById('stat-all'),
    statRelease: document.getElementById('stat-release'),
    statLimits: document.getElementById('stat-limits'),
    statCourse: document.getElementById('stat-course'),
    statFreebie: document.getElementById('stat-freebie'),
    countAll: document.getElementById('count-all'),
    countRelease: document.getElementById('count-release'),
    countLimits: document.getElementById('count-limits'),
    countCourse: document.getElementById('count-course'),
    countFreebie: document.getElementById('count-freebie'),
    countSaved: document.getElementById('count-saved'),
    feedCount: document.getElementById('feed-count'),
    resetFiltersBtn: document.getElementById('reset-filters-btn'),
    newsGrid: document.getElementById('news-grid'),
    stateContainer: document.getElementById('state-container'),
    loadMoreWrap: document.getElementById('load-more-wrap'),
    loadMoreBtn: document.getElementById('load-more-btn'),
    loadMoreHint: document.getElementById('load-more-hint'),
    sourcesDialog: document.getElementById('sources-dialog'),
    sourcesDialogSubtitle: document.getElementById('sources-dialog-subtitle'),
    sourcesSummary: document.getElementById('sources-summary'),
    sourcesListWrap: document.getElementById('sources-list-wrap'),
    telegramDialog: document.getElementById('telegram-dialog'),
    telegramReadmeLink: document.getElementById('telegram-readme-link'),
    liveStatus: document.getElementById('live-status'),
    toastRegion: document.getElementById('toast-region'),
  };

  const pluralUk = new Intl.PluralRules('uk');
  const dateFmtShort = new Intl.DateTimeFormat('uk-UA', {
    day: 'numeric',
    month: 'short',
  });
  const dateFmtFull = new Intl.DateTimeFormat('uk-UA', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  });
  const dateTimeFmt = new Intl.DateTimeFormat('uk-UA', {
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  });

  function pickPlural(n, one, few, many) {
    const rule = pluralUk.select(Math.abs(n));
    if (rule === 'one') return one;
    if (rule === 'few') return few;
    return many;
  }

  function formatNewsCount(n) {
    return `${n} ${pickPlural(n, 'новина', 'новини', 'новин')}`;
  }

  function formatSourceCount(n) {
    return `${n} ${pickPlural(n, 'джерело', 'джерела', 'джерел')}`;
  }

  function formatRelativeTime(isoStr) {
    if (!isoStr) return 'невідомо';
    const ts = Date.parse(isoStr);
    if (!Number.isFinite(ts)) return 'невідомо';

    const now = Date.now();
    const diffSec = Math.round((now - ts) / 1000);
    if (diffSec < 45) return 'щойно';

    const diffMin = Math.floor(diffSec / 60);
    if (diffMin < 60) {
      return `${diffMin} хв тому`;
    }

    const diffHrs = Math.floor(diffMin / 60);
    if (diffHrs < 24) {
      return `${diffHrs} год тому`;
    }

    const diffDays = Math.floor(diffHrs / 24);
    if (diffDays === 1) return 'вчора';
    if (diffDays < 7) {
      return `${diffDays} ${pickPlural(diffDays, 'день', 'дні', 'днів')} тому`;
    }

    const d = new Date(ts);
    const sameYear = d.getFullYear() === new Date(now).getFullYear();
    return sameYear ? dateFmtShort.format(d) : dateFmtFull.format(d);
  }

  function formatAbsoluteTime(isoStr) {
    if (!isoStr) return '';
    const ts = Date.parse(isoStr);
    if (!Number.isFinite(ts)) return '';
    return dateTimeFmt.format(new Date(ts));
  }

  /* Security: strictly allow only http: and https: URLs */
  function safeUrl(raw) {
    if (typeof raw !== 'string') return null;
    const trimmed = raw.trim();
    if (!trimmed) return null;
    try {
      const parsed = new URL(trimmed);
      if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
        return parsed.href;
      }
      return null;
    } catch {
      return null;
    }
  }

  function isOfficialItem(item) {
    if (item.is_official === true) return true;
    if (Array.isArray(item.tags)) {
      const hasOfficialTag = item.tags.some((t) => {
        const s = String(t).toLowerCase();
        return s === 'official' || s === 'офіційно' || s === 'офіційний';
      });
      if (hasOfficialTag) return true;
    }
    const href = safeUrl(item.url);
    if (!href) return false;
    try {
      const host = new URL(href).hostname.replace(/^www\./, '').toLowerCase();
      if (host === 'news.ycombinator.com') return false;
      for (const official of OFFICIAL_HOSTS) {
        if (official === 'news.ycombinator.com') continue;
        if (host === official || host.endsWith(`.${official}`)) return true;
      }
    } catch {
      return false;
    }
    return false;
  }

  function looksEnglish(text) {
    if (typeof text !== 'string' || !text.trim()) return false;
    return /[A-Za-z]/.test(text) && !/[А-Яа-яІіЇїЄєҐґ]/.test(text);
  }

  /* Safe DOM builder — avoids innerHTML completely */
  function el(tag, props = {}, ...children) {
    const node = document.createElement(tag);
    for (const [key, value] of Object.entries(props)) {
      if (value === null || value === undefined || value === false) continue;
      if (key === 'className') {
        node.className = value;
      } else if (key === 'text') {
        node.textContent = value;
      } else if (key.startsWith('on') && typeof value === 'function') {
        node.addEventListener(key.slice(2).toLowerCase(), value);
      } else if (key === 'dataset' && typeof value === 'object') {
        for (const [dk, dv] of Object.entries(value)) {
          if (dv !== null && dv !== undefined) node.dataset[dk] = String(dv);
        }
      } else if (value === true) {
        node.setAttribute(key, '');
      } else {
        node.setAttribute(key, String(value));
      }
    }
    for (const child of children.flat()) {
      if (child === null || child === undefined || child === false) continue;
      node.append(child instanceof Node ? child : document.createTextNode(String(child)));
    }
    return node;
  }

  function createSvgIcon(paths, className = 'icon-sm') {
    const svgNS = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(svgNS, 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('fill', 'none');
    svg.setAttribute('stroke', 'currentColor');
    svg.setAttribute('stroke-width', '2');
    svg.setAttribute('stroke-linecap', 'round');
    svg.setAttribute('stroke-linejoin', 'round');
    svg.setAttribute('aria-hidden', 'true');
    svg.setAttribute('class', className);
    for (const def of paths) {
      const p = document.createElementNS(svgNS, def.tag || 'path');
      for (const [k, v] of Object.entries(def)) {
        if (k === 'tag') continue;
        p.setAttribute(k, v);
      }
      svg.appendChild(p);
    }
    return svg;
  }

  function createBookmarkIcon(filled) {
    const svg = createSvgIcon([{ d: 'm19 21-7-4-7 4V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2v16z' }]);
    if (filled) svg.setAttribute('fill', 'currentColor');
    return svg;
  }

  function createCopyIcon() {
    return createSvgIcon([
      { tag: 'rect', width: '14', height: '14', x: '8', y: '8', rx: '2', ry: '2' },
      { d: 'M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2' },
    ]);
  }

  function createCheckIcon() {
    return createSvgIcon([{ d: 'M20 6 9 17l-5-5' }]);
  }

  function createArrowUpRightIcon() {
    return createSvgIcon([
      { d: 'M7 7h10v10' },
      { d: 'M7 17 17 7' },
    ]);
  }

  /* Bookmarks persistence */
  function loadBookmarks() {
    try {
      const raw = localStorage.getItem(STORAGE_KEYS.bookmarks);
      if (!raw) return new Set();
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? new Set(parsed.map(String)) : new Set();
    } catch {
      return new Set();
    }
  }

  function saveBookmarks() {
    try {
      localStorage.setItem(STORAGE_KEYS.bookmarks, JSON.stringify([...state.bookmarks]));
    } catch {
      // Ignore storage quota/privacy mode errors
    }
  }

  let tgWebApp = null;
  let urlSyncTimer = null;

  /* Telegram Mini App integration (activates only with non-empty initData) */
  function getSavedThemePreference() {
    try {
      const saved = localStorage.getItem(STORAGE_KEYS.theme);
      return saved === 'light' || saved === 'dark' ? saved : null;
    } catch {
      return null;
    }
  }

  function syncTelegramChrome(scheme = getRenderedScheme()) {
    if (!tgWebApp) return;
    // Matches --bg-canvas-light / --bg-canvas-dark in styles.css
    const surface = scheme === 'light' ? '#f4f6f9' : '#07090e';
    try {
      if (typeof tgWebApp.setHeaderColor === 'function') {
        tgWebApp.setHeaderColor(surface);
      }
    } catch {
      // Unsupported Bot API version
    }
    try {
      if (typeof tgWebApp.setBackgroundColor === 'function') {
        tgWebApp.setBackgroundColor(surface);
      }
    } catch {
      // Unsupported Bot API version
    }
    try {
      if (typeof tgWebApp.setBottomBarColor === 'function') {
        tgWebApp.setBottomBarColor(surface);
      }
    } catch {
      // Optional Bot API 7.10+
    }
  }

  function initTelegramMiniApp() {
    const tg = window.Telegram?.WebApp;
    if (!(tg && typeof tg.initData === 'string' && tg.initData.length > 0)) {
      return;
    }

    tgWebApp = tg;
    document.documentElement.classList.add('is-telegram-webapp');

    try {
      if (typeof tg.ready === 'function') tg.ready();
    } catch {
      // Ignore bridge error
    }

    try {
      if (typeof tg.expand === 'function') tg.expand();
    } catch {
      // Ignore bridge error
    }

    if (!getSavedThemePreference() && (tg.colorScheme === 'light' || tg.colorScheme === 'dark')) {
      const schemeMeta = getSchemeMeta();
      if (schemeMeta) schemeMeta.content = tg.colorScheme;
    }

    syncTelegramChrome();

    if (typeof tg.onEvent === 'function') {
      try {
        tg.onEvent('themeChanged', () => {
          if (!getSavedThemePreference() && (tg.colorScheme === 'light' || tg.colorScheme === 'dark')) {
            const schemeMeta = getSchemeMeta();
            if (schemeMeta) schemeMeta.content = tg.colorScheme;
          }
          syncThemeColorMeta();
        });
      } catch {
        // Ignore unsupported event subscription
      }
    }
  }

  function hapticSelect() {
    if (!tgWebApp) return;
    try {
      tgWebApp.HapticFeedback?.selectionChanged?.();
    } catch {
      // Ignore unsupported haptic feedback
    }
  }

  function hapticImpact(style = 'light') {
    if (!tgWebApp) return;
    try {
      tgWebApp.HapticFeedback?.impactOccurred?.(style);
    } catch {
      // Ignore unsupported haptic feedback
    }
  }

  function openExternalLink(event, rawHref) {
    if (!tgWebApp) return;
    const href = safeUrl(rawHref);
    if (!href) return;
    if (event && (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0)) {
      return;
    }
    try {
      const host = new URL(href).hostname.replace(/^www\./, '').toLowerCase();
      if ((host === 't.me' || host === 'telegram.me') && typeof tgWebApp.openTelegramLink === 'function') {
        tgWebApp.openTelegramLink(href);
        if (event) event.preventDefault();
        return;
      }
      if (typeof tgWebApp.openLink === 'function') {
        tgWebApp.openLink(href);
        if (event) event.preventDefault();
      }
    } catch {
      // Fall back to default anchor behavior if Telegram bridge rejects the call
    }
  }

  /* URL query-param deep linking */
  function isTruthyQueryFlag(raw) {
    if (typeof raw !== 'string') return false;
    const normalized = raw.trim().toLowerCase();
    return normalized === '1' || normalized === 'true';
  }

  function applyFiltersFromUrl() {
    let params;
    try {
      params = new URLSearchParams(window.location.search);
    } catch {
      return;
    }

    const rawCategory = (params.get('category') || '').trim().toLowerCase();
    if (rawCategory && Object.hasOwn(CATEGORY_META, rawCategory)) {
      state.category = rawCategory;
    }

    if (isTruthyQueryFlag(params.get('free'))) {
      state.onlyFree = true;
    }

    if (isTruthyQueryFlag(params.get('hot'))) {
      state.onlyHot = true;
    }

    if (isTruthyQueryFlag(params.get('saved'))) {
      state.onlySaved = true;
    }

    const rawQuery = params.get('q');
    if (typeof rawQuery === 'string' && rawQuery.length > 0) {
      state.query = rawQuery.slice(0, 200);
      dom.searchInput.value = state.query;
    }

    const rawSort = (params.get('sort') || '').trim().toLowerCase();
    if (rawSort === 'score' || rawSort === 'newest') {
      state.sort = rawSort;
      dom.sortSelect.value = rawSort;
    }
  }

  function updateFilterUrl() {
    if (urlSyncTimer) {
      clearTimeout(urlSyncTimer);
      urlSyncTimer = null;
    }
    if (window.location.protocol === 'file:') return;
    try {
      const url = new URL(window.location.href);
      const params = url.searchParams;

      if (state.category !== 'all' && Object.hasOwn(CATEGORY_META, state.category)) {
        params.set('category', state.category);
      } else {
        params.delete('category');
      }

      if (state.onlyHot) params.set('hot', '1');
      else params.delete('hot');

      if (state.onlyFree) params.set('free', '1');
      else params.delete('free');

      if (state.onlySaved) params.set('saved', '1');
      else params.delete('saved');

      const trimmedQuery = state.query.trim();
      if (trimmedQuery) params.set('q', trimmedQuery);
      else params.delete('q');

      if (state.sort === 'score') params.set('sort', 'score');
      else params.delete('sort');

      const nextSearch = params.toString();
      const nextUrl = `${url.pathname}${nextSearch ? `?${nextSearch}` : ''}${url.hash}`;
      const currentUrl = `${window.location.pathname}${window.location.search}${window.location.hash}`;
      if (nextUrl !== currentUrl) {
        window.history.replaceState(null, '', nextUrl);
      }
    } catch {
      // Ignore history restrictions in sandboxed webviews or file://
    }
  }

  function scheduleFilterUrlUpdate(delayMs = 250) {
    if (urlSyncTimer) clearTimeout(urlSyncTimer);
    urlSyncTimer = setTimeout(() => {
      urlSyncTimer = null;
      updateFilterUrl();
    }, delayMs);
  }

  /* Theme management synced with <meta name="color-scheme"> */
  function getSchemeMeta() {
    return document.querySelector('meta[name="color-scheme"]');
  }

  function getRenderedScheme() {
    const meta = getSchemeMeta();
    const content = meta ? meta.content.trim() : 'dark';
    if (content === 'light' || content === 'dark') return content;
    return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  }

  function syncThemeColorMeta() {
    const scheme = getRenderedScheme();
    const themeColorMeta = document.querySelector('meta[name="theme-color"]');
    if (themeColorMeta) {
      themeColorMeta.content = scheme === 'light' ? '#f4f6f9' : '#080a0f';
    }
    syncTelegramChrome(scheme);
  }

  function toggleTheme() {
    const meta = getSchemeMeta();
    if (!meta) return;
    const next = getRenderedScheme() === 'dark' ? 'light' : 'dark';
    meta.content = next;
    try {
      localStorage.setItem(STORAGE_KEYS.theme, next);
    } catch {
      // Still apply theme for this session even if storage is blocked
    }
    syncThemeColorMeta();
    announce(next === 'light' ? 'Увімкнено світлу тему' : 'Увімкнено темну тему');
  }

  /* Live region + visual toast feedback */
  let announceTimer = null;
  function announce(message, debounceMs = 0) {
    if (announceTimer) clearTimeout(announceTimer);
    announceTimer = setTimeout(() => {
      dom.liveStatus.textContent = '';
      // Microtask guarantees repeated identical announcements are read
      requestAnimationFrame(() => {
        dom.liveStatus.textContent = message;
      });
    }, debounceMs);
  }

  function showToast(message) {
    const toast = el('div', { className: 'toast', text: message });
    dom.toastRegion.appendChild(toast);
    while (dom.toastRegion.children.length > 3) {
      dom.toastRegion.firstElementChild.remove();
    }
    setTimeout(() => {
      toast.remove();
    }, 2400);
  }

  /* Brand logo fallback (handles missing ./assets/icon.png gracefully) */
  function initBrandLogo() {
    const img = dom.brandIconImg;
    const fallback = dom.brandIconFallback;
    if (!img || !fallback) return;

    const showImage = () => {
      if (img.naturalWidth > 0) {
        img.hidden = false;
        fallback.hidden = true;
      }
    };
    const showFallback = () => {
      img.hidden = true;
      fallback.hidden = false;
    };

    img.addEventListener('load', showImage);
    img.addEventListener('error', showFallback);
    if (img.complete) {
      if (img.naturalWidth > 0) showImage();
      else showFallback();
    }
  }

  /* Dialog top-layer exit animation & light-dismiss fallbacks */
  let supportsDisplayTransition;
  function canTransitionDisplay() {
    if (supportsDisplayTransition !== undefined) return supportsDisplayTransition;
    if (!window.CSS?.supports?.('transition-behavior', 'allow-discrete') || !document.body) {
      return false;
    }
    const probe = document.createElement('div');
    probe.style.cssText = 'transition: display 1s allow-discrete !important; display: block;';
    document.body.appendChild(probe);
    getComputedStyle(probe).display;
    probe.style.display = 'none';
    supportsDisplayTransition = getComputedStyle(probe).display === 'block';
    probe.remove();
    return supportsDisplayTransition;
  }

  function supportsTopLayerExit() {
    return Boolean(window.CSS?.supports?.('overlay', 'auto') && canTransitionDisplay());
  }

  async function closeDialog(dialog) {
    if (!dialog || !dialog.open) return;
    if (!supportsTopLayerExit()) {
      dialog.setAttribute('data-closing', '');
      const animations = dialog.getAnimations({ subtree: true });
      if (animations.length > 0) {
        await Promise.race([
          Promise.allSettled(animations.map((a) => a.finished)),
          new Promise((resolve) => setTimeout(resolve, 600)),
        ]);
      }
      if (!dialog.hasAttribute('data-closing')) return;
      dialog.removeAttribute('data-closing');
    }
    dialog.close();
  }

  function setupDialogBehaviors() {
    const dialogs = [...document.querySelectorAll('dialog.modal-dialog')];
    const hasClosedBy = 'closedBy' in HTMLDialogElement.prototype;

    for (const dialog of dialogs) {
      dialog.addEventListener('close', () => {
        dialog.returnValue = '';
      });

      dialog.addEventListener('cancel', (event) => {
        event.preventDefault();
        closeDialog(dialog);
      });

      // Fallback light dismiss when <dialog closedby="any"> is unsupported (e.g. Safari)
      if (!hasClosedBy && dialog.getAttribute('closedby') === 'any') {
        const isOutside = (e) => {
          const r = dialog.getBoundingClientRect();
          return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
        };
        let pressedOutside = false;
        dialog.addEventListener('pointerdown', (e) => {
          pressedOutside = isOutside(e);
        });
        dialog.addEventListener('pointerup', (e) => {
          if (pressedOutside && isOutside(e)) {
            closeDialog(dialog);
          }
          pressedOutside = false;
        });
      }

      // Route dialog submit-close buttons through animated exit helper
      for (const form of dialog.querySelectorAll('form[method="dialog"]')) {
        form.addEventListener('submit', (e) => {
          if (!supportsTopLayerExit()) {
            e.preventDefault();
            closeDialog(dialog);
          }
        });
      }
    }
  }

  /* Toolbar roving tabindex fallback (only when focusgroup is unsupported) */
  function setupToolbarKeyboardFallback() {
    if ('focusGroup' in HTMLElement.prototype) return;
    const bar = dom.filterToolbar;
    if (!bar) return;

    const getItems = () => [...bar.querySelectorAll('button:not([disabled])')];
    const items = getItems();
    items.forEach((btn, idx) => {
      btn.tabIndex = idx === 0 ? 0 : -1;
    });

    bar.addEventListener('focusin', ({ target }) => {
      if (!(target instanceof HTMLElement)) return;
      const list = getItems();
      if (!list.includes(target)) return;
      list.forEach((btn) => {
        btn.tabIndex = btn === target ? 0 : -1;
      });
    });

    bar.addEventListener('keydown', (event) => {
      const list = getItems();
      const idx = list.indexOf(document.activeElement);
      if (idx === -1) return;

      const rtl = getComputedStyle(bar).direction === 'rtl';
      let nextIdx = null;
      if (event.key === 'ArrowRight') nextIdx = (idx + (rtl ? -1 : 1) + list.length) % list.length;
      else if (event.key === 'ArrowLeft') nextIdx = (idx + (rtl ? 1 : -1) + list.length) % list.length;
      else if (event.key === 'Home') nextIdx = 0;
      else if (event.key === 'End') nextIdx = list.length - 1;

      if (nextIdx !== null) {
        event.preventDefault();
        list[nextIdx].focus();
      }
    });
  }

  /* Data loading */
  async function fetchJson(path) {
    const res = await fetch(path, { cache: 'no-store' });
    if (!res.ok) {
      throw new Error(`HTTP ${res.status} при завантаженні ${path}`);
    }
    return res.json();
  }

  function normalizeItem(raw, idx) {
    const id = raw && raw.id !== undefined && raw.id !== null && String(raw.id).trim()
      ? String(raw.id)
      : `item-${idx}`;
    const category = raw && CATEGORY_META[raw.category] ? raw.category : 'release';
    const scoreNum = Number(raw?.score);
    const score = Number.isFinite(scoreNum) ? Math.max(0, Math.min(100, Math.round(scoreNum))) : 0;

    return {
      id,
      title: typeof raw?.title === 'string' && raw.title.trim() ? raw.title.trim() : 'Без заголовка',
      original_title: typeof raw?.original_title === 'string' ? raw.original_title.trim() : '',
      summary: typeof raw?.summary === 'string' ? raw.summary.trim() : '',
      url: typeof raw?.url === 'string' ? raw.url.trim() : '',
      source: typeof raw?.source === 'string' && raw.source.trim() ? raw.source.trim() : 'Джерело',
      source_id: typeof raw?.source_id === 'string' ? raw.source_id.trim() : '',
      category,
      tags: Array.isArray(raw?.tags)
        ? raw.tags.map((t) => String(t).trim()).filter(Boolean)
        : [],
      score,
      published_at: typeof raw?.published_at === 'string' ? raw.published_at : '',
      collected_at: typeof raw?.collected_at === 'string' ? raw.collected_at : '',
      is_hot: Boolean(raw?.is_hot),
      is_free: Boolean(raw?.is_free),
      is_official: Boolean(raw?.is_official),
      _ts: Date.parse(raw?.published_at || raw?.collected_at || '') || 0,
    };
  }

  function applyConfig() {
    const cfg = state.config;
    const title = typeof cfg.site_title === 'string' && cfg.site_title.trim()
      ? cfg.site_title.trim()
      : DEFAULT_CONFIG.site_title;
    const tagline = typeof cfg.tagline === 'string' && cfg.tagline.trim()
      ? cfg.tagline.trim()
      : DEFAULT_CONFIG.tagline;

    dom.siteTitle.textContent = title;
    dom.footerTitle.textContent = title;
    dom.siteTagline.textContent = tagline;
    document.title = `${title} — Моніторинг релізів, лімітів та AI-ресурсів`;

    const tgUrl = safeUrl(cfg.telegram_url);
    if (tgUrl) {
      dom.telegramLink.href = tgUrl;
      dom.telegramLink.hidden = false;
      dom.telegramSetupBtn.hidden = true;
    } else {
      dom.telegramLink.hidden = true;
      dom.telegramSetupBtn.hidden = false;
    }

    const repoUrl = safeUrl(cfg.repo_url);
    if (repoUrl) {
      dom.footerRepoLink.href = repoUrl;
      dom.footerRepoLink.hidden = false;
      dom.telegramReadmeLink.href = repoUrl.endsWith('#readme') ? repoUrl : `${repoUrl.replace(/\/+$/, '')}#readme`;
      dom.telegramReadmeLink.hidden = false;
    } else {
      dom.footerRepoLink.hidden = true;
      dom.telegramReadmeLink.hidden = true;
    }
  }

  function renderLoadingSkeletons() {
    dom.stateContainer.hidden = true;
    dom.loadMoreWrap.hidden = true;
    dom.newsGrid.hidden = false;
    dom.newsGrid.setAttribute('aria-busy', 'true');
    const frag = document.createDocumentFragment();
    for (let i = 0; i < 6; i += 1) {
      frag.appendChild(
        el(
          'div',
          { className: 'skeleton-card', 'aria-hidden': 'true' },
          el('div', { className: 'skel-line skel-w-35' }),
          el('div', { className: 'skel-line skel-w-90' }),
          el('div', { className: 'skel-line skel-w-70' }),
          el('div', { className: 'skel-line skel-w-100' }),
          el('div', { className: 'skel-line skel-w-80' }),
          el('div', { className: 'skel-line skel-foot' })
        )
      );
    }
    dom.newsGrid.replaceChildren(frag);
  }

  async function loadAllData() {
    state.loading = true;
    state.loadError = null;
    dom.statusText.textContent = 'Завантаження даних…';
    dom.feedCount.textContent = 'Завантаження…';
    renderLoadingSkeletons();

    const [cfgRes, itemsRes, metaRes] = await Promise.allSettled([
      fetchJson('./config.json'),
      fetchJson('./data/items.json'),
      fetchJson('./data/meta.json'),
    ]);

    if (cfgRes.status === 'fulfilled' && cfgRes.value && typeof cfgRes.value === 'object') {
      state.config = { ...DEFAULT_CONFIG, ...cfgRes.value };
    }
    applyConfig();

    if (metaRes.status === 'fulfilled' && metaRes.value && typeof metaRes.value === 'object') {
      state.meta = metaRes.value;
    } else {
      state.meta = null;
    }

    if (itemsRes.status === 'fulfilled' && Array.isArray(itemsRes.value)) {
      state.items = itemsRes.value.map(normalizeItem);
      state.loadError = null;
    } else {
      state.items = [];
      state.loadError = itemsRes.status === 'rejected'
        ? itemsRes.reason?.message || 'Не вдалося завантажити data/items.json'
        : 'Некоректний формат data/items.json (очікувався масив).';
    }

    state.loading = false;
    dom.newsGrid.setAttribute('aria-busy', 'false');
    updateHeaderStatus();
    updateCounts();
    renderFeed();
    renderSourcesDialogContent();
  }

  /* Header status strip */
  function updateHeaderStatus() {
    dom.statusDot.classList.remove('is-warn', 'is-error');

    if (state.loadError) {
      dom.statusDot.classList.add('is-error');
      dom.statusText.textContent = 'Помилка завантаження даних';
      dom.footerAiNote.hidden = true;
      return;
    }

    const parts = [];
    const updatedIso = state.meta?.updated_at;
    if (updatedIso) {
      parts.push(`Оновлено ${formatRelativeTime(updatedIso)}`);
      dom.statusPillBtn.title = `Останнє оновлення: ${formatAbsoluteTime(updatedIso)}`;
    } else {
      parts.push('Оновлено щойно');
    }

    const ok = Number(state.meta?.sources_ok);
    const totalSrc = Number(state.meta?.sources_checked);
    if (Number.isFinite(totalSrc) && totalSrc > 0) {
      parts.push(`${Number.isFinite(ok) ? ok : 0}/${totalSrc} джерел`);
      if (Number.isFinite(ok) && ok < totalSrc) {
        dom.statusDot.classList.add('is-warn');
      }
    }

    const totalItems = Number.isFinite(Number(state.meta?.total_items))
      ? Number(state.meta.total_items)
      : state.items.length;
    parts.push(formatNewsCount(totalItems));

    dom.statusText.textContent = parts.join(' · ');

    if (state.meta && (typeof state.meta.ai_summarized === 'boolean' || Number.isFinite(Number(state.meta.ai_summarized)))) {
      const rawAi = state.meta.ai_summarized;
      const aiCount = typeof rawAi === 'boolean' ? (rawAi ? state.items.length : 0) : Number(rawAi);
      dom.footerAiNote.textContent = aiCount > 0
        ? `✨ Стислі перекази AI: ${aiCount}`
        : '📋 Показано оригінальні описи з RSS-джерел';
      dom.footerAiNote.hidden = false;
    } else {
      dom.footerAiNote.hidden = true;
    }
  }

  /* Counts in stats cards & pills */
  function updateCounts() {
    const counts = { all: state.items.length, release: 0, limits: 0, course: 0, freebie: 0 };
    for (const item of state.items) {
      if (counts[item.category] !== undefined) counts[item.category] += 1;
    }

    let savedCount = 0;
    for (const item of state.items) {
      if (state.bookmarks.has(item.id)) savedCount += 1;
    }

    const dash = state.loadError || state.loading ? '—' : null;
    dom.statAll.textContent = dash ?? String(counts.all);
    dom.statRelease.textContent = dash ?? String(counts.release);
    dom.statLimits.textContent = dash ?? String(counts.limits);
    dom.statCourse.textContent = dash ?? String(counts.course);
    dom.statFreebie.textContent = dash ?? String(counts.freebie);

    dom.countAll.textContent = String(counts.all);
    dom.countRelease.textContent = String(counts.release);
    dom.countLimits.textContent = String(counts.limits);
    dom.countCourse.textContent = String(counts.course);
    dom.countFreebie.textContent = String(counts.freebie);
    dom.countSaved.textContent = String(savedCount);

    // Reflect active category state on both metric cards and toolbar pills
    for (const card of document.querySelectorAll('[data-category-card]')) {
      card.setAttribute('aria-pressed', String(card.dataset.categoryCard === state.category));
    }
    for (const pill of document.querySelectorAll('[data-category]')) {
      pill.setAttribute('aria-pressed', String(pill.dataset.category === state.category));
    }
    dom.toggleHot.setAttribute('aria-pressed', String(state.onlyHot));
    dom.toggleFree.setAttribute('aria-pressed', String(state.onlyFree));
    dom.toggleSaved.setAttribute('aria-pressed', String(state.onlySaved));

    const hasActiveFilters =
      state.category !== 'all' ||
      state.query.trim() !== '' ||
      state.onlyHot ||
      state.onlyFree ||
      state.onlySaved;
    dom.resetFiltersBtn.hidden = !hasActiveFilters;
    dom.searchClear.hidden = state.query.length === 0;
  }

  /* Filtering & sorting */
  function getFilteredItems() {
    const q = state.query.trim().toLowerCase();
    const list = state.items.filter((item) => {
      if (state.category !== 'all' && item.category !== state.category) return false;
      if (state.onlyHot && !item.is_hot) return false;
      if (state.onlyFree && !item.is_free) return false;
      if (state.onlySaved && !state.bookmarks.has(item.id)) return false;

      if (q) {
        const haystack = [
          item.title,
          item.original_title,
          item.summary,
          item.source,
          item.tags.join(' '),
        ]
          .join(' ')
          .toLowerCase();
        if (!haystack.includes(q)) return false;
      }
      return true;
    });

    list.sort((a, b) => {
      if (state.sort === 'score') {
        if (b.score !== a.score) return b.score - a.score;
        return b._ts - a._ts;
      }
      if (b._ts !== a._ts) return b._ts - a._ts;
      return b.score - a.score;
    });

    return list;
  }

  /* Build a single news card safely */
  function createNewsCard(item) {
    const cat = CATEGORY_META[item.category] || CATEGORY_META.release;
    const href = safeUrl(item.url);
    const isSaved = state.bookmarks.has(item.id);
    const isOfficial = isOfficialItem(item);

    const badges = [
      el('span', { className: `badge ${cat.badgeClass}` },
        el('span', { 'aria-hidden': 'true', text: cat.emoji }),
        el('span', { text: cat.label })
      ),
    ];

    if (item.is_hot) {
      badges.push(
        el('span', { className: 'badge badge-hot' },
          el('span', { 'aria-hidden': 'true', text: '🔥' }),
          el('span', { text: 'Гаряче' })
        )
      );
    }

    if (item.is_free) {
      badges.push(
        el('span', { className: 'badge badge-free' },
          el('span', { 'aria-hidden': 'true', text: '🆓' }),
          el('span', { text: 'Безкоштовно' })
        )
      );
    }

    if (isOfficial) {
      badges.push(
        el('span', { className: 'badge badge-official', text: 'Офіційно' })
      );
    }

    const scoreTier = item.score >= 80 ? 'score-high' : item.score >= 60 ? 'score-mid' : '';
    const scoreBadge = el('span', {
      className: `score-badge ${scoreTier}`.trim(),
      title: `Рейтинг важливості: ${item.score} зі 100`,
      'aria-label': `Рейтинг ${item.score}`,
      text: String(item.score),
    });

    const titleContent = href
      ? el('a', {
          className: 'card-link',
          href,
          target: '_blank',
          rel: 'noopener noreferrer',
          text: item.title,
          onClick: (event) => openExternalLink(event, href),
        })
      : el('span', { text: item.title });

    const header = el(
      'header',
      { className: 'card-header' },
      el('div', { className: 'card-badges-row' },
        el('div', { className: 'card-badges' }, badges),
        scoreBadge
      ),
      el('h3', { className: 'card-title' }, titleContent)
    );

    const bodyChildren = [];
    if (item.summary) {
      bodyChildren.push(
        el('p', { className: 'card-summary', text: item.summary })
      );
    }

    if (item.original_title && item.original_title !== item.title) {
      const origId = `orig-${item.id.replace(/[^a-zA-Z0-9_-]/g, '_')}`;
      const origText = el('p', {
        id: origId,
        className: 'original-title-text',
        lang: looksEnglish(item.original_title) ? 'en' : null,
        text: item.original_title,
        hidden: true,
      });
      const origBtn = el('button', {
        type: 'button',
        className: 'original-toggle',
        'aria-expanded': 'false',
        'aria-controls': origId,
        title: item.original_title,
        text: 'Оригінальна назва',
        onClick: () => {
          const expanded = origBtn.getAttribute('aria-expanded') === 'true';
          origBtn.setAttribute('aria-expanded', String(!expanded));
          origText.hidden = expanded;
        },
      });
      bodyChildren.push(el('div', { className: 'original-wrap' }, origBtn, origText));
    }

    if (item.tags.length > 0) {
      const visibleTags = item.tags.slice(0, 4);
      bodyChildren.push(
        el('ul', { className: 'card-tags', 'aria-label': 'Теги' },
          visibleTags.map((tag) =>
            el('li', {}, el('span', { className: 'tag-chip', text: `#${tag}` }))
          )
        )
      );
    }

    const body = bodyChildren.length > 0
      ? el('div', { className: 'card-body' }, bodyChildren)
      : null;

    const timeIso = item.published_at || item.collected_at || '';
    const relTime = formatRelativeTime(timeIso);
    const absTime = formatAbsoluteTime(timeIso);

    const bookmarkBtn = el('button', {
      type: 'button',
      className: 'action-btn',
      'aria-pressed': String(isSaved),
      'aria-label': isSaved ? `Прибрати зі збережених: ${item.title}` : `Зберегти: ${item.title}`,
      title: isSaved ? 'Прибрати зі збережених' : 'Зберегти',
      onClick: () => toggleBookmark(item, bookmarkBtn),
    }, createBookmarkIcon(isSaved), el('span', { text: isSaved ? 'Збережено' : 'Зберегти' }));

    const copyLabel = el('span', { text: 'Копіювати' });
    const copyBtn = el('button', {
      type: 'button',
      className: 'action-btn',
      'aria-label': `Копіювати посилання: ${item.title}`,
      title: 'Скопіювати посилання',
      hidden: !href,
      onClick: async () => {
        if (!href) return;
        let ok = false;
        try {
          if (navigator.clipboard && window.isSecureContext) {
            await navigator.clipboard.writeText(href);
            ok = true;
          } else {
            const ta = document.createElement('textarea');
            ta.value = href;
            ta.setAttribute('readonly', '');
            ta.style.cssText = 'position:fixed;opacity:0;pointer-events:none;';
            document.body.appendChild(ta);
            ta.select();
            ok = document.execCommand('copy');
            ta.remove();
          }
        } catch {
          ok = false;
        }
        if (ok) {
          copyBtn.classList.add('is-copied');
          copyBtn.replaceChildren(createCheckIcon(), el('span', { text: 'Скопійовано' }));
          showToast('Посилання скопійовано');
          announce('Посилання скопійовано в буфер обміну');
          setTimeout(() => {
            copyBtn.classList.remove('is-copied');
            copyBtn.replaceChildren(createCopyIcon(), copyLabel);
          }, 1800);
        } else {
          showToast('Не вдалося скопіювати');
          announce('Не вдалося скопіювати посилання');
        }
      },
    }, createCopyIcon(), copyLabel);

    const openLink = href
      ? el('a', {
          className: 'action-open',
          href,
          target: '_blank',
          rel: 'noopener noreferrer',
          onClick: (event) => openExternalLink(event, href),
        },
          'Відкрити',
          el('span', { className: 'visually-hidden', text: `: ${item.title}` }),
          createArrowUpRightIcon()
        )
      : null;

    const footer = el(
      'footer',
      { className: 'card-footer' },
      el('div', { className: 'card-meta' },
        el('span', { className: 'source-badge' },
          el('span', { className: 'source-dot', 'aria-hidden': 'true' }),
          el('span', { text: item.source })
        ),
        timeIso
          ? el('time', {
              className: 'card-time',
              datetime: timeIso,
              title: absTime || undefined,
              text: relTime,
            })
          : el('span', { className: 'card-time', text: 'дата невідома' })
      ),
      el('div', { className: 'card-actions' }, bookmarkBtn, copyBtn, openLink)
    );

    return el(
      'article',
      { className: 'news-card', dataset: { category: item.category, id: item.id } },
      header,
      body,
      footer
    );
  }

  function toggleBookmark(item, btnEl) {
    const added = !state.bookmarks.has(item.id);
    if (added) state.bookmarks.add(item.id);
    else state.bookmarks.delete(item.id);
    saveBookmarks();
    hapticImpact('light');

    if (btnEl) {
      btnEl.setAttribute('aria-pressed', String(added));
      btnEl.setAttribute('aria-label', added ? `Прибрати зі збережених: ${item.title}` : `Зберегти: ${item.title}`);
      btnEl.title = added ? 'Прибрати зі збережених' : 'Зберегти';
      btnEl.replaceChildren(
        createBookmarkIcon(added),
        el('span', { text: added ? 'Збережено' : 'Зберегти' })
      );
    }

    updateCounts();
    showToast(added ? 'Додано в збережені' : 'Видалено зі збережених');
    announce(added ? `Збережено: ${item.title}` : `Видалено зі збережених: ${item.title}`);

    if (state.onlySaved) {
      renderFeed();
    }
  }

  /* Render feed grid / empty / error states */
  function renderFeed({ announceCount = false } = {}) {
    if (state.loading) return;

    if (state.loadError) {
      dom.newsGrid.hidden = true;
      dom.newsGrid.replaceChildren();
      dom.loadMoreWrap.hidden = true;
      dom.feedCount.textContent = 'Недоступно';
      dom.stateContainer.hidden = false;
      dom.stateContainer.classList.add('is-error');

      const isFileProto = window.location.protocol === 'file:';
      const children = [
        el('div', { className: 'state-emoji', 'aria-hidden': 'true', text: '⚠️' }),
        el('h3', { className: 'state-title', text: 'Не вдалося завантажити стрічку новин' }),
        el('p', {
          className: 'state-text',
          text: isFileProto
            ? 'Браузери блокують запити fetch() при відкритті HTML напряму через file://. Запустіть локальний HTTP-сервер у папці web:'
            : `Деталі: ${state.loadError}. Переконайтеся, що файл data/items.json існує та доступний.`,
        }),
      ];

      if (isFileProto) {
        children.push(el('code', { className: 'state-code', text: 'python -m http.server 8000' }));
      }

      children.push(
        el('button', {
          type: 'button',
          className: 'btn btn-primary',
          text: 'Спробувати ще раз',
          onClick: loadAllData,
        })
      );

      dom.stateContainer.replaceChildren(...children);
      return;
    }

    dom.stateContainer.classList.remove('is-error');
    const filtered = getFilteredItems();
    state.filteredCache = filtered;

    if (filtered.length === 0) {
      dom.newsGrid.hidden = true;
      dom.newsGrid.replaceChildren();
      dom.loadMoreWrap.hidden = true;
      dom.feedCount.textContent = '0 новин';
      dom.stateContainer.hidden = false;

      const activeSavedCount = state.items.reduce(
        (acc, it) => acc + (state.bookmarks.has(it.id) ? 1 : 0),
        0
      );
      if (state.onlySaved && activeSavedCount === 0) {
        dom.stateContainer.replaceChildren(
          el('div', { className: 'state-emoji', 'aria-hidden': 'true', text: '🔖' }),
          el('h3', { className: 'state-title', text: 'Немає збережених новин' }),
          el('p', {
            className: 'state-text',
            text: 'Натисніть «Зберегти» на будь-якій картці, щоб повернутися до неї пізніше. Закладки зберігаються у вашому браузері.',
          }),
          el('button', {
            type: 'button',
            className: 'btn btn-secondary',
            text: 'Показати всі новини',
            onClick: resetFilters,
          })
        );
      } else if (state.items.length === 0) {
        dom.stateContainer.replaceChildren(
          el('div', { className: 'state-emoji', 'aria-hidden': 'true', text: '📡' }),
          el('h3', { className: 'state-title', text: 'Стрічка поки порожня' }),
          el('p', {
            className: 'state-text',
            text: 'Дані ще не зібрано. Запустіть колектор або оновіть сторінку пізніше.',
          }),
          el('button', {
            type: 'button',
            className: 'btn btn-secondary',
            text: 'Оновити',
            onClick: loadAllData,
          })
        );
      } else {
        dom.stateContainer.replaceChildren(
          el('div', { className: 'state-emoji', 'aria-hidden': 'true', text: '🔎' }),
          el('h3', { className: 'state-title', text: 'Нічого не знайдено за вашим фільтром' }),
          el('p', {
            className: 'state-text',
            text: 'Спробуйте змінити пошуковий запит або скинути частину активних фільтрів.',
          }),
          el('button', {
            type: 'button',
            className: 'btn btn-primary',
            text: 'Скинути фільтри',
            onClick: resetFilters,
          })
        );
      }

      if (announceCount) announce('Нічого не знайдено', 250);
      return;
    }

    dom.stateContainer.hidden = true;
    dom.newsGrid.hidden = false;

    const toShow = filtered.slice(0, state.visibleCount);
    const frag = document.createDocumentFragment();
    for (const item of toShow) {
      frag.appendChild(createNewsCard(item));
    }
    dom.newsGrid.replaceChildren(frag);

    const remaining = filtered.length - toShow.length;
    if (remaining > 0) {
      dom.feedCount.textContent = `Показано ${toShow.length} з ${filtered.length}`;
      dom.loadMoreWrap.hidden = false;
      const batch = Math.min(PAGE_SIZE, remaining);
      dom.loadMoreBtn.textContent = `Показати ще (${remaining})`;
      dom.loadMoreHint.textContent = `Дозавантажить наступні ${batch} з ${remaining} прихованих карток`;
    } else {
      dom.feedCount.textContent = formatNewsCount(filtered.length);
      dom.loadMoreWrap.hidden = true;
    }

    if (announceCount) {
      announce(`Знайдено ${formatNewsCount(filtered.length)}`, 280);
    }
  }

  function resetFilters() {
    state.category = 'all';
    state.query = '';
    state.onlyHot = false;
    state.onlyFree = false;
    state.onlySaved = false;
    state.visibleCount = PAGE_SIZE;
    dom.searchInput.value = '';
    hapticSelect();
    updateCounts();
    updateFilterUrl();
    renderFeed({ announceCount: true });
  }

  /* Render Sources Health Modal */
  function renderSourcesDialogContent() {
    if (!state.meta) {
      dom.sourcesDialogSubtitle.textContent = state.loadError
        ? 'Метадані недоступні через помилку завантаження'
        : 'Файл meta.json не знайдено';
      dom.sourcesSummary.replaceChildren();
      dom.sourcesListWrap.replaceChildren(
        el('p', {
          className: 'state-text',
          text: 'Щоб побачити стан кожного RSS/API-джерела, переконайтеся, що згенеровано web/data/meta.json.',
        })
      );
      return;
    }

    const meta = state.meta;
    const sources = Array.isArray(meta.sources) ? meta.sources : [];
    const okCount = Number.isFinite(Number(meta.sources_ok))
      ? Number(meta.sources_ok)
      : sources.filter((s) => s.ok).length;
    const checkedCount = Number.isFinite(Number(meta.sources_checked))
      ? Number(meta.sources_checked)
      : sources.length;
    const errCount = Math.max(0, checkedCount - okCount);
    const updatedLabel = meta.updated_at ? formatAbsoluteTime(meta.updated_at) : 'невідомо';

    dom.sourcesDialogSubtitle.textContent = `Остання перевірка: ${updatedLabel} (${formatRelativeTime(meta.updated_at)})`;

    dom.sourcesSummary.replaceChildren(
      el('div', { className: 'source-kpi' },
        el('span', { className: 'source-kpi-label', text: 'Працюють' }),
        el('span', { className: 'source-kpi-val', text: `${okCount} / ${checkedCount}` })
      ),
      el('div', { className: 'source-kpi' },
        el('span', { className: 'source-kpi-label', text: 'З помилкою' }),
        el('span', { className: 'source-kpi-val', text: String(errCount) })
      ),
      el('div', { className: 'source-kpi' },
        el('span', { className: 'source-kpi-label', text: 'Новин у базі' }),
        el('span', { className: 'source-kpi-val', text: String(meta.total_items ?? state.items.length) })
      )
    );

    if (sources.length === 0) {
      dom.sourcesListWrap.replaceChildren(
        el('p', { className: 'state-text', text: 'Список перевірених джерел порожній.' })
      );
      return;
    }

    const list = el('ul', { className: 'sources-list', role: 'list' });
    for (const src of sources) {
      const ok = Boolean(src.ok);
      const count = Number.isFinite(Number(src.count)) ? Number(src.count) : 0;
      const errText = typeof src.error === 'string' && src.error.trim() ? src.error.trim() : '';

      const row = el(
        'li',
        { className: `source-row ${ok ? '' : 'is-err'}`.trim() },
        el('div', { className: 'source-row-top' },
          el('span', { className: 'source-row-name' },
            el('span', { 'aria-hidden': 'true', text: ok ? '✅' : '❌' }),
            el('span', { text: typeof src.name === 'string' && src.name ? src.name : src.id || 'Джерело' })
          ),
          el('span', { className: 'source-row-meta' },
            el('span', { text: formatNewsCount(count) }),
            el('span', { className: `source-status-tag ${ok ? 'ok' : 'err'}`, text: ok ? 'OK' : 'Помилка' })
          )
        ),
        !ok && errText ? el('p', { className: 'source-error-msg', text: errText }) : null
      );
      list.appendChild(row);
    }

    dom.sourcesListWrap.replaceChildren(list);
  }

  function openSourcesDialog() {
    renderSourcesDialogContent();
    if (!dom.sourcesDialog.open) {
      dom.sourcesDialog.showModal();
    }
  }

  function openTelegramDialog() {
    if (!dom.telegramDialog.open) {
      dom.telegramDialog.showModal();
    }
  }

  /* Event bindings */
  function bindEvents() {
    dom.themeToggle.addEventListener('click', toggleTheme);
    dom.sourcesBtn.addEventListener('click', openSourcesDialog);
    dom.statusPillBtn.addEventListener('click', openSourcesDialog);
    dom.footerSourcesBtn.addEventListener('click', openSourcesDialog);
    dom.telegramSetupBtn.addEventListener('click', openTelegramDialog);
    dom.telegramLink.addEventListener('click', (event) => openExternalLink(event, dom.telegramLink.getAttribute('href')));
    dom.footerRepoLink.addEventListener('click', (event) => openExternalLink(event, dom.footerRepoLink.getAttribute('href')));
    dom.telegramReadmeLink.addEventListener('click', (event) => openExternalLink(event, dom.telegramReadmeLink.getAttribute('href')));
    dom.resetFiltersBtn.addEventListener('click', resetFilters);

    // Sync color scheme changes across tabs
    window.addEventListener('storage', (event) => {
      if (event.key === STORAGE_KEYS.theme) {
        const meta = getSchemeMeta();
        if (!meta) return;
        const tgFallback = tgWebApp && (tgWebApp.colorScheme === 'light' || tgWebApp.colorScheme === 'dark')
          ? tgWebApp.colorScheme
          : 'dark';
        meta.content = event.newValue === 'light' || event.newValue === 'dark' ? event.newValue : tgFallback;
        syncThemeColorMeta();
      } else if (event.key === STORAGE_KEYS.bookmarks) {
        state.bookmarks = loadBookmarks();
        updateCounts();
        renderFeed();
      }
    });

    // Category buttons (both hero stats cards and toolbar pills)
    const selectCategory = (cat) => {
      const normalized = cat && (cat === 'all' || Object.hasOwn(CATEGORY_META, cat)) ? cat : 'all';
      if (state.category === normalized && normalized !== 'all') {
        state.category = 'all';
      } else {
        state.category = normalized;
      }
      state.visibleCount = PAGE_SIZE;
      hapticSelect();
      updateCounts();
      updateFilterUrl();
      renderFeed({ announceCount: true });
    };

    for (const card of document.querySelectorAll('[data-category-card]')) {
      card.addEventListener('click', () => selectCategory(card.dataset.categoryCard));
    }
    for (const pill of document.querySelectorAll('[data-category]')) {
      pill.addEventListener('click', () => selectCategory(pill.dataset.category));
    }

    // Toggle chips
    dom.toggleHot.addEventListener('click', () => {
      state.onlyHot = !state.onlyHot;
      state.visibleCount = PAGE_SIZE;
      hapticSelect();
      updateCounts();
      updateFilterUrl();
      renderFeed({ announceCount: true });
    });
    dom.toggleFree.addEventListener('click', () => {
      state.onlyFree = !state.onlyFree;
      state.visibleCount = PAGE_SIZE;
      hapticSelect();
      updateCounts();
      updateFilterUrl();
      renderFeed({ announceCount: true });
    });
    dom.toggleSaved.addEventListener('click', () => {
      state.onlySaved = !state.onlySaved;
      state.visibleCount = PAGE_SIZE;
      hapticSelect();
      updateCounts();
      updateFilterUrl();
      renderFeed({ announceCount: true });
    });

    // Instant search
    dom.searchInput.addEventListener('input', () => {
      state.query = dom.searchInput.value;
      state.visibleCount = PAGE_SIZE;
      updateCounts();
      scheduleFilterUrlUpdate();
      renderFeed({ announceCount: true });
    });

    dom.searchClear.addEventListener('click', () => {
      state.query = '';
      dom.searchInput.value = '';
      state.visibleCount = PAGE_SIZE;
      updateCounts();
      updateFilterUrl();
      renderFeed({ announceCount: true });
      dom.searchInput.focus();
    });

    // Sort select
    dom.sortSelect.addEventListener('change', () => {
      state.sort = dom.sortSelect.value === 'score' ? 'score' : 'newest';
      state.visibleCount = PAGE_SIZE;
      updateFilterUrl();
      renderFeed({ announceCount: true });
    });

    // Pagination / load more
    dom.loadMoreBtn.addEventListener('click', () => {
      state.visibleCount += PAGE_SIZE;
      renderFeed();
    });

    // Global keyboard shortcuts: '/' focuses search, 'Esc' clears focused search
    document.addEventListener('keydown', (event) => {
      const anyDialogOpen = document.querySelector('dialog[open]') !== null;
      if (anyDialogOpen) return;

      const target = event.target;
      const isEditing = target instanceof HTMLElement && (
        target.isContentEditable ||
        target.tagName === 'INPUT' ||
        target.tagName === 'TEXTAREA' ||
        target.tagName === 'SELECT'
      );

      if (event.key === '/' && !isEditing && !event.ctrlKey && !event.metaKey && !event.altKey) {
        event.preventDefault();
        dom.searchInput.focus();
        dom.searchInput.select();
      } else if (event.key === 'Escape' && target === dom.searchInput && dom.searchInput.value) {
        event.preventDefault();
        state.query = '';
        dom.searchInput.value = '';
        state.visibleCount = PAGE_SIZE;
        updateCounts();
        updateFilterUrl();
        renderFeed({ announceCount: true });
      }
    });

    // Refresh relative timestamps once a minute
    setInterval(() => {
      if (state.loading || state.loadError) return;
      updateHeaderStatus();
      for (const timeEl of document.querySelectorAll('time.card-time[datetime]')) {
        timeEl.textContent = formatRelativeTime(timeEl.getAttribute('datetime'));
      }
    }, 60_000);

    // Keep system color scheme listener clean per modern dark mode guidance
    window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => {
      syncThemeColorMeta();
    });
  }

  /* Boot */
  initTelegramMiniApp();
  initBrandLogo();
  syncThemeColorMeta();
  applyFiltersFromUrl();
  updateCounts();
  setupDialogBehaviors();
  setupToolbarKeyboardFallback();
  bindEvents();
  loadAllData();
})();
