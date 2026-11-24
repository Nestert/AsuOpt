# Процесс разработки

Команды ниже выполняются из корня **своего checkout**. Сначала прочитайте [AGENTS.md](../AGENTS.md), проверьте `git status --short` и границы задачи. Для нескольких исполнителей используйте [parallel-work.md](parallel-work.md), для задания — [task-template.md](task-template.md).

## Подготовка окружения

Используйте Node.js 24 (`.nvmrc`) и Python 3.11+. Если настроен nvm, выполните `nvm use`; иначе выберите установленный Node 24 через PATH. Проверяйте фактическую версию, а не наличие файла `.nvmrc`:

```bash
node --version
npm --version
python3 --version
git status --short
```

Root package.json не содержит команд приложения и не объединяет зависимости в workspace. Устанавливайте клиент и сервер по их lock-файлам, отдельно для каждого worktree:

```bash
PUPPETEER_SKIP_DOWNLOAD=true npm --prefix server ci
npm --prefix client ci
python3 -m venv /absolute/task-runtime/venv
/absolute/task-runtime/venv/bin/python -m pip install -r server/requirements.txt
npm --prefix server run build
```

`/absolute/...` — placeholders: замените их реальными абсолютными путями. Для Python используйте отдельное виртуальное окружение, не устанавливайте зависимости в системный Python. При `PUPPETEER_SKIP_DOWNLOAD=true` нужно отдельно предоставить Chromium. Можно установить браузер Playwright в каталоге клиента и получить путь:

```bash
cd client
npx playwright install chromium
node -p 'require("@playwright/test").chromium.executablePath()'
cd ..
```

На Linux системные библиотеки браузера устанавливаются отдельно; CI использует `playwright install --with-deps chromium`. Путь браузера задаётся API в `CHROMIUM_EXECUTABLE_PATH`, при необходимости тестам — в `PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH`. Совместимость PDF renderer подтверждается `/api/health/ready`, не только существованием исполняемого файла.

## Подготовка данных

Для разработки используйте восстановленную мигрированную копию SQLite и uploads по [инструкции](backup-and-migrations.md). Снимок проверяется перед восстановлением; база и файлы восстанавливаются вместе в новый каталог:

```bash
python3 scripts/backup_workspace.py verify /absolute/backups/approved-snapshot
python3 scripts/backup_workspace.py restore /absolute/backups/approved-snapshot --destination /absolute/task-data/devices-ui
```

Если схема копии ещё не соответствует checkout, остановите её сервер, выполните офлайн-миграцию и проверку с новым именем отчёта:

```bash
npm --prefix server run migrate:versioned -- /absolute/task-data/devices-ui/server/database.sqlite /absolute/task-data/devices-ui/migration-report.json
python3 scripts/verify_migration.py /absolute/backups/approved-snapshot /absolute/task-data/devices-ui --report /absolute/task-data/devices-ui/preservation-report.json
```

После записывающих сценариев копия становится тестовым стендом и перестаёт быть чистым кандидатом для переключения рабочей базы. Для проверки очередной миграции/выпуска восстановите новую копию исходного снимка.

Сервер не создаёт новую схему при запуске. Цепочка 006–030 не инициализирует пустую базу. Не запускайте прежние legacy-скрипты импорта/очистки/синхронизации или создания тестовых пользователей на канонической рабочей базе. Пароли действующих пользователей не меняются для тестового запуска без отдельной задачи.

## Запуск своего стенда

Пример для задачи `devices-ui`, порты 3100/3101. Перед запуском проверьте, что они свободны, либо выясните владельца:

```bash
lsof -n -P -iTCP:3100 -iTCP:3101 -sTCP:LISTEN
```

API, первый терминал:

```bash
export NODE_ENV=development
export PORT=3101
export DATABASE_PATH=/absolute/task-data/devices-ui/server/database.sqlite
export STORAGE_DIR=/absolute/task-data/devices-ui/server/uploads
export PYTHON_EXECUTABLE=/absolute/task-runtime/venv/bin/python
export CHROMIUM_EXECUTABLE_PATH=/absolute/chromium-executable
export CORS_ORIGINS=http://127.0.0.1:3100,http://localhost:3100
export ALLOW_PUBLIC_REGISTRATION=false
npm --prefix server run dev
```

