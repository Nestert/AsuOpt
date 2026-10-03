# Сверка выпуска с планом переработки

Пути `/absolute/backups/...` обозначают внешний каталог контрольных снимков и отчётов; замените корень на путь своего окружения. Имена файлов и результаты ниже относятся к указанным историческим проверкам.

Дата проверки: 01.10.2026. Источник требований — [согласованный план](redesign-plan.md). Все пункты ниже проверены кодом, автоматическими сценариями и репетициями на внешних копиях; рабочая база переключена после репетиции; receipt и проверка после переключения приведены в конце [отчёта реализации](redesign-progress.md).

## Требования и свидетельства

| Требование | Реализация и проверка |
|---|---|
| Сохранить 1 917 устройств, параметры, 1 635 назначений, все версии и файлы | backup/restore, миграции 006–012 и verify_migration сравнивают все исходные колонки/строки и 71 SHA-256; systemCode остаётся NULL |
| Canonical DeviceReference и явные связи, separate категория/тип, запрет новых legacy Devices | Миграции, reader/writer, canonicalDevices.migration и canonicalCompatibility tests; существующие ID сохраняются |
| Атомарные общие/специальные поля, уникальные позиции, tri-state batch, защита ручных сигналов | projectV2Writes/projectV2Routes tests: одинаковые обозначения разных проектов, откат, reviewed batch, idempotent auto-assignment и manual removals |
| Единые AI/AO/DI/DO карточки/сводки/экспорта | Общий reader, signals/projectExports tests и выгрузка исходных 1 917 позиций из production-пакета |
| Ant Design, светлый экран, CRA/MUI удалены, Node 24, Vite/Router/Query | Клиентская сборка, App/страницы, CI и .nvmrc; 39 RTL/Jest и 66 Playwright проходят |
| Дерево система/тип/устройство, «Без системы», стабильные ID, пагинация/сортировка/поиск/колонки/views | DevicesPage/DeviceTreePanel и devices.spec, настоящие 1 917 устройств и контрольные 10 000; страницы и ветви ограничены по размеру |
| Раздельные выбор/карточка, изменение ширины, узкие drawers, формы Save/Cancel/ошибки/dirty guard | DeviceCard, BatchEditor, responsive card/keyboard Playwright и project/form RTL |
| URL, прямые ссылки/reload/Back, сброс выбора и отмена запросов, empty/loading/error/retry/session | Router/URL state, device/import/document/export сценарии с задержкой/ошибкой/сменой проекта, истечение сессии |
| Полные экраны сигналов/проектов/документов/настроек и общий справочник | SignalsPage/ProjectsPage/DocumentsPage/Settings, RTL/Playwright каждого раздела; каталог только admin, проектные назначения доступны user |
| XLSX/CSV: лист/разделитель/кодировка/mapping/preview, нули/кириллица, физические ошибки, duplicate conflict | importFileParser/deviceImports tests, imports.spec и настоящий XLSX/CSV через production API/браузер |
| Nonempty update, явная очистка/исключение ошибок, одна TX, UUID retry, реальные этапы и полный отчёт | DeviceImports/background queue tests; production-пакет повторно применил 10 000 строк, скачанный отчёт проверен полностью; экран отчёта пагинирован |
| Экспорт all/filter/selected из актуальных данных, XLSX устройств/сигналов, PDF сигналов, PDF/DOCX опросников | ProjectExports integration и exports.spec; API и built UI скачали все пять форматов; иностранные ID отвергаются |
| Общие подписи, кириллица/нули/даты, проверенные шаблоны и длинные строки | Общие contracts/export labels, встроенный DejaVuSans; 12 страниц PDF/DOCX независимо отрендерены и просмотрены в репетиции экспорта; 35 повторов примечания сохранены |
| Полная копия и шаблон: новые ID, все параметры/назначения/настройки/версии, независимые файлы, без сравнения | ProjectCopy tests и реальные полные копии исходного проекта; built UI удалил копию с 1 917 устройствами и независимым файлом; оригинал сохранён |
| Архив только для чтения | Серверные CRUD/import/document tests и browser export/project scenarios |
| Уникальные версии, авторизованные файлы, файловый журнал и restart recovery | DocumentStorage/documentRoutes tests; production-пакет повторил загрузку UUID, восстановил staged/delete операции после перезапуска, скачал/удалил независимые копии |
| Durable сравнение PDF по страницам, DONE/PARTIAL/UNAVAILABLE/FAILED, даты/числа сохранены, без OCR | Python/pdfComparison/backgroundComparisons tests, comparisons.spec, реальные PDF/сканы/сбой worker в репетициях |
| /api/v2/projects/:id, прежние adapters, list DTO и ошибки code/message/fieldErrors/requestId | Shared server/contracts, все route integration suites; неоднозначный глобальный fallback блокируется |
| user ведёт данные, admin справочники/обслуживание/permanent delete; registration off | Auth/maintenance/canonical compatibility tests, role-based UI, конфигурация регистрации и отсутствие публичного uploads |
| Один SQLite обработчик, без Redis/новых сервисов | BackgroundQueue и persisted jobs; recovery/race/removal tests; SIGTERM проверен на упакованном процессе |
| Split client/server release, Python worker/PDF deps/permanent storage/readiness/docs/CI | build_release/verify_release/check_runtime, чистый npm ci --omit=dev, реальные ready=200/503, Swagger static asset, Node/Python/Chromium probe |
| Jest/Supertest, RTL, Playwright, CI tests/types/lint/build | 211 серверных, 39 клиентских, 66 браузерных, 21 Python; сборки и линтеры проходят, 97 прежних server lint warnings |
| 1440/1280/1024/768, основные экраны/длинные строки/клавиатура/состояния | Четыре ширины устройств, проектов, сигналов, документов, сравнения, импорта, экспорта и обслуживания покрыты Playwright; снимки реальных сборок просмотрены в репетициях |
| Текущие 1 917 и контрольные 10 000 без полного списка/блокирования дерева | Production export/import, server paging/tree tests, browser incremental branches; текущая страница 25 и ветвь 100 строк |
| Переключить рабочую SQLite только после проверки копии | cutover_database повторно проверяет снимок/данные/файлы/006–012/handles/journals, staging SHA/fsync и atomic replace; шесть failure/preservation tests; успешный receipt и post-cutover readiness — в отчёте реализации |

