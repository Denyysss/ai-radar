import assert from 'node:assert/strict';
import { describe, it, beforeEach, afterEach } from 'node:test';

import worker, {
  DEFAULT_MINI_APP_URL,
  escapeHtml,
  sanitizeUrl,
  timingSafeEqual,
  parseCommand,
  filterItems,
  formatItemsPage,
  formatStats,
  handleCommand,
  handleCallbackData,
  buildDeepLink,
  resetCache,
  triggerGithubWorkflow,
} from './worker.js';

const SAMPLE_ITEMS = [
  {
    id: '1',
    title: 'Free LLM API <script>alert(1)</script> & Credits',
    original_title: 'Free LLM API Credits',
    summary: 'Daily update on free Gemini & OpenRouter tiers <tag>.',
    url: 'https://example.com/free-api',
    source: 'Dev.to & Friends',
    category: 'limits',
    tags: ['free', 'limits', 'hot', 'oracle'],
    score: 88,
    published_at: '2026-12-23T12:00:00Z',
    is_hot: true,
    is_free: true,
  },
  {
    id: '2',
    title: 'Claude Code v2.5 Release',
    original_title: 'Claude Code v2.5 Release',
    summary: 'Faster agentic coding workflows.',
    url: 'https://anthropic.com/news/claude-code',
    source: 'Anthropic News',
    category: 'release',
    tags: ['release', 'hot', 'claude'],
    score: 95,
    published_at: '2026-12-23T11:00:00Z',
    is_hot: true,
    is_free: false,
  },
  {
    id: '3',
    title: 'Free AI Engineering Course',
    original_title: 'Free AI Engineering Course',
    summary: 'Zero-cost hands-on curriculum.',
    url: 'https://example.com/course',
    source: 'Class Central',
    category: 'course',
    tags: ['course', 'free'],
    score: 64,
    published_at: '2026-12-22T15:00:00Z',
    is_hot: false,
    is_free: true,
  },
  {
    id: '4',
    title: 'Cloud Promo Credits $100',
    original_title: 'Cloud Promo Credits',
    summary: 'Bonus credits for startups and devs.',
    url: 'javascript:alert(1)',
    source: 'HN Free Credits',
    category: 'freebie',
    tags: ['freebie', 'free'],
    score: 72,
    published_at: '2026-12-22T12:00:00Z',
    is_hot: true,
    is_free: true,
  },
  {
    id: '5',
    title: 'Llama.cpp release b13656',
    original_title: 'Llama.cpp release b13656',
    summary: 'WebGPU CI stability fix.',
    url: 'https://github.com/ggml-org/llama.cpp/releases/tag/b13656',
    source: 'llama.cpp Releases',
    category: 'release',
    tags: ['release', 'official'],
    score: 58,
    published_at: '2026-12-23T13:00:00Z',
    is_hot: false,
    is_free: false,
  },
  {
    id: '6',
    title: 'OpenAI API Rate Limit Reset',
    original_title: 'OpenAI API Rate Limit Reset',
    summary: 'Monthly quota refreshed for tier 1.',
    url: 'https://example.com/limits',
    source: 'HN: Free Tier',
    category: 'limits',
    tags: ['limits'],
    score: 70,
    published_at: '2026-12-21T10:00:00Z',
    is_hot: true,
    is_free: false,
  },
  {
    id: '7',
    title: 'Another Free Tool A',
    original_title: 'Another Free Tool A',
    summary: 'Great free tool A.',
    url: 'https://example.com/free-a',
    source: 'Dev.to',
    category: 'freebie',
    tags: ['freebie', 'free'],
    score: 55,
    published_at: '2026-12-20T10:00:00Z',
    is_hot: false,
    is_free: true,
  },
  {
    id: '8',
    title: 'Another Free Tool B',
    original_title: 'Another Free Tool B',
    summary: 'Great free tool B.',
    url: 'https://example.com/free-b',
    source: 'Dev.to',
    category: 'freebie',
    tags: ['freebie', 'free'],
    score: 50,
    published_at: '2026-12-19T10:00:00Z',
    is_hot: false,
    is_free: true,
  },
  {
    id: '9',
    title: 'Another Free Tool C',
    original_title: 'Another Free Tool C',
    summary: 'Great free tool C.',
    url: 'https://example.com/free-c',
    source: 'Dev.to',
    category: 'freebie',
    tags: ['freebie', 'free'],
    score: 48,
    published_at: '2026-12-18T10:00:00Z',
    is_hot: false,
    is_free: true,
  },
];