Клиент, второй терминал из того же checkout:

```bash
ASUOPT_API_PROXY=http://127.0.0.1:3101 npm --prefix client run dev -- --host 127.0.0.1 --port 3100 --strictPort
```

Откройте `http://127.0.0.1:3100/`. API и прокси должны быть готовы:

```bash
curl --fail --silent --show-error http://127.0.0.1:3101/api/health/ready
curl --fail --silent --show-error http://127.0.0.1:3100/api/health/ready
```

Ожидается HTTP 200, `status: ready` и успешные проверки. `/live` подтверждает только наличие процесса. Для оценки пользовательского стенда по умолчанию используются 3000/3001; не занимайте и не перезапускайте его при независимой разработке.

Настройки сервера передаются окружением процесса: само создание `.env` не загружает их автоматически. Vite-переменные клиента и env сервера — разные настройки. `VITE_API_URL` входит в клиентскую сборку и не должен содержать секреты. Публичная регистрация по умолчанию выключена. Production требует `JWT_SECRET` и абсолютные пути данных; режим development имеет локальный fallback JWT и не используется для публикации. Production-параметры описаны в [deployment.md](deployment.md).

Штатная остановка — Ctrl+C/SIGTERM конкретному своему процессу. Сервер завершает запросы/задание и закрывает SQLite. Логи/PID можно хранить в ignored `.tools/`; перед повторным запуском сверяйте PID с текущим процессом. Не используйте массовое завершение Node или освобождение порта без проверки владельца.

Серверный `dev` использует встроенный `node --watch --require ts-node/register`: Node следит за загруженными модулями и перезапускает процесс при их изменении. Штатный SIGTERM завершает очередь и закрывает SQLite; один watch-процесс остаётся единственным владельцем своей базы. Nodemon не используется.

## Рабочий цикл

1. Воспроизведите проблему на своей копии или synthetic fixture; сформулируйте проверяемое ожидаемое поведение.
2. Найдите существующий сервис/контракт. Не создавайте вторую реализацию той же операции в компоненте или маршруте.
3. Вносите небольшие изменения в свои файлы; при зависимости от чужого контракта передайте запрос владельцу.
4. Проверьте затронутый сценарий и ошибки. Обновите документацию при изменении поведения, команды запуска, DTO или настроек.
5. Передайте точный diff/коммиты и свидетельства. После интеграции проверяется общий результат, а не только сумма отдельных веток.

## Проверки по области

Примеры адресных проверок:

```bash
npm --prefix server test -- --runInBand --runTestsByPath tests/projectV2Writes.integration.test.ts
npm --prefix client test -- --runInBand --runTestsByPath src/pages/devices/DeviceCard.test.tsx
npm --prefix client run typecheck
```

| Изменение | Минимальная адресная проверка во время работы |
|---|---|
| Документация | Команды/пути/ссылки соответствуют коду, `git diff --check`; сборки без изменения кода не требуются |
| UI/формы | RTL затронутого поведения, types/lint/build; для взаимодействия — соответствующий E2E, для компоновки — четыре ширины |
| Проектный API/данные | Jest/Supertest: права, независимость проектов, валидация и откат; server lint/build |
| Общий DTO | Types/build обеих сторон, route tests и клиентские fixtures/сценарии |
| Миграция | Новая копия снимка, вся цепочка, сверка исходных значений/файлов и SQLite integrity/FK; readiness |
| Документы/очередь/PDF | Сбой/повтор/restart, авторизованные файлы, Python tests, настоящий PDF renderer на копии |
| Зависимости/выпуск | Соответствующий audit, полные затронутые тесты, чистая production-установка и runtime пакета |

Jest setup использует `NODE_ENV=test` и in-memory базу; отдельные интеграционные проверки могут создавать свои временные SQLite/файлы. Не переопределяйте fixtures рабочими данными. Текущий Playwright использует API-перехваты из `client/e2e/fixture.ts`, поэтому прохождение UI-тестов не доказывает работу реального API. Для связки клиента/сервера выполните отдельную проверку на копии; для параллельного E2E задайте отдельный URL по [инструкции](parallel-work.md).

