/**
 * AI Radar — Zero-dependency Cloudflare Worker for @ai_radar_ua_news_bot
 *
 * Serves instant 24/7 Telegram commands and inline pagination backed by
 * live items.json / meta.json with 60-second in-memory + edge caching.
 */

export const DEFAULT_DATA_URL = 'https://denyysss.github.io/ai-radar/data/items.json';
export const DEFAULT_MINI_APP_URL = 'https://denyysss.github.io/ai-radar/';
export const PAGE_SIZE = 5;
export const CACHE_TTL_MS = 60_000;
export const TELEGRAM_MAX_LENGTH = 4096;
const SAFE_MAX_LENGTH = 3900;
const MAX_URL_LENGTH = 2048;

const FILTER_ALIASES = Object.freeze({
  free: 'free',
  release: 'release',
  releases: 'release',
  limit: 'limits',
  limits: 'limits',
  course: 'course',
  courses: 'course',
  freebie: 'freebie',
  freebies: 'freebie',
  hot: 'hot',
  top: 'top',
  latest: 'latest',
  find: 'find',
  search: 'find',
});

const CALLBACK_FILTERS = new Set([
  'free',
  'release',
  'limits',
  'course',
  'freebie',
  'hot',
  'top',
  'latest',
]);

const FILTER_META = Object.freeze({
  free: {
    title: '🆓 Безкоштовні AI-інструменти та API',
    shortLabel: '🆓 Безкоштовно',
    empty: 'Наразі безкоштовних матеріалів не знайдено.',
  },
  release: {
    title: '🚀 Останні релізи моделей і фреймворків',
    shortLabel: '🚀 Релізи',
    empty: 'Наразі релізів не знайдено.',
  },
  limits: {
    title: '⚡ Ліміти, квоти та free tier',
    shortLabel: '⚡ Ліміти',
    empty: 'Наразі новин про ліміти не знайдено.',
  },
  course: {
    title: '🎓 Безкоштовні курси та навчання',
    shortLabel: '🎓 Курси',
    empty: 'Наразі курсів не знайдено.',
  },
  freebie: {
    title: '🎁 Халява, промо та кредити',
    shortLabel: '🎁 Халява',
    empty: 'Наразі бонусів і промо не знайдено.',
  },
  hot: {
    title: '🔥 Гарячі матеріали (70+ балів)',
    shortLabel: '🔥 Гаряче',
    empty: 'Наразі гарячих матеріалів (70+) не знайдено.',
  },
  top: {
    title: '🏆 Топ матеріалів за рейтингом',
    shortLabel: '🏆 Топ',
    empty: 'Список матеріалів порожній.',
  },
  latest: {
    title: '🕒 Найсвіжіші оновлення AI Radar',
    shortLabel: '🕒 Свіже',
    empty: 'Список матеріалів порожній.',
  },
  find: {
    title: '🔎 Результати пошуку',
    shortLabel: '🔎 Пошук',
    empty: 'За цим запитом нічого не знайдено.',
  },
});

const CATEGORY_EMOJI = Object.freeze({
  release: '🚀',
  limits: '⚡',
  course: '🎓',
  freebie: '🎁',
});

const JSON_HEADERS = Object.freeze({
  'content-type': 'application/json; charset=utf-8',
  'cache-control': 'no-store',
  'x-content-type-options': 'nosniff',
});

const encoder = new TextEncoder();

// Per-isolate in-memory JSON cache keyed by URL.
const jsonCache = new Map();

/**
 * Clear in-memory JSON cache (useful in unit tests).
 */
export function resetCache() {
  jsonCache.clear();
}

/**
 * Escape text strictly for Telegram HTML parse_mode and href attributes.
 */
export function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/**
 * Validate an external URL (http/https only, <= 2048 chars, no control chars).
 */
export function sanitizeUrl(rawUrl, { httpsOnly = false } = {}) {
  if (typeof rawUrl !== 'string') return null;
  const trimmed = rawUrl.trim();
  if (!trimmed || trimmed.length > MAX_URL_LENGTH) return null;
  if (/[\u0000-\u001F\u007F\s]/.test(trimmed)) return null;
  try {
    const parsed = new URL(trimmed);
    const allowed = httpsOnly
      ? parsed.protocol === 'https:'
      : parsed.protocol === 'http:' || parsed.protocol === 'https:';
    if (!allowed || !parsed.hostname) return null;
    if (parsed.href.length > MAX_URL_LENGTH) return null;
    return parsed.href;
  } catch {
    return null;
  }
}

/**
 * Constant-time string comparison over UTF-8 bytes.
 */
export function timingSafeEqual(a, b) {
  const bytesA = encoder.encode(typeof a === 'string' ? a : '');
  const bytesB = encoder.encode(typeof b === 'string' ? b : '');
  const maxLen = Math.max(bytesA.length, bytesB.length);
  let diff = bytesA.length ^ bytesB.length;
  for (let i = 0; i < maxLen; i += 1) {
    const x = i < bytesA.length ? bytesA[i] : 0;
    const y = i < bytesB.length ? bytesB[i] : 0;
    diff |= x ^ y;
  }
  return diff === 0;
}