const SAMPLE_META = {
  updated_at: '2026-12-23T12:42:29Z',
  total_items: 9,
  sources_checked: 29,
  sources_ok: 28,
};

function flatButtons(replyMarkup) {
  return (replyMarkup?.inline_keyboard ?? []).flat();
}

describe('parseCommand', () => {
  it('parses basic, uppercase, and @botname-suffixed commands', () => {
    assert.deepEqual(parseCommand('/start'), { command: 'start', botUsername: null, args: '' });
    assert.deepEqual(parseCommand('/FREE@ai_radar_ua_news_bot'), {
      command: 'free',
      botUsername: 'ai_radar_ua_news_bot',
      args: '',
    });
    assert.deepEqual(parseCommand('  /Find@ai_radar_ua_news_bot   claude  api  '), {
      command: 'find',
      botUsername: 'ai_radar_ua_news_bot',
      args: 'claude  api',
    });
  });

  it('returns null for non-commands', () => {
    assert.equal(parseCommand('hello world'), null);
    assert.equal(parseCommand(''), null);
    assert.equal(parseCommand('/'), null);
  });
});

describe('escapeHtml and sanitizeUrl', () => {
  it('escapes HTML metacharacters', () => {
    assert.equal(
      escapeHtml('<script>"a" & <b></script>'),
      '&lt;script&gt;&quot;a&quot; &amp; &lt;b&gt;&lt;/script&gt;'
    );
  });

  it('accepts safe http/https URLs and rejects unsafe schemes and overlong URLs', () => {
    assert.equal(sanitizeUrl('https://example.com/a?b=1'), 'https://example.com/a?b=1');
    assert.equal(sanitizeUrl('http://example.com/'), 'http://example.com/');
    assert.equal(sanitizeUrl('http://example.com/', { httpsOnly: true }), null);
    assert.equal(sanitizeUrl('javascript:alert(1)'), null);
    assert.equal(sanitizeUrl('data:text/html,<script>alert(1)</script>'), null);
    assert.equal(sanitizeUrl('ftp://example.com/file'), null);
    assert.equal(sanitizeUrl(`https://example.com/${'a'.repeat(2050)}`), null);
  });
});

describe('timingSafeEqual', () => {
  it('compares strings securely for equality and inequality', () => {
    assert.equal(timingSafeEqual('secret-123', 'secret-123'), true);
    assert.equal(timingSafeEqual('secret-123', 'secret-124'), false);
    assert.equal(timingSafeEqual('short', 'much-longer-secret'), false);
    assert.equal(timingSafeEqual('', ''), true);
    assert.equal(timingSafeEqual('привіт', 'привіт'), true);
    assert.equal(timingSafeEqual('привіт', 'привіі'), false);
  });
});

describe('filterItems', () => {
  it('filters free, categories, aliases, hot, top, latest, and find', () => {
    const free = filterItems(SAMPLE_ITEMS, 'free');
    assert.equal(free.length, 6);
    assert.ok(free.every((item) => item.is_free === true));
    assert.equal(free[0].id, '1');

    const releases = filterItems(SAMPLE_ITEMS, 'releases');
    assert.deepEqual(
      releases.map((i) => i.id),
      ['5', '2']
    );

    const limits = filterItems(SAMPLE_ITEMS, 'limit');
    assert.deepEqual(
      limits.map((i) => i.id),
      ['1', '6']
    );

    const courses = filterItems(SAMPLE_ITEMS, 'courses');
    assert.deepEqual(
      courses.map((i) => i.id),
      ['3']
    );

    const freebies = filterItems(SAMPLE_ITEMS, 'freebies');
    assert.equal(freebies.length, 4);
    assert.ok(freebies.every((item) => item.category === 'freebie'));

    const hot = filterItems(SAMPLE_ITEMS, 'hot');
    assert.deepEqual(
      hot.map((i) => i.id),
      ['2', '1', '4', '6']
    );

    const top = filterItems(SAMPLE_ITEMS, 'top');
    assert.equal(top[0].id, '2');
    assert.equal(top[1].id, '1');

    const latest = filterItems(SAMPLE_ITEMS, 'latest');
    assert.equal(latest[0].id, '5');

    assert.deepEqual(
      filterItems(SAMPLE_ITEMS, 'find', 'ORACLE').map((i) => i.id),
      ['1']
    );
    assert.deepEqual(
      filterItems(SAMPLE_ITEMS, 'search', 'claude').map((i) => i.id),
      ['2']
    );
    assert.deepEqual(filterItems(SAMPLE_ITEMS, 'find', '   '), []);
  });
});

