# AI Radar

**AI Radar** — це легкий автоматичний агрегатор новин, безкоштовних курсів, досліджень та корисних інструментів у сфері ШІ. Він складається з:
- **вебсайту** (`web/`), який можна безкоштовно розмістити на GitHub Pages;
- **Telegram-бота 24/7**, який працює у хмарі GitHub Actions за розкладом (кожні 2 години), **навіть коли ваш ПК вимкнено**.

---

## Структура проєкту

```text
ai-radar/
├── .github/
│   └── workflows/
│       ├── update-radar.yml   # Автоматичний збір і публікація в Telegram кожні 2 години
│       └── deploy-pages.yml   # Автоматичний деплой web/ на GitHub Pages
├── collector/
│   ├── collect.py             # Основний скрипт збору, оцінки, перекладу та розсилки
│   ├── sources.json           # Список джерел (RSS, курси, Hacker News тощо)
│   └── requirements.txt       # Залежності Python (може бути порожнім — stdlib)
├── data/
│   └── sent_ids.json          # Історія вже надісланих ID (щоб не було дублів)
├── web/
│   ├── index.html             # Статичний вебсайт AI Radar
│   └── data/
│       ├── items.json         # Актуальна стрічка знахідок для сайту
│       └── meta.json          # Метадані останнього оновлення
├── .env.example               # Шаблон змінних середовища (без реальних секретів)
├── .gitignore
└── README.md
```

---

## Локальний запуск і тестування (Windows PowerShell)

Перейдіть у папку проєкту:

```powershell
cd C:\Users\dinis\.gemini\antigravity\scratch\ai-radar
```

1. **Залежності (за потреби):**
   ```powershell
   if ((Test-Path collector\requirements.txt) -and (Get-Item collector\requirements.txt).Length -gt 0) {
       pip install -r collector\requirements.txt
   }
   ```

2. **Пробний запуск збирача (без AI і без надсилання в Telegram):**
   ```powershell
   python collector\collect.py --dry-run --no-ai
   ```

3. **Запуск модульних тестів:**
   ```powershell
   python -m unittest discover -s collector -p "test_*.py"
   ```

4. **Локальний перегляд сайту:**
   ```powershell
   python -m http.server 8000 --directory web
   ```
   Відкрийте у браузері: <http://localhost:8000> (зупинити сервер — `Ctrl+C`).

> Якщо хочете протестувати локально з власними ключами, скопіюйте `.env.example` у `.env` і заповніть потрібні значення. Файл `.env` уже додано до `.gitignore`, тож секрети не потраплять у Git.

---

## Налаштування 24/7 за 5 хвилин (0 грн)

Усе працює на безкоштовних лімітах GitHub Actions, GitHub Pages і Telegram Bot API — комп'ютер тримати увімкненим не потрібно.

### Крок 1. Створіть Telegram-бота в `@BotFather`
1. Відкрийте Telegram і знайдіть `@BotFather`.
2. Надішліть команду `/newbot`, задайте назву та username (має закінчуватися на `bot`).
3. Скопіюйте виданий токен — це ваш **`TELEGRAM_BOT_TOKEN`**.

### Крок 2. Створіть канал або групу та отримайте `TELEGRAM_CHAT_ID`
1. Створіть Telegram-канал (або групу).
2. Додайте вашого бота як **адміністратора** з правом публікувати повідомлення (`Post Messages`).
3. Дізнайтеся **`TELEGRAM_CHAT_ID`**:
   - для публічного каналу достатньо username, наприклад `@my_ai_radar`;
   - для приватного каналу/групи перешліть будь-яке повідомлення звідти боту на кшталт `@userinfobot` або `@RawDataBot` і скопіюйте числовий ID (починається з `-100...`).
4. *(Опціонально)* Якщо у вас супергрупа з темами (форумами) і ви хочете постити в конкретний топік, вкажіть **`TELEGRAM_THREAD_ID`**.