/**
 * Parse a Telegram bot command, stripping optional @botname suffix.
 */
export function parseCommand(text) {
  if (typeof text !== 'string') return null;
  const trimmed = text.trimStart();
  if (!trimmed.startsWith('/')) return null;
  const match = /^\/([a-zA-Z0-9_]+)(?:@([a-zA-Z0-9_]+))?(?:\s+([\s\S]*))?$/.exec(trimmed);
  if (!match) return null;
  return {
    command: match[1].toLowerCase(),
    botUsername: match[2] ? match[2].toLowerCase() : null,
    args: (match[3] ?? '').trim(),
  };
}

/**
 * Parse comma-separated ALLOWED_CHAT_IDS env value into a Set or null.
 */
export function parseAllowedChatIds(raw) {
  if (typeof raw !== 'string' || !raw.trim()) return null;
  const ids = raw
    .split(',')
    .map((part) => part.trim())
    .filter(Boolean);
  return ids.length > 0 ? new Set(ids) : null;
}

/**
 * Check whether a chat ID is permitted under the optional allowlist.
 */
export function isChatAllowed(chatId, allowedSet) {
  if (!allowedSet || allowedSet.size === 0) return true;
  if (chatId === null || chatId === undefined) return false;
  return allowedSet.has(String(chatId));
}

function parseTimestamp(value) {
  if (typeof value !== 'string' || !value) return 0;
  const ms = Date.parse(value);
  return Number.isFinite(ms) ? ms : 0;
}

function normalizeScore(item) {
  const score = Number(item?.score);
  return Number.isFinite(score) ? score : 0;
}

function sortNewest(a, b) {
  const timeDiff = parseTimestamp(b?.published_at || b?.collected_at) - parseTimestamp(a?.published_at || a?.collected_at);
  if (timeDiff !== 0) return timeDiff;
  return normalizeScore(b) - normalizeScore(a);
}

function sortByScore(a, b) {
  const scoreDiff = normalizeScore(b) - normalizeScore(a);
  if (scoreDiff !== 0) return scoreDiff;
  return parseTimestamp(b?.published_at || b?.collected_at) - parseTimestamp(a?.published_at || a?.collected_at);
}

function collapseWhitespace(value) {
  return String(value ?? '').replace(/\s+/g, ' ').trim();
}

function truncateText(value, maxLen) {
  const clean = collapseWhitespace(value);
  if (clean.length <= maxLen) return clean;
  if (maxLen <= 1) return '…';
  return `${clean.slice(0, maxLen - 1).trimEnd()}…`;
}

function formatShortDate(iso) {
  const ms = parseTimestamp(iso);
  if (!ms) return '';
  const d = new Date(ms);
  const dd = String(d.getUTCDate()).padStart(2, '0');
  const mm = String(d.getUTCMonth() + 1).padStart(2, '0');
  return `${dd}.${mm}`;
}

function formatUpdatedAt(iso) {
  const ms = parseTimestamp(iso);
  if (!ms) return 'невідомо';
  try {
    return new Intl.DateTimeFormat('uk-UA', {
      timeZone: 'Europe/Kyiv',
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    }).format(new Date(ms));
  } catch {
    return new Date(ms).toISOString().slice(0, 16).replace('T', ' ') + ' UTC';
  }
}

/**
 * Filter and sort radar items according to the requested view/command.
 */
export function filterItems(items, rawFilter, query = '') {
  const list = Array.isArray(items) ? items : [];
  const filter = FILTER_ALIASES[String(rawFilter ?? '').toLowerCase()] ?? 'latest';

  switch (filter) {
    case 'free':
      return list.filter((item) => item?.is_free === true).sort(sortNewest);
    case 'release':
    case 'limits':
    case 'course':
    case 'freebie':
      return list.filter((item) => item?.category === filter).sort(sortNewest);
    case 'hot':
      return list.filter((item) => item?.is_hot === true).sort(sortByScore);
    case 'top':
      return [...list].sort(sortByScore);
    case 'latest':
      return [...list].sort(sortNewest);
    case 'find': {
      const needle = collapseWhitespace(query).toLowerCase();
      if (!needle) return [];
      return list
        .filter((item) => {
          const tags = Array.isArray(item?.tags) ? item.tags.join(' ') : '';
          const haystack = [
            item?.title,
            item?.original_title,
            item?.summary,
            item?.source,
            tags,
          ]
            .filter((part) => typeof part === 'string')
            .join(' ')
            .toLowerCase();
          return haystack.includes(needle);
        })
        .sort(sortByScore);
    }
    default:
      return [...list].sort(sortNewest);
  }
}

