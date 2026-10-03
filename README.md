# АСУ-Оптимизация

Рабочее место инженера АСУ ТП и небольшого отдела: устройства, параметры КИП/ЗРА, назначения сигналов, документы и проектные отчёты.

## Возможности

- Светлый интерфейс Ant Design: дерево «система → тип → устройство», таблица с серверной пагинацией и отдельная карточка.
- Проектные CRUD и атомарное массовое редактирование; сохранённые представления, адресуемые страницы и защита несохранённых форм.
- Предпросмотр импорта XLSX/CSV, сопоставление колонок, ведущие нули, ошибки строк, явное исключение конфликтов, повторяемые задания и скачивание отчёта.
- Экспорт актуальных данных: устройства и сигналы XLSX, сигналы PDF, опросные листы PDF/DOCX; весь проект, фильтр или выбранные позиции.
- Полное копирование проектов и шаблонов, независимые версии файлов, архив для чтения.
- Авторизованные документы и постраничное сравнение PDF с предупреждениями о неполном извлечении; восстановление заданий после перезапуска.
- Отдельное административное обслуживание с предпросмотром и подтверждением удаления.

## Технологии

Клиент: React 19, TypeScript, Ant Design, Vite, React Router, TanStack Query. Сервер: Node.js **24**, Express, TypeScript, Sequelize, SQLite. Экспорт: ExcelJS, docx, Puppeteer/Chromium с кириллическим шрифтом. Python **3.11+** и PyMuPDF обеспечивают извлечение PDF. Один обработчик хранит задания в SQLite.

## Установка и локальный запуск

```bash
npm --prefix server ci
npm --prefix client ci
python3 -m pip install -r server/requirements.txt
npm --prefix server run build
```

Перед запуском используйте существующую базу со схемой 006–012 и uploads. Сервер не создаёт отсутствующий SQLite и не меняет схему при старте. Подготовка копии, миграции и проверяемое переключение описаны в [резервном копировании](docs/backup-and-migrations.md).

```bash
# Сервер на подготовленных данных, отдельный терминал
DATABASE_PATH=/absolute/data/database.sqlite STORAGE_DIR=/absolute/data/uploads CHROMIUM_EXECUTABLE_PATH=/absolute/chromium npm --prefix server run dev

# Клиент, другой терминал
npm --prefix client run dev
```

Клиент: http://localhost:3000. API: http://localhost:3001/api. Swagger переходных маршрутов: http://localhost:3001/api-docs; проектный API v2 подробно описан в [API](docs/api.md). Публичная регистрация по умолчанию выключена.

Production требует JWT_SECRET и абсолютные DATABASE_PATH/STORAGE_DIR. Дополнительно доступны PYTHON_EXECUTABLE, CHROMIUM_EXECUTABLE_PATH, CORS_ORIGINS и ALLOW_PUBLIC_REGISTRATION. Постоянные данные размещаются отдельно от кода выпуска. Настройки, упаковка, проверки готовности и примеры Nginx/systemd — в [инструкции выпуска](docs/deployment.md).

## Проверки

[Процесс разработки](docs/development_workflow.md) содержит полный набор команд: серверные Jest/Supertest, клиентские React Testing Library, Playwright, Python-проверки резервирования/worker/пакета/переключения, TypeScript, линтеры, сборки и npm audit. CI повторяет обязательные проверки и проверяет чистую production-установку упакованного сервера с настоящей печатью PDF.

`/api/health/live` подтверждает процесс; `/api/health/ready` проверяет SQLite, схему, файлы, очередь и зависимости PDF. Результаты текущего выпуска — в [сверке требований](docs/release-audit.md) и [отчёте реализации](docs/redesign-progress.md). Переключение локальной рабочей базы и публикация на рабочем хосте фиксируются отдельно.

## Документация

- [Правила для исполнителей — AGENTS.md](AGENTS.md)
- [Общая базовая ревизия](docs/baseline.md)
- [Параллельная работа](docs/parallel-work.md) и [шаблон задачи](docs/task-template.md)
- [Руководство пользователя](docs/user_guide.md)
- [Архитектура](docs/architecture.md) и [структура базы](docs/database.md)
- [API и общие контракты](docs/api.md)
- [Правила работы с проектом](docs/work_instructions.md)
- [Согласованный план](docs/redesign-plan.md), [дальнейшие границы](docs/roadmap.md)

SQLite, Express и Sequelize сохраняются. PostgreSQL, Redis, OCR, корпоративные согласования, отдельные права участников каждого проекта и внешние интеграции в текущий объём не входят.