describe('formatItemsPage and HTML safety', () => {
  it('paginates 5 items per page and clamps out-of-range page numbers', () => {
    const free = filterItems(SAMPLE_ITEMS, 'free');
    const p1 = formatItemsPage(free, { filter: 'free', page: 1 });
    assert.equal(p1.page, 1);
    assert.equal(p1.totalPages, 2);
    assert.ok(p1.text.includes('стор. 1/2'));
    assert.ok(flatButtons(p1.reply_markup).some((b) => b.callback_data === 'f:free:2'));
    assert.ok(!flatButtons(p1.reply_markup).some((b) => b.callback_data === 'f:free:0'));

    const p2 = formatItemsPage(free, { filter: 'free', page: 99 });
    assert.equal(p2.page, 2);
    assert.ok(p2.text.includes('стор. 2/2'));
    assert.ok(flatButtons(p2.reply_markup).some((b) => b.callback_data === 'f:free:1'));
    assert.ok(p2.text.includes('6. '));
  });

  it('escapes HTML and drops javascript: URLs while staying well under 4096 chars', () => {
    const hugeItems = Array.from({ length: 5 }, (_, idx) => ({
      id: `h${idx}`,
      title: `Title <script> & "quote" ${'A'.repeat(900)}`,
      summary: `Summary <b> & ${'B'.repeat(1200)}`,
      url: idx === 0 ? 'javascript:alert(1)' : `https://example.com/${idx}`,
      source: 'Source <&>',
      category: 'release',
      score: 90,
      published_at: '2026-12-23T12:00:00Z',
      is_hot: true,
      is_free: false,
    }));

    const page = formatItemsPage(hugeItems, { filter: 'release', page: 1 });
    assert.ok(page.text.length < 4096, `Expected < 4096 chars, got ${page.text.length}`);
    assert.ok(!page.text.includes('<script>'));
    assert.ok(!page.text.includes('javascript:'));
    assert.ok(page.text.includes('&lt;script&gt;'));
    assert.ok(page.text.includes('Source &lt;&amp;&gt;'));
  });
});

describe('deep links and private vs group button handling', () => {
  it('generates expected deep links', () => {
    assert.equal(buildDeepLink(DEFAULT_MINI_APP_URL, 'free'), `${DEFAULT_MINI_APP_URL}?free=1`);
    assert.equal(buildDeepLink(DEFAULT_MINI_APP_URL, 'hot'), `${DEFAULT_MINI_APP_URL}?hot=1`);
    assert.equal(
      buildDeepLink(DEFAULT_MINI_APP_URL, 'release'),
      `${DEFAULT_MINI_APP_URL}?category=release`
    );
    assert.equal(
      buildDeepLink(DEFAULT_MINI_APP_URL, 'limits'),
      `${DEFAULT_MINI_APP_URL}?category=limits`
    );
    assert.equal(
      buildDeepLink(DEFAULT_MINI_APP_URL, 'course'),
      `${DEFAULT_MINI_APP_URL}?category=course`
    );
    assert.equal(
      buildDeepLink(DEFAULT_MINI_APP_URL, 'freebie'),
      `${DEFAULT_MINI_APP_URL}?category=freebie`
    );
  });

  it('uses web_app button in private chats and url button in groups/supergroups', () => {
    const priv = handleCommand('/start', SAMPLE_ITEMS, { chatType: 'private' });
    const privOpen = flatButtons(priv.reply_markup).find((b) => b.text.includes('AI Radar'));
    assert.equal(privOpen.web_app.url, DEFAULT_MINI_APP_URL);
    assert.equal(privOpen.url, undefined);

    const group = handleCommand('/free@ai_radar_ua_news_bot', SAMPLE_ITEMS, {
      chatType: 'supergroup',
    });
    const groupOpen = flatButtons(group.reply_markup).find((b) => b.text.includes('AI Radar'));
    assert.equal(groupOpen.web_app, undefined);
    assert.equal(groupOpen.url, `${DEFAULT_MINI_APP_URL}?free=1`);

    const cbGroup = handleCallbackData('f:hot:1', SAMPLE_ITEMS, { chatType: 'group' });
    const cbOpen = flatButtons(cbGroup.reply_markup).find((b) => b.text.includes('AI Radar'));
    assert.equal(cbOpen.web_app, undefined);
    assert.equal(cbOpen.url, `${DEFAULT_MINI_APP_URL}?hot=1`);
  });
});