/**
 * Build a validated Mini App deep-link URL for the active filter.
 */
export function buildDeepLink(miniAppUrl, rawFilter = null) {
  const base = sanitizeUrl(miniAppUrl, { httpsOnly: false }) ?? DEFAULT_MINI_APP_URL;
  const filter = rawFilter ? FILTER_ALIASES[String(rawFilter).toLowerCase()] : null;
  try {
    const url = new URL(base);
    if (filter === 'free') {
      url.searchParams.set('free', '1');
    } else if (filter === 'hot') {
      url.searchParams.set('hot', '1');
    } else if (
      filter === 'release' ||
      filter === 'limits' ||
      filter === 'course' ||
      filter === 'freebie'
    ) {
      url.searchParams.set('category', filter);
    }
    return sanitizeUrl(url.href, { httpsOnly: false }) ?? DEFAULT_MINI_APP_URL;
  } catch {
    return DEFAULT_MINI_APP_URL;
  }
}

/**
 * Build an inline button opening the Mini App:
 * - private chat + https URL -> web_app button
 * - group / supergroup / channel -> url button (Telegram rejects web_app in groups)
 */
export function buildMiniAppButton(label, targetUrl, chatType = 'private') {
  const safeUrl = sanitizeUrl(targetUrl, { httpsOnly: false }) ?? DEFAULT_MINI_APP_URL;
  const isPrivate = chatType === 'private';
  if (isPrivate && safeUrl.startsWith('https://')) {
    return { text: label, web_app: { url: safeUrl } };
  }
  return { text: label, url: safeUrl };
}

function quickLabel(filter, activeFilter) {
  const label = FILTER_META[filter].shortLabel;
  return filter === activeFilter ? `• ${label}` : label;
}

/**
 * Build inline keyboard with optional pagination, quick category filters, and Mini App button.
 */
export function buildFilterKeyboard({
  activeFilter = null,
  page = 1,
  totalPages = 1,
  miniAppUrl = DEFAULT_MINI_APP_URL,
  chatType = 'private',
  includePagination = true,
} = {}) {
  const rows = [];
  const normalizedFilter = activeFilter ? FILTER_ALIASES[activeFilter] ?? null : null;

  if (includePagination && normalizedFilter && CALLBACK_FILTERS.has(normalizedFilter) && totalPages > 1) {
    const navRow = [];
    if (page > 1) {
      navRow.push({
        text: '⬅️ Назад',
        callback_data: `f:${normalizedFilter}:${page - 1}`,
      });
    }
    navRow.push({
      text: `${page}/${totalPages}`,
      callback_data: 'noop',
    });
    if (page < totalPages) {
      navRow.push({
        text: 'Далі ➡️',
        callback_data: `f:${normalizedFilter}:${page + 1}`,
      });
    }
    rows.push(navRow);
  }

  rows.push([
    { text: quickLabel('free', normalizedFilter), callback_data: 'f:free:1' },
    { text: quickLabel('release', normalizedFilter), callback_data: 'f:release:1' },
    { text: quickLabel('limits', normalizedFilter), callback_data: 'f:limits:1' },
  ]);
  rows.push([
    { text: quickLabel('course', normalizedFilter), callback_data: 'f:course:1' },
    { text: quickLabel('freebie', normalizedFilter), callback_data: 'f:freebie:1' },
    { text: quickLabel('hot', normalizedFilter), callback_data: 'f:hot:1' },
    { text: quickLabel('top', normalizedFilter), callback_data: 'f:top:1' },
  ]);

  const openLabel = chatType === 'private' ? '📱 Відкрити AI Radar' : '🌐 Відкрити AI Radar';
  const deepLink = buildDeepLink(miniAppUrl, normalizedFilter);
  rows.push([buildMiniAppButton(openLabel, deepLink, chatType)]);

  return { inline_keyboard: rows };
}

function buildWelcomeText() {
  return [
    '<b>👋 Вітаю в AI Radar!</b>',
    'Свіжі релізи AI-моделей, скидання лімітів, безкоштовні курси, API та халява — миттєво прямо в Telegram.',
    '',
    '<b>Команди:</b>',
    '/free — безкоштовні інструменти та API',
    '/releases — нові релізи моделей і фреймворків',
    '/limits — ліміти, квоти й free tier',
    '/courses — безкоштовні курси та навчання',
    '/freebies — халява, промо та кредити',
    '/hot — гарячі новини (70+ балів)',
    '/top — топ за рейтингом',
    '/latest — найсвіжіші оновлення',
    '/find <i>запит</i> — пошук (напр. <code>/find claude</code>)',
    '/stats — статистика радару',
    '',
    'Обери розділ кнопкою нижче або відкрий Mini App 👇',
  ].join('\n');
}