## Зависимости и пакет

Обновлены SQLite driver 6.0.1, Puppeteer 25.12.0 и исправимые прямые/транзитивные зависимости. Неиспользуемые jsPDF/jsPDF-autotable/pdfkit удалены. Build-only инструменты перенесены в devDependencies. Scoped uuid 11.1.1 для Sequelize/ExcelJS сохраняет их используемые CommonJS v1/v4; транзакционные и XLSX-тесты, реальные импорты/копирование/выгрузки подтверждают совместимость. ESM Puppeteer обслуживается нативно Node 24 и отдельным transform в Jest.

Полный npm audit сервера и клиента, а также production-аудит чистого server-пакета дают **0 замечаний**. Это состояние lock-файлов на дату проверки, не гарантия отсутствия новых публикаций advisories. CI включает audit gate наряду с обязательными проверками.

Корень повторной репетиции зависимостей: `/absolute/backups/2026-10-01-dependency-rehearsal`. В `data/` сохранены migration/preservation и export-runtime/export-ui/documents-runtime/import-runtime reports. Содержимое working source до переключения отдельно сверено с исходным снимком. Пакет кандидата проверяется manifest SHA-256 и production runtime imports.

## Практические границы

Сервер/интерфейс, миграции и выпуск проверены локально. Примеры Nginx/systemd предоставлены для настройки рабочего хоста; они здесь не установлены. GitHub CI не запускался удалённо, коммиты/PR/push и публикация на хостинг не выполнялись. Корпоративные ACL/согласования, PostgreSQL/Redis, OCR и внешние интеграции исключены согласованным планом.

## Итоговое переключение и интерфейс

Свежий снимок `/absolute/backups/2026-10-01-pre-cutover` содержит рабочую базу, 71 файл и все текущие незакоммиченные исходники. Чистая копия `2026-10-01-cutover-copy` мигрирована 006–012, проверена собранным сервером и повторно сверена после его остановки. `2026-10-01-cutover-receipt.json` имеет статус installed; рабочий SQLite переключён атомарно.

`2026-10-01-post-cutover-runtime.json` подтверждает ready=200, 1 917 устройств с страницей 25, исходные NULL системы, карточку, одинаковую сводку сигналов, старый проектный adapter, авторизованное скачивание исходного документа и штатный SIGTERM. Пароли, пользователи и исходные значения не изменялись; тестовые аккаунты и 10 000 контрольных позиций в рабочую базу не переносились.

`2026-10-01-working-ui/report.json` подтверждает 32 сочетания восьми рабочих экранов и четырёх ширин, заполненную карточку КИП с фильтром и независимым выбором двух строк, отсутствие браузерных ошибок и инженерных записей. Повторное открытие страниц выявило и помогло исправить прежнее применение auth rate limit к GET /me: теперь ограничены только попытки входа/регистрации, обычные проверки сессии используют общий API budget. Регрессионный тест проверяет 70 чтений и блокирование 51-й попытки входа после общего бюджета login/register.

`2026-10-01-after-working-ui-preservation.json` повторно сверяет все исходные колонки/строки и 71 файл рабочей базы после браузера; foreign_key_check пуст, integrity_check=ok. На обновлённом Puppeteer просмотрены все семь страниц PDF сигналов/опросников: обрезания и наложений нет, кириллица и 35 повторов длинного текста сохранены (`dependency-rehearsal/data/pdf-final-qa/text-check.json`).

Итоговый пакет: `/absolute/backups/2026-10-01-final-release-verified`, 188 файлов в manifest; runtime-данные и устанавливаемые зависимости исключены из portable artifact. Общий API limiter возвращает API_RATE_LIMITED с requestId; реальный исчерпанный бюджет проверен на отдельном процессе рабочего сервера, маршруты live/ready остались доступны (`2026-10-01-rate-limit-runtime.json`). Чистая production-установка и runtime-проверка финального пакета фиксируются в `2026-10-01-final-release-verification.json` и `2026-10-01-final-release-runtime.json`.