describe('handleCommand edge cases', () => {
  it('shows usage hint for empty /find query', () => {
    const res = handleCommand('/find', SAMPLE_ITEMS, { chatType: 'private' });
    assert.ok(res.text.includes('/find claude'));
    assert.ok(res.text.includes('/find oracle'));
    assert.ok(res.text.includes('/find api'));
  });

  it('formats /stats with meta and falls back cleanly without meta', () => {
    const withMeta = handleCommand('/stats', SAMPLE_ITEMS, { meta: SAMPLE_META });
    assert.ok(withMeta.text.includes('28/29'));
    assert.ok(withMeta.text.includes('Усього матеріалів: <b>9</b>'));

    const withoutMeta = formatStats(SAMPLE_ITEMS, null);
    assert.ok(withoutMeta.text.includes('Усього матеріалів: <b>9</b>'));
    assert.ok(!withoutMeta.text.includes('Джерела:'));
  });

  it('replies politely to unknown command in private chat, ignores in groups', () => {
    const priv = handleCommand('/foobar', SAMPLE_ITEMS, { chatType: 'private' });
    assert.ok(priv.text.includes('Невідома команда'));
    assert.ok(priv.text.includes('/foobar'));

    assert.equal(handleCommand('/foobar', SAMPLE_ITEMS, { chatType: 'group' }), null);
    assert.equal(handleCommand('just chatting', SAMPLE_ITEMS, { chatType: 'group' }), null);
    assert.equal(
      handleCommand('/free@other_bot', SAMPLE_ITEMS, {
        chatType: 'supergroup',
        expectedBotUsername: 'ai_radar_ua_news_bot',
      }),
      null
    );
  });
});