function renderItemBlock(item, index, { titleMax = 140, summaryMax = 130 } = {}) {
  const titleText = escapeHtml(truncateText(item?.title || item?.original_title || 'Без назви', titleMax));
  const safeUrl = sanitizeUrl(item?.url, { httpsOnly: false });
  const badges = [];
  if (item?.is_hot === true) badges.push('🔥');
  if (item?.is_free === true) badges.push('🆓');
  const catEmoji = CATEGORY_EMOJI[item?.category];
  if (badges.length === 0 && catEmoji) badges.push(catEmoji);
  const badgePrefix = badges.length > 0 ? `${badges.join('')} ` : '';

  const headline = safeUrl
    ? `${index}. ${badgePrefix}<a href="${escapeHtml(safeUrl)}">${titleText}</a>`
    : `${index}. ${badgePrefix}<b>${titleText}</b>`;

  const metaParts = [];
  const source = truncateText(item?.source || '', 48);
  if (source) metaParts.push(`<i>${escapeHtml(source)}</i>`);
  const score = normalizeScore(item);
  if (score > 0) metaParts.push(`${score} б.`);
  const dateLabel = formatShortDate(item?.published_at || item?.collected_at);
  if (dateLabel) metaParts.push(dateLabel);

  const lines = [headline];
  if (metaParts.length > 0) {
    lines.push(`   ${metaParts.join(' · ')}`);
  }

  if (summaryMax > 0) {
    const rawSummary = collapseWhitespace(item?.summary);
    const isGenericPlaceholder = /^оновлення з джерела\s/i.test(rawSummary);
    if (rawSummary && !isGenericPlaceholder) {
      lines.push(`   ${escapeHtml(truncateText(rawSummary, summaryMax))}`);
    }
  }

  return lines.join('\n');
}

/**
 * Format a compact paginated list of items (always well under Telegram's 4096-char limit).
 */
export function formatItemsPage(
  items,
  {
    filter = 'latest',
    page = 1,
    pageSize = PAGE_SIZE,
    miniAppUrl = DEFAULT_MINI_APP_URL,
    chatType = 'private',
    query = '',
  } = {}
) {
  const list = Array.isArray(items) ? items : [];
  const normalizedFilter = FILTER_ALIASES[String(filter ?? '').toLowerCase()] ?? 'latest';
  const meta = FILTER_META[normalizedFilter] ?? FILTER_META.latest;
  const size = Math.max(1, Number.isFinite(pageSize) ? Math.floor(pageSize) : PAGE_SIZE);
  const totalItems = list.length;
  const totalPages = Math.max(1, Math.ceil(totalItems / size));
  const requestedPage = Number.isFinite(Number(page)) ? Math.floor(Number(page)) : 1;
  const currentPage = Math.min(Math.max(1, requestedPage), totalPages);
  const includePagination = normalizedFilter !== 'find' && totalPages > 1;

  const replyMarkup = buildFilterKeyboard({
    activeFilter: normalizedFilter,
    page: currentPage,
    totalPages,
    miniAppUrl,
    chatType,
    includePagination,
  });

  const cleanQuery = truncateText(query, 80);
  const heading =
    normalizedFilter === 'find' && cleanQuery
      ? `<b>${meta.title}: «${escapeHtml(cleanQuery)}»</b>`
      : `<b>${meta.title}</b>`;

  if (totalItems === 0) {
    return {
      text: `${heading}\n\n${meta.empty}`,
      reply_markup: replyMarkup,
      page: 1,
      totalPages: 1,
      totalItems: 0,
    };
  }

  const start = (currentPage - 1) * size;
  const slice = list.slice(start, start + size);
  const subtitle =
    totalPages > 1
      ? `${heading} (${totalItems} · стор. ${currentPage}/${totalPages})`
      : `${heading} (${totalItems})`;

  // Progressive compaction tiers keep HTML valid and strictly under 3900 chars.
  const tiers = [
    { titleMax: 150, summaryMax: 130 },
    { titleMax: 110, summaryMax: 70 },
    { titleMax: 85, summaryMax: 0 },
    { titleMax: 60, summaryMax: 0 },
  ];

  let finalText = '';
  for (const tier of tiers) {
    const blocks = slice.map((item, idx) => renderItemBlock(item, start + idx + 1, tier));
    const candidate = `${subtitle}\n\n${blocks.join('\n\n')}`;
    finalText = candidate;
    if (candidate.length <= SAFE_MAX_LENGTH) break;
  }

  // Final safety net in case of extraordinary URL/entity lengths.
  if (finalText.length > SAFE_MAX_LENGTH) {
    const fallbackBlocks = slice.map((item, idx) => {
      const titleText = escapeHtml(truncateText(item?.title || item?.original_title || 'Без назви', 45));
      return `${start + idx + 1}. <b>${titleText}</b>`;
    });
    finalText = `${subtitle}\n\n${fallbackBlocks.join('\n')}`;
  }

  return {
    text: finalText,
    reply_markup: replyMarkup,
    page: currentPage,
    totalPages,
    totalItems,
  };
}