### Крок 3. *(Опціонально)* Отримайте безкоштовний `GEMINI_API_KEY`
1. Перейдіть у [Google AI Studio](https://aistudio.google.com/app/apikey).
2. Створіть API-ключ і скопіюйте його як **`GEMINI_API_KEY`**.
3. З ним бот автоматично перекладатиме знахідки українською мовою та розумніше відсіюватиме клікбейт. Без ключа бот також працюватиме.

### Крок 4. Завантажте репозиторій на GitHub
1. Створіть новий репозиторій на GitHub (наприклад, `ai-radar`, гілка `main`).
2. Запуште проєкт:
   ```powershell
   git init
   git branch -M main
   git add .
   git commit -m "Initial commit: AI Radar"
   git remote add origin https://github.com/<ваш-логін>/ai-radar.git
   git push -u origin main
   ```

> **Порада:** для приватного репозиторію GitHub Pages на безкоштовному тарифі може бути недоступний — якщо потрібен безкоштовний вебсайт, зробіть репозиторій публічним (секрети все одно надійно сховані в GitHub Secrets).

### Крок 5. Додайте Secrets у GitHub
Відкрийте репозиторій: **`Settings → Secrets and variables → Actions → New repository secret`** і додайте потрібні змінні:

| Secret | Обов'язково | Опис |
| :--- | :---: | :--- |
| `TELEGRAM_BOT_TOKEN` | Так | Токен бота від `@BotFather` |
| `TELEGRAM_CHAT_ID` | Так | `@channelname` або числовий ID `-100...` |
| `TELEGRAM_THREAD_ID` | Ні | ID топіка для супергруп із форумами |
| `GEMINI_API_KEY` | Ні | Ключ Google AI Studio для перекладу й фільтрації |
| `GEMINI_MODEL` | Ні | Назва моделі Gemini (якщо хочете змінити стандартну) |
| `MIN_TELEGRAM_SCORE` | Ні | Мінімальний бал за шкалою `0–100` для посту в Telegram (за замовчуванням `55`) |
| `SKIP_INITIAL_TELEGRAM` | Ні | `true` — не надсилати першу пачку новин під час ініціалізації |

### Крок 6. Увімкніть GitHub Pages
1. Перейдіть у **`Settings → Pages`**.
2. У блоці **Build and deployment → Source** виберіть **`GitHub Actions`**.
3. Workflow `Deploy GitHub Pages` автоматично опублікує папку `web/` при змінах у `web/**`, після успішного запуску `Update AI Radar`, або при ручному запуску зі вкладки **Actions**.
4. *(Опціонально)* Для гарних прев'ю посилань у Telegram/соцмережах замініть відносний шлях `./assets/og-preview.png` у `og:image` / `twitter:image` всередині `web/index.html` на повний URL `https://<ваш-логін>.github.io/<репо>/assets/og-preview.png`.

### Крок 7. Перший запуск (`seed_sent`)
Перейдіть у **`Actions → Update AI Radar → Run workflow`**:
- Якщо **не хочете** отримати пачку старих новин одразу — поставте **`seed_sent = true`** на перший запуск: скрипт збереже поточні ID у `data/sent_ids.json`, а в Telegram почнуть приходити лише нові матеріали.
- Якщо хочете отримати першу підбірку прямо зараз — залиште **`seed_sent = false`** (за потреби задайте `max_tg`, наприклад `'5'`).
- Щоб просто перевірити роботу без змін і без повідомлень, поставте **`dry_run = true`**.

Після цього workflow запускатиметься автоматично кожні 2 години (`0 */2 * * *`).

---

## Як додати власні джерела в `collector/sources.json`

Відкрийте `collector/sources.json` і додайте новий запис, дотримуючись структури вже наявних елементів у файлі. Щоб зручно згрупувати нові джерела:
- **Офіційні курси (Oracle, Google, Microsoft тощо):** додайте RSS/Atom-стрічку або сторінку новин/курсів відповідної платформи (Oracle University, Google Cloud / Grow with Google, Microsoft Learn).
- **Власний RSS / Atom:** додайте прямий URL фіда блогу, YouTube-каналу, Substack або новинного сайту та вкажіть категорію/теги за прикладом сусідніх записів.
- **Ключові слова Hacker News:** оновіть список ключових слів для HN-пошуку, щоб відслідковувати потрібні теми (наприклад, `AI agents`, `free course`, `LLM`, `RAG`, `open weights`).

Після редагування перевірте результат локально:

```powershell
python collector\collect.py --dry-run --no-ai
```

Якщо все проходить без помилок — закомітьте та запуште `collector/sources.json` у `main`.

---

## Усунення несправностей (Troubleshooting)

- **Помилка `403` або таймаут від окремих RSS-фідів:** деякі сайти блокують запити дата-центрів GitHub або змінюють URL стрічки. Це не ламає весь запуск — просто перевірте URL у браузері, замініть його на альтернативний RSS/Atom-фід або вимкніть проблемне джерело в `collector/sources.json`.
- **Повідомлення в Telegram не приходять:**
  - переконайтеся, що `TELEGRAM_BOT_TOKEN` і `TELEGRAM_CHAT_ID` задані без зайвих пробілів у GitHub Secrets;
  - перевірте, що бота додано **адміністратором** каналу/групи з правом публікації;
  - якщо в логах видно, що все відсіяно — перевірте `MIN_TELEGRAM_SCORE` (спробуйте знизити поріг) або запустіть `Update AI Radar` вручну з `seed_sent = false` і `dry_run = false`;
  - якщо `SKIP_INITIAL_TELEGRAM = true`, Telegram свідомо пропускає перше надсилання.
- **GitHub Pages не оновлюється:**
  - перевірте, чи в `Settings → Pages` вибрано саме **`GitHub Actions`**;
  - зайдіть у вкладку **Actions** і переконайтеся, що `Deploy GitHub Pages` завершився зеленою галочкою (після `Update AI Radar` він запускається через `workflow_run`);
  - оновіть сторінку без кешу (`Ctrl+Shift+R`) — браузер або CDN можуть кілька хвилин тримати стару копію `items.json`.
- **GitHub зупинив розклад Actions через 60 днів неактивності:** на публічних репозиторіях GitHub автоматично призупиняє `schedule`-тригери, якщо 60 днів не було активності. Зайдіть у **`Actions → Update AI Radar`** і натисніть кнопку **`Enable workflow`** (або зробіть будь-який ручний запуск / коміт).

---

## Команди бота (`/free`, `/courses`, `/limits`…), Mini App і Telegram Topics

### 1. Telegram Mini App (працює одразу)
Сайт адаптовано як **Telegram Mini App** з підтримкою теми Telegram, safe-area під мобільні, haptic feedback і deep-links (`?category=course`, `?free=1`, `?hot=1`, `?q=claude`).  
Кнопка **«AI Radar»** біля поля вводу чату з ботом налаштовується командою:

```powershell
$env:TELEGRAM_BOT_TOKEN="<ваш-токен>"
python bot-worker\setup_bot.py --menu-only
```

### 2. Миттєві команди в боті (`/free`, `/releases`, `/limits`, `/courses`, `/freebies`, `/hot`, `/top`, `/latest`, `/find`, `/stats`)
Оскільки GitHub Actions запускається раз на 2 години, для **миттєвих відповідей (< 1 сек, 24/7 без ПК)** передбачено безкоштовний **Cloudflare Worker** у папці `bot-worker/`:

```powershell
cd bot-worker
npx wrangler login
npx wrangler secret put TELEGRAM_BOT_TOKEN
npx wrangler secret put WEBHOOK_SECRET   # придумайте довгий випадковий рядок
npx wrangler deploy
```

Після деплою `wrangler` виведе URL виду `https://ai-radar-bot.<sub-domain>.workers.dev`. Прив’яжіть webhook, меню команд і кнопку Mini App:

```powershell
$env:TELEGRAM_BOT_TOKEN="<ваш-токен>"
$env:WEBHOOK_SECRET="<той-самий-секрет>"
python bot-worker\setup_bot.py --webhook-url "https://ai-radar-bot.<sub-domain>.workers.dev/webhook"
```

### 3. Окремі вкладки в супергрупі (Telegram Topics) та хештеги
- У каналі кожен пост автоматично отримує клікабельні хештеги (`#релізи`, `#ліміти`, `#курси`, `#халява`, `#безкоштовно`, `#гаряче`) і кнопку **«Усі фільтри»** з переходом одразу на відповідну категорію на сайті.
- Якщо додати бота в **супергрупу з увімкненими темами (Topics)**, можна задати окремі GitHub Secrets: `TELEGRAM_TOPIC_RELEASE`, `TELEGRAM_TOPIC_LIMITS`, `TELEGRAM_TOPIC_COURSE`, `TELEGRAM_TOPIC_FREEBIE` — і бот розкладатиме кожну категорію у власну гілку.

### 4. Надійний розклад 24/7 через Cloudflare Cron Trigger
Оскільки вбудований cron у GitHub Actions інколи затримується або пропускається на публічних репозиторіях, воркер `bot-worker` уже містить **`[triggers] crons = ["15 */2 * * *"]`** і метод `scheduled()`, який точно кожні 2 години запускає `update-radar.yml` через GitHub API (`POST /trigger` також доступний вручну з заголовком `X-Telegram-Bot-Api-Secret-Token`).

Щоб увімкнути його, створіть **Fine-grained Personal Access Token** на GitHub (тільки для репозиторію `Denyysss/ai-radar`, дозвіл **`Actions: Read and write`**) і додайте його в **Cloudflare Worker `ai-radar` → Settings → Variables and Secrets** (або Secrets Store) під назвою **`GITHUB_TOKEN`**.