describe('worker.fetch end-to-end with mocked fetch', () => {
  const originalFetch = globalThis.fetch;
  const ENV = {
    TELEGRAM_BOT_TOKEN: 'TEST_TOKEN_DO_NOT_LEAK',
    WEBHOOK_SECRET: 'super_secret_token_42',
    DATA_URL: 'https://denyysss.github.io/ai-radar/data/items.json',
    MINI_APP_URL: 'https://denyysss.github.io/ai-radar/',
  };

  let calls;

  beforeEach(() => {
    resetCache();
    calls = [];
    globalThis.fetch = async (url, init = {}) => {
      const target = String(url);
      calls.push({ url: target, init });

      if (target.endsWith('/data/items.json')) {
        return new Response(JSON.stringify(SAMPLE_ITEMS), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      if (target.endsWith('/data/meta.json')) {
        return new Response(JSON.stringify(SAMPLE_META), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      if (target.startsWith('https://api.telegram.org/')) {
        return new Response(JSON.stringify({ ok: true, result: { message_id: 10 } }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      return new Response('unexpected', { status: 500 });
    };
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    resetCache();
  });

  it('serves health JSON on GET / and GET /health', async () => {
    for (const path of ['/', '/health']) {
      const res = await worker.fetch(new Request(`https://bot.example.com${path}`), ENV);
      assert.equal(res.status, 200);
      assert.deepEqual(await res.json(), { ok: true, service: 'ai-radar-bot-worker' });
    }
  });

  it('returns 401 when webhook secret is missing or invalid, without leaking secrets', async () => {
    const missing = await worker.fetch(
      new Request('https://bot.example.com/webhook', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ message: { chat: { id: 1, type: 'private' }, text: '/start' } }),
      }),
      ENV
    );
    assert.equal(missing.status, 401);
    const missingBody = await missing.text();
    assert.ok(!missingBody.includes(ENV.WEBHOOK_SECRET));
    assert.ok(!missingBody.includes(ENV.TELEGRAM_BOT_TOKEN));

    const wrong = await worker.fetch(
      new Request('https://bot.example.com/webhook', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'X-Telegram-Bot-Api-Secret-Token': 'wrong',
        },
        body: JSON.stringify({ message: { chat: { id: 1, type: 'private' }, text: '/start' } }),
      }),
      ENV
    );
    assert.equal(wrong.status, 401);
    assert.equal(calls.length, 0);
  });

  it('handles /free with 60s caching, callback_query pagination, and ALLOWED_CHAT_IDS', async () => {
    const headers = {
      'content-type': 'application/json',
      'X-Telegram-Bot-Api-Secret-Token': ENV.WEBHOOK_SECRET,
    };

    // First command loads items.json with cf.cacheTtl = 60.
    const r1 = await worker.fetch(
      new Request('https://bot.example.com/webhook', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          message: { chat: { id: 111, type: 'private' }, text: '/free' },
        }),
      }),
      ENV
    );
    assert.equal(r1.status, 200);
    const dataFetches1 = calls.filter((c) => c.url.endsWith('/items.json'));
    assert.equal(dataFetches1.length, 1);
    assert.equal(dataFetches1[0].init.cf?.cacheTtl, 60);
    const sendCall = calls.find((c) => c.url.endsWith('/sendMessage'));
    assert.ok(sendCall);
    const sentPayload = JSON.parse(sendCall.init.body);
    assert.equal(sentPayload.chat_id, 111);
    assert.equal(sentPayload.parse_mode, 'HTML');
    assert.ok(sentPayload.text.includes('стор. 1/2'));

    // Second callback hits in-memory cache (no second items.json fetch).
    const r2 = await worker.fetch(
      new Request('https://bot.example.com/webhook', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          callback_query: {
            id: 'cq-1',
            data: 'f:free:2',
            message: { message_id: 55, chat: { id: 111, type: 'private' } },
          },
        }),
      }),
      ENV
    );
    assert.equal(r2.status, 200);
    assert.equal(calls.filter((c) => c.url.endsWith('/items.json')).length, 1);
    const editCall = calls.find((c) => c.url.endsWith('/editMessageText'));
    const answerCall = calls.find((c) => c.url.endsWith('/answerCallbackQuery'));
    assert.ok(editCall);
    assert.ok(answerCall);
    assert.ok(JSON.parse(editCall.init.body).text.includes('стор. 2/2'));

    // Disallowed chat ID is silently ignored with 200 and zero Telegram calls.
    calls = [];
    const r3 = await worker.fetch(
      new Request('https://bot.example.com/webhook', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          message: { chat: { id: 999, type: 'private' }, text: '/start' },
        }),
      }),
      { ...ENV, ALLOWED_CHAT_IDS: '111, -100222' }
    );
    assert.equal(r3.status, 200);
    assert.deepEqual(await r3.json(), { ok: true, ignored: true });
    assert.equal(calls.length, 0);
  });

  it('swallows "message is not modified" gracefully and still answers callback', async () => {
    globalThis.fetch = async (url, init = {}) => {
      const target = String(url);
      calls.push({ url: target, init });
      if (target.endsWith('/data/items.json')) {
        return new Response(JSON.stringify(SAMPLE_ITEMS), { status: 200 });
      }
      if (target.endsWith('/editMessageText')) {
        return new Response(
          JSON.stringify({ ok: false, description: 'Bad Request: message is not modified' }),
          { status: 400 }
        );
      }
      return new Response(JSON.stringify({ ok: true, result: true }), { status: 200 });
    };

    const res = await worker.fetch(
      new Request('https://bot.example.com/webhook', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'X-Telegram-Bot-Api-Secret-Token': ENV.WEBHOOK_SECRET,
        },
        body: JSON.stringify({
          callback_query: {
            id: 'cq-same',
            data: 'f:hot:1',
            message: { message_id: 12, chat: { id: -100555, type: 'supergroup' } },
          },
        }),
      }),
      ENV
    );
    assert.equal(res.status, 200);
    const ans = calls.find((c) => c.url.endsWith('/answerCallbackQuery'));
    assert.ok(ans);
    assert.equal(JSON.parse(ans.init.body).text, undefined);
  });

  it('returns 400 on invalid JSON, 404 on unknown paths, 405 on invalid methods', async () => {
    const badJson = await worker.fetch(
      new Request('https://bot.example.com/webhook', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'X-Telegram-Bot-Api-Secret-Token': ENV.WEBHOOK_SECRET,
        },
        body: '{bad',
      }),
      ENV
    );
    assert.equal(badJson.status, 400);

    const notFound = await worker.fetch(new Request('https://bot.example.com/other'), ENV);
    assert.equal(notFound.status, 404);

    const badMethod = await worker.fetch(
      new Request('https://bot.example.com/webhook', { method: 'PUT' }),
      ENV
    );
    assert.equal(badMethod.status, 405);
  });

  it('supports Cloudflare Secrets Store bindings with async .get()', async () => {
    const storeEnv = {
      ...ENV,
      TELEGRAM_BOT_TOKEN: { async get() { return ENV.TELEGRAM_BOT_TOKEN; } },
      WEBHOOK_SECRET: { async get() { return ENV.WEBHOOK_SECRET; } },
    };

    const unauth = await worker.fetch(
      new Request('https://bot.example.com/webhook', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ update_id: 1 }),
      }),
      storeEnv
    );
    assert.equal(unauth.status, 401);

    const ok = await worker.fetch(
      new Request('https://bot.example.com/webhook', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'X-Telegram-Bot-Api-Secret-Token': ENV.WEBHOOK_SECRET,
        },
        body: JSON.stringify({ update_id: 2, message: { chat: { id: 1, type: 'private' }, text: '/start' } }),
      }),
      storeEnv
    );
    assert.equal(ok.status, 200);
    assert.ok(calls.some((c) => c.url.includes('/sendMessage')));
  });

  it('triggers GitHub workflow dispatch via scheduled() and protected POST /trigger', async () => {
    const origFetch = globalThis.fetch;
    const dispatched = [];
    globalThis.fetch = async (url, init = {}) => {
      dispatched.push({ url: String(url), init });
      return new Response(null, { status: 204 });
    };
    try {
      const ghEnv = {
        ...ENV,
        GITHUB_TOKEN: { async get() { return 'ghp_FAKE_TOKEN_123'; } },
        GITHUB_REPO: 'Denyysss/ai-radar',
        GITHUB_WORKFLOW: 'update-radar.yml',
        GITHUB_REF: 'main',
      };

      const unauth = await worker.fetch(
        new Request('https://bot.example.com/trigger', { method: 'POST' }),
        ghEnv
      );
      assert.equal(unauth.status, 401);
      assert.equal(dispatched.length, 0);

      const forbidden = await worker.fetch(
        new Request('https://bot.example.com/trigger', { method: 'POST' }),
        { GITHUB_TOKEN: 'ghp_FAKE' }
      );
      assert.equal(forbidden.status, 403);

      const ok = await worker.fetch(
        new Request('https://bot.example.com/trigger', {
          method: 'POST',
          headers: { 'X-Telegram-Bot-Api-Secret-Token': ENV.WEBHOOK_SECRET },
        }),
        ghEnv
      );
      assert.equal(ok.status, 200);
      assert.equal(dispatched.length, 1);
      assert.equal(
        dispatched[0].url,
        'https://api.github.com/repos/Denyysss/ai-radar/actions/workflows/update-radar.yml/dispatches'
      );
      assert.equal(dispatched[0].init.headers.Authorization, 'Bearer ghp_FAKE_TOKEN_123');
      assert.deepEqual(JSON.parse(dispatched[0].init.body), { ref: 'main' });

      const waited = [];
      await worker.scheduled({}, ghEnv, { waitUntil: (p) => waited.push(p) });
      assert.equal(waited.length, 1);
      const schedRes = await waited[0];
      assert.equal(schedRes.ok, true);

      const skipped = await triggerGithubWorkflow({}, globalThis.fetch);
      assert.equal(skipped.ok, false);
      assert.equal(skipped.skipped, true);
    } finally {
      globalThis.fetch = origFetch;
    }
  });
});