/**
 * Format /stats response from live items.json and optional meta.json.
 */
export function formatStats(
  items,
  meta = null,
  { miniAppUrl = DEFAULT_MINI_APP_URL, chatType = 'private' } = {}
) {
  const list = Array.isArray(items) ? items : [];
  const counts = {
    release: 0,
    limits: 0,
    course: 0,
    freebie: 0,
    free: 0,
    hot: 0,
  };

  for (const item of list) {
    if (item?.category === 'release') counts.release += 1;
    else if (item?.category === 'limits') counts.limits += 1;
    else if (item?.category === 'course') counts.course += 1;
    else if (item?.category === 'freebie') counts.freebie += 1;
    if (item?.is_free === true) counts.free += 1;
    if (item?.is_hot === true) counts.hot += 1;
  }

  const total = list.length > 0 ? list.length : Number(meta?.total_items) || 0;
  const lines = [
    '<b>📊 Статистика AI Radar</b>',
    '',
    `Усього матеріалів: <b>${total}</b>`,
    `🚀 Релізи: <b>${counts.release}</b>`,
    `⚡ Ліміти та free tier: <b>${counts.limits}</b>`,
    `🎓 Курси: <b>${counts.course}</b>`,
    `🎁 Халява та кредити: <b>${counts.freebie}</b>`,
    `🆓 Безкоштовно: <b>${counts.free}</b>`,
    `🔥 Гаряче (70+ балів): <b>${counts.hot}</b>`,
  ];

  if (meta && Number.isFinite(Number(meta.sources_ok)) && Number.isFinite(Number(meta.sources_checked))) {
    lines.push('');
    lines.push(`Джерела: <b>${meta.sources_ok}/${meta.sources_checked}</b> онлайн`);
  }
  if (meta?.updated_at) {
    lines.push(`Оновлено: <i>${escapeHtml(formatUpdatedAt(meta.updated_at))}</i>`);
  }

  return {
    text: lines.join('\n'),
    parse_mode: 'HTML',
    link_preview_options: { is_disabled: true },
    reply_markup: buildFilterKeyboard({
      activeFilter: null,
      page: 1,
      totalPages: 1,
      miniAppUrl,
      chatType,
      includePagination: false,
    }),
  };
}

function buildMessagePayload(text, replyMarkup) {
  return {
    text,
    parse_mode: 'HTML',
    link_preview_options: { is_disabled: true },
    reply_markup: replyMarkup,
  };
}

/**
 * Pure command dispatcher. Returns a Telegram sendMessage payload (without chat_id)
 * or null when the message should be ignored.
 */
export function handleCommand(
  rawText,
  items,
  {
    meta = null,
    miniAppUrl = DEFAULT_MINI_APP_URL,
    chatType = 'private',
    expectedBotUsername = null,
    page = 1,
  } = {}
) {
  const parsed = parseCommand(rawText);
  if (!parsed) return null;

  // In group chats, ignore commands explicitly addressed to another bot.
  if (
    expectedBotUsername &&
    parsed.botUsername &&
    parsed.botUsername !== expectedBotUsername.toLowerCase()
  ) {
    return null;
  }

  const { command, args } = parsed;

  if (command === 'start' || command === 'help') {
    return buildMessagePayload(
      buildWelcomeText(),
      buildFilterKeyboard({
        activeFilter: null,
        page: 1,
        totalPages: 1,
        miniAppUrl,
        chatType,
        includePagination: false,
      })
    );
  }

  if (command === 'stats') {
    return formatStats(items, meta, { miniAppUrl, chatType });
  }

  if (command === 'find' || command === 'search') {
    const query = collapseWhitespace(args);
    if (!query) {
      const hint = [
        '<b>🔎 Пошук по AI Radar</b>',
        'Введи ключове слово після команди, наприклад:',
        '• <code>/find claude</code>',
        '• <code>/find oracle</code>',
        '• <code>/find api</code>',
      ].join('\n');
      return buildMessagePayload(
        hint,
        buildFilterKeyboard({
          activeFilter: null,
          miniAppUrl,
          chatType,
          includePagination: false,
        })
      );
    }

    const matches = filterItems(items, 'find', query);
    const formatted = formatItemsPage(matches, {
      filter: 'find',
      page: 1,
      pageSize: PAGE_SIZE,
      miniAppUrl,
      chatType,
      query,
    });
    return buildMessagePayload(formatted.text, formatted.reply_markup);
  }

  const filter = FILTER_ALIASES[command];
  if (filter && CALLBACK_FILTERS.has(filter)) {
    const filtered = filterItems(items, filter);
    const formatted = formatItemsPage(filtered, {
      filter,
      page,
      pageSize: PAGE_SIZE,
      miniAppUrl,
      chatType,
    });
    return buildMessagePayload(formatted.text, formatted.reply_markup);
  }

  // Unknown command: respond politely only in private chats so groups stay clean.
  if (chatType === 'private') {
    const unknownText = [
      `Невідома команда <code>/${escapeHtml(truncateText(command, 32))}</code>.`,
      'Спробуй /free, /releases, /limits, /courses, /freebies, /hot, /top, /latest, /find або натисни кнопку нижче:',
    ].join('\n');
    return buildMessagePayload(
      unknownText,
      buildFilterKeyboard({
        activeFilter: null,
        miniAppUrl,
        chatType,
        includePagination: false,
      })
    );
  }

  return null;
}