Для Jest используйте штатное тестовое окружение; тест путей `comparisonService` проверяет default storage и предполагает отсутствие внешнего `STORAGE_DIR`. Для Vite-сервера и Playwright не задавайте `NODE_ENV=test`: библиотека компонентов в этом режиме использует тестовые ID, что нарушает доступные имена нескольких диалогов. Используйте обычный режим Vite/development; `NODE_ENV=test` относится к unit/integration runner, а не к UI-стенду.

Приёмка UI включает длинные обозначения, клавиатуру, загрузку/ошибку/пустые состояния и ширины 1440/1280/1024/768. Для изменений данных учитывайте одинаковые обозначения в двух проектах, ручные назначения, архив и повтор запроса.

## Проверка интегрированной версии

Перед передачей интегрированных изменений кода на merge выполняются применимые обязательные проверки; перед выпуском — весь набор. Для текущей CI-конфигурации:

```bash
npm --prefix server ci
npm --prefix client ci
npm --prefix server run lint
npm --prefix server run build
npm --prefix server run test:coverage -- --runInBand
npm --prefix server audit --audit-level=moderate
npm --prefix client run lint
npm --prefix client run typecheck
npm --prefix client test -- --coverage --runInBand
npm --prefix client run build
npm --prefix client audit --audit-level=moderate
npm --prefix client exec -- playwright install chromium
npm --prefix client run test:e2e
/absolute/task-runtime/venv/bin/python -m unittest discover -s tests -v
git diff --check
```

Python runtime должен содержать зависимости worker; при новом окружении установите их по инструкции выше. Не выполняйте `npm ci` в checkout с активным сервисом: команда переустанавливает зависимости. На стенде с уже проверенными lock-файлами и установленными зависимостями повторная установка в каждом цикле не нужна. CI выполняет чистую установку.

Точные команды CI и критерии могут изменяться вместе с `.github/workflows/ci-cd.yml`. Историческое число тестов/предупреждений и прежний audit не являются результатом нового запуска; в передаче задачи укажите фактические результаты. Новые lint warnings требуют разбора.

## Выпуск

Миграции оформляются новой версией с неизменяемым идентификатором ревизии и проверяются на восстановленной копии. Обязательно сравнивайте исходные колонки/строки и SHA-256 файлов через `verify_migration.py`. Сохраняйте проектный контекст и единые DTO; при работе с файлами используйте storage services, при изменениях сигналов — канонический writer.

Puppeteer 25 публикует ESM, который production Node 24 загружает нативно. Jest 30 преобразует только его browser-зависимости через babel-jest. В package overrides uuid 11.1.1 ограничен Sequelize и ExcelJS: их используемые CommonJS-функции v1/v4 проверяются транзакционными и экспортными тестами. При обновлении этих библиотек пересмотрите override. Общий и production-аудит зависимостей проверяйте отдельно.

CI повторяет эти проверки и формирует пакет. Job `build-and-deploy` в текущем workflow собирает и загружает artifact; публикацию на рабочий хост он не выполняет. Чистая production-установка, Python worker и настоящая печать Chromium проверяются внутри пакета. Скрипты `build_release.py`, `verify_release.py`, `check_runtime.cjs` описаны в [инструкции выпуска](deployment.md). Публикация приложения и переключение рабочей базы выполняются отдельно, в пределах разрешённой задачи.


Для `@istanbuljs/load-nyc-config` обеих сторон применяется узкий override `js-yaml: 4.3.2`: потребитель использует поддерживаемый `load`, прежняя цепочка argparse 1/sprintf-js удаляется без отката Jest. Настоящий `loadNycConfig` отдельно проверен с YAML include/exclude/reporters, boolean и числовым порогом. Проверка package/lock, чистый `npm ci`, полный coverage и аудит обеих сторон обязательны при следующем изменении override; не подменяйте версию только в установленном node_modules. Обычный `npm install --package-lock-only` может удержать старую вложенную запись: перепроверьте итоговое дерево, восстановите только нужную запись через resolver и повторите чистую установку.

В зависимостях тестов `@jest/reporters`, `jest-config`, `jest-runtime` и `test-exclude` закреплён `glob 14.0.6`. Для прямой зависимости `test-exclude` также закреплён `minimatch 11.0.9`. При следующем обновлении этих пакетов проверьте обнаружение тестов, список файлов покрытия и production-аудит.