/**
 * Parse and handle inline keyboard callback_data (`f:<filter>:<page>` or `noop`).
 */
export function handleCallbackData(
  data,
  items,
  { miniAppUrl = DEFAULT_MINI_APP_URL, chatType = 'private' } = {}
) {
  if (typeof data !== 'string') return null;
  if (data === 'noop') return { noop: true };

  const match = /^f:([a-z]+):(\d{1,4})$/.exec(data);
  if (!match) return null;

  const filter = FILTER_ALIASES[match[1]];
  if (!filter || !CALLBACK_FILTERS.has(filter)) return null;

  const page = Number.parseInt(match[2], 10);
  if (!Number.isFinite(page) || page < 1) return null;

  const filtered = filterItems(items, filter);
  const formatted = formatItemsPage(filtered, {
    filter,
    page,
    pageSize: PAGE_SIZE,
    miniAppUrl,
    chatType,
  });
  return buildMessagePayload(formatted.text, formatted.reply_markup);
}

function deriveMetaUrl(dataUrl) {
  const safeData = sanitizeUrl(dataUrl, { httpsOnly: false }) ?? DEFAULT_DATA_URL;
  try {
    const url = new URL(safeData);
    if (url.pathname.endsWith('/items.json')) {
      url.pathname = url.pathname.slice(0, -'/items.json'.length) + '/meta.json';
      return url.href;
    }
    return null;
  } catch {
    return null;
  }
}

async function fetchJsonCached(url, fetchImpl = globalThis.fetch, now = Date.now()) {
  const safeUrl = sanitizeUrl(url, { httpsOnly: false });
  if (!safeUrl) {
    throw new Error('Invalid JSON data URL');
  }

  const cached = jsonCache.get(safeUrl);
  if (cached && cached.expiresAt > now) {
    return cached.data;
  }

  const response = await fetchImpl(safeUrl, {
    cf: { cacheTtl: 60 },
    headers: { Accept: 'application/json' },
  });
  if (!response.ok) {
    throw new Error(`Data fetch failed with status ${response.status}`);
  }

  const data = await response.json();
  jsonCache.set(safeUrl, { data, expiresAt: now + CACHE_TTL_MS });
  return data;
}

async function loadItems(dataUrl, fetchImpl) {
  const raw = await fetchJsonCached(dataUrl, fetchImpl);
  if (Array.isArray(raw)) return raw;
  if (Array.isArray(raw?.items)) return raw.items;
  return [];
}

async function loadMeta(dataUrl, fetchImpl) {
  const metaUrl = deriveMetaUrl(dataUrl);
  if (!metaUrl) return null;
  try {
    const raw = await fetchJsonCached(metaUrl, fetchImpl);
    return raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : null;
  } catch {
    return null;
  }
}

async function callTelegram(token, method, payload, fetchImpl = globalThis.fetch) {
  // Never include the endpoint URL or token in thrown/returned errors.
  const endpoint = `https://api.telegram.org/bot${token}/${method}`;
  let response;
  try {
    response = await fetchImpl(endpoint, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(payload),
    });
  } catch {
    return { ok: false, status: 0, description: `Telegram ${method} network error` };
  }

  let body = null;
  try {
    body = await response.json();
  } catch {
    body = null;
  }

  if (!response.ok || !body?.ok) {
    return {
      ok: false,
      status: response.status,
      description:
        typeof body?.description === 'string'
          ? body.description
          : `Telegram ${method} failed (${response.status})`,
    };
  }

  return { ok: true, status: response.status, result: body.result };
}

function jsonResponse(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: JSON_HEADERS,
  });
}

function needsDataFetch(command, chatType) {
  if (!command) return false;
  if (command === 'start' || command === 'help') return false;
  if (command === 'stats') return true;
  if (command === 'find' || command === 'search') return true;
  return Boolean(FILTER_ALIASES[command] && CALLBACK_FILTERS.has(FILTER_ALIASES[command]));
}

async function resolveSecret(value) {
  if (typeof value === 'string') return value;
  if (value && typeof value.get === 'function') {
    const resolved = await value.get();
    return typeof resolved === 'string' ? resolved : '';
  }
  return '';
}

const DEFAULT_GITHUB_REPO = 'Denyysss/ai-radar';
const DEFAULT_GITHUB_WORKFLOW = 'update-radar.yml';
const DEFAULT_GITHUB_REF = 'main';

export async function triggerGithubWorkflow(env = {}, fetchImpl = globalThis.fetch) {
  const token = (await resolveSecret(env.GITHUB_TOKEN)).trim();
  if (!token) {
    console.log('[cron] GITHUB_TOKEN not configured; skipping GitHub workflow dispatch.');
    return { ok: false, skipped: true, reason: 'GITHUB_TOKEN not configured' };
  }

  const repo = String(env.GITHUB_REPO || DEFAULT_GITHUB_REPO).trim();
  const workflow = String(env.GITHUB_WORKFLOW || DEFAULT_GITHUB_WORKFLOW).trim();
  const ref = String(env.GITHUB_REF || DEFAULT_GITHUB_REF).trim() || DEFAULT_GITHUB_REF;

  if (!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repo) || !/^[A-Za-z0-9_.-]+$/.test(workflow)) {
    return { ok: false, status: 400, reason: 'Invalid GitHub repo or workflow name' };
  }

  const endpoint = `https://api.github.com/repos/${repo}/actions/workflows/${workflow}/dispatches`;
  try {
    const response = await fetchImpl(endpoint, {
      method: 'POST',
      headers: {
        Accept: 'application/vnd.github+json',
        Authorization: `Bearer ${token}`,
        'X-GitHub-Api-Version': '2022-11-28',
        'User-Agent': 'ai-radar-bot-worker',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ ref }),
    });
    if (response.status === 204 || response.ok) {
      console.log(`[cron] Dispatched ${repo}/${workflow}@${ref} (HTTP ${response.status}).`);
      return { ok: true, status: response.status };
    }
    console.log(`[cron] Dispatch failed for ${repo}/${workflow}@${ref} (HTTP ${response.status}).`);
    return { ok: false, status: response.status, reason: `GitHub API returned HTTP ${response.status}` };
  } catch {
    console.log(`[cron] Network error while dispatching ${repo}/${workflow}@${ref}.`);
    return { ok: false, status: 0, reason: 'GitHub API network error' };
  }
}

export default {
  async scheduled(_event, env = {}, ctx) {
    const task = triggerGithubWorkflow(env, globalThis.fetch);
    if (ctx && typeof ctx.waitUntil === 'function') {
      ctx.waitUntil(task);
    } else {
      await task;
    }
  },

  async fetch(request, env = {}, _ctx) {
    const url = new URL(request.url);
    const { pathname } = url;
    const method = request.method.toUpperCase();

    if (pathname === '/' || pathname === '/health') {
      if (method === 'GET') {
        return jsonResponse({ ok: true, service: 'ai-radar-bot-worker' });
      }
      if (method === 'HEAD') {
        return new Response(null, { status: 200, headers: JSON_HEADERS });
      }
    }

    if (pathname === '/trigger') {
      if (method !== 'POST') {
        return jsonResponse({ ok: false, error: 'Method not allowed' }, 405);
      }
      const triggerSecret = await resolveSecret(env.WEBHOOK_SECRET);
      if (!triggerSecret) {
        return jsonResponse({ ok: false, error: 'WEBHOOK_SECRET required for /trigger' }, 403);
      }
      const provided = request.headers.get('X-Telegram-Bot-Api-Secret-Token') ?? '';
      if (!timingSafeEqual(provided, triggerSecret)) {
        return jsonResponse({ ok: false, error: 'Unauthorized' }, 401);
      }
      const result = await triggerGithubWorkflow(env, globalThis.fetch);
      return jsonResponse(result, result.ok ? 200 : result.skipped ? 503 : 502);
    }

    const isWebhookPath = pathname === '/webhook' || pathname === '/';
    if (!isWebhookPath) {
      return jsonResponse({ ok: false, error: 'Not found' }, 404);
    }
    if (method !== 'POST') {
      return jsonResponse({ ok: false, error: 'Method not allowed' }, 405);
    }

    const webhookSecret = await resolveSecret(env.WEBHOOK_SECRET);
    if (webhookSecret.length > 0) {
      const providedSecret = request.headers.get('X-Telegram-Bot-Api-Secret-Token') ?? '';
      if (!timingSafeEqual(providedSecret, webhookSecret)) {
        return jsonResponse({ ok: false, error: 'Unauthorized' }, 401);
      }
    }

    let update;
    try {
      update = await request.json();
    } catch {
      return jsonResponse({ ok: false, error: 'Invalid JSON' }, 400);
    }

    const token = (await resolveSecret(env.TELEGRAM_BOT_TOKEN)).trim();
    if (!token) {
      return jsonResponse({ ok: false, error: 'Bot token not configured' }, 500);
    }

    const dataUrl = sanitizeUrl(env.DATA_URL, { httpsOnly: false }) ?? DEFAULT_DATA_URL;
    const miniAppUrl = sanitizeUrl(env.MINI_APP_URL, { httpsOnly: false }) ?? DEFAULT_MINI_APP_URL;
    const allowedChats = parseAllowedChatIds(env.ALLOWED_CHAT_IDS);
    const expectedBotUsername =
      typeof env.BOT_USERNAME === 'string' && env.BOT_USERNAME.trim()
        ? env.BOT_USERNAME.trim().replace(/^@/, '')
        : null;

    // Inline keyboard button press (filter switch / pagination).
    if (update?.callback_query) {
      const cq = update.callback_query;
      const cqId = cq.id;
      const msg = cq.message;
      const chatId = msg?.chat?.id;
      const chatType = msg?.chat?.type || 'private';
      const messageId = msg?.message_id;

      if (chatId === undefined || messageId === undefined || !cqId) {
        return jsonResponse({ ok: true, ignored: true });
      }
      if (!isChatAllowed(chatId, allowedChats)) {
        return jsonResponse({ ok: true, ignored: true });
      }

      if (cq.data === 'noop') {
        await callTelegram(token, 'answerCallbackQuery', { callback_query_id: cqId });
        return jsonResponse({ ok: true });
      }

      let items;
      try {
        items = await loadItems(dataUrl, globalThis.fetch);
      } catch {
        await callTelegram(token, 'answerCallbackQuery', {
          callback_query_id: cqId,
          text: 'Не вдалося завантажити дані. Спробуй ще раз.',
          show_alert: false,
        });
        return jsonResponse({ ok: true });
      }

      const payload = handleCallbackData(cq.data, items, { miniAppUrl, chatType });
      if (!payload || payload.noop) {
        await callTelegram(token, 'answerCallbackQuery', { callback_query_id: cqId });
        return jsonResponse({ ok: true });
      }

      const editResult = await callTelegram(token, 'editMessageText', {
        chat_id: chatId,
        message_id: messageId,
        ...payload,
      });

      const notModified =
        !editResult.ok && /message is not modified/i.test(editResult.description || '');
      await callTelegram(token, 'answerCallbackQuery', {
        callback_query_id: cqId,
        ...(editResult.ok || notModified ? {} : { text: 'Не вдалося оновити повідомлення.' }),
      });

      return jsonResponse({ ok: true });
    }

    // Regular text command message.
    const message = update?.message;
    if (!message || typeof message.text !== 'string') {
      return jsonResponse({ ok: true, ignored: true });
    }

    const chatId = message.chat?.id;
    const chatType = message.chat?.type || 'private';
    if (chatId === undefined) {
      return jsonResponse({ ok: true, ignored: true });
    }
    if (!isChatAllowed(chatId, allowedChats)) {
      return jsonResponse({ ok: true, ignored: true });
    }

    const parsed = parseCommand(message.text);
    if (!parsed) {
      // Ignore non-command chatter everywhere so groups/channels never get spammed.
      return jsonResponse({ ok: true, ignored: true });
    }
    if (
      expectedBotUsername &&
      parsed.botUsername &&
      parsed.botUsername !== expectedBotUsername.toLowerCase()
    ) {
      return jsonResponse({ ok: true, ignored: true });
    }

    if (parsed.command === 'chatid') {
      const threadId = message.message_thread_id;
      const lines = [
        `🆔 <b>Chat ID:</b> <code>${escapeHtml(String(chatId))}</code>`,
        `📁 <b>Тип:</b> <code>${escapeHtml(String(chatType))}</code>`,
      ];
      if (threadId !== undefined) {
        lines.push(`🧵 <b>Topic ID:</b> <code>${escapeHtml(String(threadId))}</code>`);
      }
      await callTelegram(token, 'sendMessage', {
        chat_id: chatId,
        ...(threadId !== undefined ? { message_thread_id: threadId } : {}),
        text: lines.join('\n'),
        parse_mode: 'HTML',
      });
      return jsonResponse({ ok: true });
    }

    let items = [];
    let meta = null;
    if (needsDataFetch(parsed.command, chatType)) {
      try {
        if (parsed.command === 'stats') {
          [items, meta] = await Promise.all([
            loadItems(dataUrl, globalThis.fetch),
            loadMeta(dataUrl, globalThis.fetch),
          ]);
        } else {
          items = await loadItems(dataUrl, globalThis.fetch);
        }
      } catch {
        await callTelegram(token, 'sendMessage', {
          chat_id: chatId,
          text: '⚠️ Тимчасово не вдалося завантажити дані AI Radar. Спробуй за хвилину.',
          parse_mode: 'HTML',
        });
        return jsonResponse({ ok: true });
      }
    }

    const reply = handleCommand(message.text, items, {
      meta,
      miniAppUrl,
      chatType,
      expectedBotUsername,
    });
    if (!reply) {
      return jsonResponse({ ok: true, ignored: true });
    }

    await callTelegram(token, 'sendMessage', {
      chat_id: chatId,
      ...reply,
    });

    return jsonResponse({ ok: true });
  },
};
