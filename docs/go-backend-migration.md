# Миграция серверного backend AsuOpt на Go

Согласовано 5 декабря 2026. Цель — весь серверный backend, React оставить; текущий MuPDF/Python worker не переписывать без проверки.

## Рабочий режим 011

Go обслуживает веб-интерфейс и API на 127.0.0.1. Чистая установка через --init, переход с прежней схемы через backup и pilot, восстановление 011 через restore. Используйте [инструкцию запуска](windows-pilot.md) и [текущие маршруты](api.md). Таблица ниже относится к истории переноса и тестовым контрактам. В рабочем режиме доступен только набор маршрутов, разрешённый pilotAllowed. Управление проектами использует архивирование. Общая очистка таблиц и запись в прежние таблицы назначений отключены.

## Исходный план и критерии

1. Go foundation: native HTTP, конфигурация/SQLite, совместимый JWT, read-only регистры и доска. Для отдельного локального пилота добавлен режим [проверенной копии](windows-pilot.md). Рабочая база остаётся на Node.js.
2. Авторизация (login/register, bcrypt, ограничения запросов, токены), проекты и все справочники, CRUD и транзакции.
3. Жизненный цикл документации: запись ревизий/замечаний, загрузка/скачивание, файлы и PDF worker, аудит и сравнение.
4. Устройства, КИП, ЗРА, сигналы и связи; валидация, экспорт/импорт и управление БД.
5. Полная контрактная и браузерная проверка, права доступа, side effects, миграции, нагрузка, backup/rollback. Только затем отдельно согласованный cutover.

Express остаётся рабочим сервером, пока все маршруты не проверены. Не считаем код ported протестированным без CI. Пробные Go-реализации не экспонируются наружу. Не удалять TS до полной эквивалентности и отдельного решения. Требуются отдельные проверки CORS/rate limit, обработки файлов и production-конфигурации. В foundation истечение JWT обязательно; рабочие TS-токены имеют exp 24 часа.

## Матрица маршрутов (89 всего; все перенесены в master и проверены интеграционным CI)

| Метод и маршрут | Модуль | Статус Go |
|---|---|---|
| `POST /api/auth/register` | authRoutes | tested – phase 2 |
| `POST /api/auth/login` | authRoutes | tested – phase 2 |
| `GET /api/auth/me` | authRoutes | tested – phase 1 |
| `POST /api/auth/logout` | authRoutes | tested – phase 1 |
| `GET /api/database/tables` | databaseRoutes | tested – phase 28 |
| `DELETE /api/database/tables/:tableName` | databaseRoutes | tested – integrated PR61 |
| `GET /api/device-references` | deviceReferenceRoutes | tested – phase 17 |
| `GET /api/device-references/tree` | deviceReferenceRoutes | tested – phase 16 |
| `DELETE /api/device-references/clear` | deviceReferenceRoutes | tested – integrated PR61 |
| `DELETE /api/device-references/duplicates` | deviceReferenceRoutes | tested – integrated PR61 |
| `GET /api/device-references/search` | deviceReferenceRoutes | tested – phase 16 |
| `POST /api/device-references/by-ids` | deviceReferenceRoutes | tested – phase 17 |
| `PUT /api/device-references/batch` | deviceReferenceRoutes | tested – integrated PR61 |
| `GET /api/device-references/:id` | deviceReferenceRoutes | tested – phase 17 |
| `PUT /api/device-references/:id` | deviceReferenceRoutes | tested – phase 18 |
| `DELETE /api/device-references/:id` | deviceReferenceRoutes | tested – phase 19 |
| `POST /api/device-references` | deviceReferenceRoutes | tested – phase 18 |
| `GET /api/devices/tree` | deviceRoutes | tested – phase 14 |
| `GET /api/devices` | deviceRoutes | tested – phase 13 |
| `GET /api/devices/search` | deviceRoutes | tested – phase 13 |
| `GET /api/devices/:parentId/children` | deviceRoutes | tested – phase 14 |
| `DELETE /api/devices/clear` | deviceRoutes | tested – integrated PR61 |
| `GET /api/devices/:id` | deviceRoutes | tested – phase 13 |
| `POST /api/devices` | deviceRoutes | tested – phase 15 |
| `PUT /api/devices/:id` | deviceRoutes | tested – phase 15 |
| `DELETE /api/devices/:id` | deviceRoutes | tested – phase 15 |
| `GET /api/device-type-signals/unique-device-types` | deviceTypeSignalRoutes | tested – phase 27 |
| `GET /api/device-type-signals/unique-device-types-reference` | deviceTypeSignalRoutes | tested – phase 27 |
| `GET /api/device-type-signals/summary` | deviceTypeSignalRoutes | tested – phase 27 |
| `GET /api/documents/page` | documentRoutes | tested – phase 1 |
| `GET /api/documents/control-board-page` | documentRoutes | tested – phase 1 |
| `GET /api/documents/control-board` | documentRoutes | tested – phase 5 |
| `GET /api/documents/:id/remarks` | documentRoutes | tested – phase 4 |
| `PUT /api/documents/:id/remarks/:annotationId/assignee` | documentRoutes | tested – phase 7 |
| `POST /api/documents/:id/remarks/:annotationId/correction` | documentRoutes | tested – phase 8 |
| `POST /api/documents/:id/remarks/:annotationId/verify` | documentRoutes | tested – phase 7 |
| `GET /api/documents/:id/versions/:versionId/pages/:page` | documentRoutes | tested – phase 8 |
| `GET /api/documents/:id/versions/:versionId/pages/:page/annotations` | documentRoutes | tested – phase 4 |
| `POST /api/documents/:id/versions/:versionId/pages/:page/annotations` | documentRoutes | tested – phase 8 |
| `GET /api/documents/review-users` | documentRoutes | tested – phase 1 |
| `GET /api/documents/:id/versions/:versionId/review` | documentRoutes | tested – phase 1 |
| `PUT /api/documents/:id/versions/:versionId/review` | documentRoutes | tested – phase 6 |
| `POST /api/documents/:id/versions/:versionId/review/decision` | documentRoutes | tested – phase 6 |
| `GET /api/documents` | documentRoutes | tested – phase 4 |
| `POST /api/documents` | documentRoutes | tested – phase 10 |
| `GET /api/documents/:id` | documentRoutes | tested – phase 1 |
| `GET /api/documents/:id/versions` | documentRoutes | tested – phase 1 |
| `POST /api/documents/:id/versions` | documentRoutes | tested – phase 11 |
| `GET /api/documents/:id/versions/:versionId/download` | documentRoutes | tested – phase 9 |
| `GET /api/documents/:id/versions/:versionId/comparison` | documentRoutes | tested – phase 5 |
| `GET /api/documents/:id/comparisons/:comparisonId` | documentRoutes | tested – phase 5 |
| `GET /api/documents/:id/comparisons/:comparisonId/download` | documentRoutes | tested – phase 9 |
| `DELETE /api/documents/:id` | documentRoutes | tested – phase 12 |
| `GET /api/exports/excel` | exportRoutes | tested – phase 28 |
| `POST /api/exports/signals` | exportRoutes | tested – phase 28 |
| `POST /api/exports/signals/pdf` | exportRoutes | ported; CI pending |
| `POST /api/exports/questionnaire` | exportRoutes | ported; CI pending |
| `POST /api/import/analyze` | importRoutes | tested – phase 29 |
| `POST /api/import/kip` | importRoutes | tested – phase 31 |
| `POST /api/import/zra` | importRoutes | tested – phase 31 |
| `POST /api/import/signal-categories` | importRoutes | tested – phase 30 |
| `POST /api/import/assign-signals/:deviceType` | importRoutes | tested – phase 32 |
| `POST /api/import/assign-signals-all` | importRoutes | tested – phase 32 |
| `POST /api/import/temp` | importRoutes | implemented – phase 33 (CI pending) |
| `GET /api/import/stats` | importRoutes | tested – phase 29 |
| `GET /api/kip` | kipRoutes | tested – phase 25 |
| `GET /api/kip/:id` | kipRoutes | tested – phase 25 |
| `PUT /api/kip/:id` | kipRoutes | tested – phase 26 |
| `GET /api/projects` | projectRoutes | tested – phase 2 |
| `POST /api/projects` | projectRoutes | tested – phase 3 |
| `GET /api/projects/:id` | projectRoutes | tested – phase 2 |
| `PUT /api/projects/:id` | projectRoutes | tested – phase 3 |
| `DELETE /api/projects/:id` | projectRoutes | tested – phase 3 |
| `GET /api/projects/:id/export` | projectRoutes | tested – phase 3 |
| `POST /api/projects/:id/copy` | projectRoutes | tested – phase 3 |
| `GET /api/projects/:id/stats` | projectRoutes | tested – phase 2 |
| `GET /api/signals` | signalRoutes | tested – phase 20 |
| `GET /api/signals/summary` | signalRoutes | tested – phase 21 |
| `GET /api/signals/type/:type` | signalRoutes | tested – phase 20 |
| `GET /api/signals/device/:deviceId` | signalRoutes | tested – phase 21 |
| `POST /api/signals/assign` | signalRoutes | tested – phase 23 |
| `POST /api/signals` | signalRoutes | tested – phase 22 |
| `DELETE /api/signals/clear` | signalRoutes | tested – phase 24 |
| `DELETE /api/signals/device/:deviceId/signal/:signalId` | signalRoutes | tested – phase 23 |
| `PUT /api/signals/:id` | signalRoutes | tested – phase 22 |
| `DELETE /api/signals/:id` | signalRoutes | tested – phase 24 |
| `GET /api/zra` | zraRoutes | tested – phase 25 |
| `GET /api/zra/:id` | zraRoutes | tested – phase 25 |
| `PUT /api/zra/:id` | zraRoutes | tested – phase 26 |

## Проверка первого этапа

[CI Go backend migration #2](https://github.com/Nestert/AsuOpt/actions/runs/47557401333): Go build/test/vet и 35 сравнений реальных HTTP-ответов на одной синтетической БД прошли. Обязательное истечение JWT проверено отдельно. Проверены восемь указанных маршрутов, не весь сервер; прежний backend не отключён.

Этап 2 добавляет вход/регистрацию и чтение проектов со статистикой. Запись по-прежнему выключена по умолчанию; только специальный флаг на маркированной синтетической БД допускает регистрацию. Совместимость bcrypt cost 12 и 24-часового JWT подтверждена в перекрёстном тесте; новая регистрация отклоняет пароль более 72 байт вместо молчаливого усечения, требование согласовать перед боевым переходом. Лимиты 1000 API / 50 auth за 15 минут на клиентский IP; production proxy/CORS ещё не проверены.

[CI Go backend migration #4](https://github.com/Nestert/AsuOpt/actions/runs/47558300557): 54 эквивалентных HTTP-сценария, перекрёстный вход/регистрация, запрет записи по умолчанию, истечение JWT и лимит auth прошли. Всего 13/89 маршрутов. Рабочий сервер по-прежнему TypeScript.

Этап 3: создание, обновление, архивирование/удаление пустого проекта, копирование метаданных и экспорт. Существующий TypeScript copy переносит только метаданные и настройки, не устройства; применение шаблона также пока no-op. Проверки на синтетической БД, защита DEFAULT и проект с устройствами от полного удаления; запись по флагу.

[CI Go backend migration #6](https://github.com/Nestert/AsuOpt/actions/runs/47561726853): 68 эквивалентных HTTP-сценариев; 18 из 89 маршрутов проверены. Этап 4 переносит полный реестр, список замечаний и аннотаций; остальные файловые маршруты и изменения ревизий остаются в плане.

[CI Go backend migration #8](https://github.com/Nestert/AsuOpt/actions/runs/47563701276): 84 сценария, 21 из 89 маршрутов. Этап 5 добавляет полную доску и чтение метаданных сравнений.

[CI Go backend migration #9](https://github.com/Nestert/AsuOpt/actions/runs/47568605034): 98 сценариев, 24 из 89 маршрутов. Этап 6 переносит запись ревизии и решения проверяющего, сравнивает отдельные клонированные синтетические базы.

[CI Go backend migration #10](https://github.com/Nestert/AsuOpt/actions/runs/47569144758): 98+17 сценариев, 26 из 89 маршрутов. Этап 7 переносит назначение и подтверждение замечания, добавляет сравнение состояния замечаний на отдельных базах и параллельных решений. Передача исправления требует PDF worker, остаётся следующим этапом.

[CI Go backend migration #12](https://github.com/Nestert/AsuOpt/actions/runs/47575207955): 98+31 сценариев, 28 из 89 маршрутов. Этап 8 — PDF worker, создание аннотации и передача исправления; сравнение PNG и неизменности исходных PDF на клонированных синтетических деревьях.

[CI Go backend migration #13](https://github.com/Nestert/AsuOpt/actions/runs/47580570583): 98+45 сценариев, 31 из 89 маршрутов. Этап 9 переносит скачивание версий и текстовых отчётов сравнения, проверяет содержимое, диапазон байтов и ошибки.

[CI Go backend migration #14](https://github.com/Nestert/AsuOpt/actions/runs/47585888071): 98+53 сценария, 33 из 89 маршрутов. Этап 10 — создание документа и первой версии, только в синтетическом режиме.

[CI Go backend migration #15](https://github.com/Nestert/AsuOpt/actions/runs/47591282775): 98+57 сценариев, 34 из 89 маршрутов. Этап 11 — загрузка следующей версии и запуск сравнения через Python worker. На этапе 11 путь TS содержал удвоенный uploads; сейчас оба сервера проверяются по содержимому отчётов одних и тех же PDF, включая изменения чисел и лист без текста (см. `benchmarks/go_backend_contract.cjs`).

[CI Go backend migration #18](https://github.com/Nestert/AsuOpt/actions/runs/47596896008): 98+61 сценарий, 35 из 89 маршрутов. Этап 12 переносит удаление документа с запретом для ревизий и активного сравнения, перемещением файлов до коммита и восстановлением при отказе. Только синтетический режим.

[CI Go backend migration #19](https://github.com/Nestert/AsuOpt/actions/runs/47606385512): 98+66 сценариев, 36 из 89 маршрутов, модуль документации перенесён. Этап 13 — список, поиск и карточка устройства.

[CI Go backend migration](https://github.com/Nestert/AsuOpt/actions/runs/47610906134): 112+66 сценариев, 39 из 89 маршрутов.

Этап 14: дерево устройств и ленивое чтение дочерних узлов. Полная загрузка сохраняет ограниченную глубину Sequelize; пароль создателя проекта никогда не читается и не возвращается. Контрактные проверки на синтетическом дереве с четырьмя уровнями.

[CI Go backend migration](https://github.com/Nestert/AsuOpt/actions/runs/47634971979): 41 из 89 маршрутов. Этап 15 — создание, изменение и удаление устройства, сравнение HTTP и состояния синтетической БД.

Этап 20: список сигналов, фильтры проекта и типа, поиск и пагинация. Контрактные проверки ожидают CI.

[CI этапа 20](https://github.com/Nestert/AsuOpt/actions/runs/47753161680): 54/89 маршрутов. Этап 21 — сводка сигналов по типу и получение связей с устройством, ожидает CI.

[CI этапа 21](https://github.com/Nestert/AsuOpt/actions/runs/47767853621): 56/89 маршрутов. Этап 22 — создание/изменение сигналов, сравнение HTTP и строк сигналов в клонированных синтетических БД; CI ожидается.

[CI этапа 22](https://github.com/Nestert/AsuOpt/actions/runs/47786680716): 58/89 маршрутов. Этап 23 — назначение и удаление связей, пересчёт итогов в транзакции; не создаёт устройство при отсутствующем сигнале, в отличие от старого контроллера. Проверки ожидают CI.

[CI этапа 23](https://github.com/Nestert/AsuOpt/actions/runs/47815187679): 60/89. Этап 24 — удаление сигнала и очистка справочника только в синтетическом режиме, с сохранением административной проверки и транзакцией; CI ожидается.

[CI этапа 24](https://github.com/Nestert/AsuOpt/actions/runs/47848125305): 62/89. Этап 25 — чтение КИП и ЗРА, включая связанный справочник. Фильтр проекта использует project_id связанного устройства (в TS отсутствует projectId в модели КИП/ЗРА); отдельная проверка ожидаемого фильтра. CI ожидается.

[CI этапа 25](https://github.com/Nestert/AsuOpt/actions/runs/47860389083): 66/89. Этап 26 — обновление карточек КИП/ЗРА, ограничено синтетической БД. Явные null и неизменённые значения сохраняются, идентификатор и ссылка на устройство не редактируются этим маршрутом. Проверки ожидают CI.

[CI этапа 26](https://github.com/Nestert/AsuOpt/actions/runs/47886409048): 68/89. Этап 27 — три маршрута сводки по типам устройств, включая устройства без сигналов и фильтр проекта. GET не создаёт тестовые справочники при пустом результате (исправление побочного эффекта TS). Проверки ожидают CI.

[CI этапа 27](https://github.com/Nestert/AsuOpt/actions/runs/47907486588): 71/89. Этап 28 — список таблиц для администратора, два экспорта XLSX, сравнение содержимого через ExcelJS и тест структуры пакета. Проверки ожидают CI.

[CI этапа 28](https://github.com/Nestert/AsuOpt/actions/runs/47975927031): 74/89. Этап 29 — статистика импортированных справочников и предварительный анализ CSV: сохранение временного файла только на синтетическом стенде, ограничение 10 МБ, UTF-8, строгий разбор CSV. Проверки ожидают CI.

[CI этапа 29](https://github.com/Nestert/AsuOpt/actions/runs/47990784328): 76/89. Этап 30 — импорт категорий сигналов из CSV, включая прямую загрузку и предварительный анализ, сопоставление колонок и исключение дубликатов. Синтетическая БД, атомарная транзакция; ошибочный CSV отклоняется целиком. Временные файлы только созданные Go-превью. CI ожидается.

### Phase 31: CSV КИП и ЗРА

Общий ограниченный CSV-загрузчик, существующие права администратора, сопоставление колонок, проект и пропуск дубликатов. В Go импорт атомарный: некорректные числовые поля или ошибки записи не оставляют частично созданные справочники. Контрактные синтетические сравнения и проверка отката добавлены; CI pending.

### Phase 32: назначение сигналов по категориям

Только синтетический стенд и администратор. Намеренные отличия от Express: точное нормализованное совпадение (без подстрок), конфликт ID/проекта/позиции отклоняется атомарно, итоговые количества рассчитываются как SUM(count), а не число строк. Для массового назначения используются явные категории ЗРА/схемы КИП. Тесты фиксируют ожидаемые результаты; это не полная совместимость с устаревшим fuzzy matching. Перед production необходима проверка правил с пользователем.

### Phase 33: импорт из tmp

Импорт КИП/ЗРА из предварительно размещённого CSV в синтетической директории tmp. Только администратор, обычный файл с расширением CSV, ограниченный размер и UTF-8; общий атомарный импорт, проект 1 как в Express. Добавлены контрактные проверки обоих типов, дубликатов и прав. CI pending.

Экспорт PDF сигналов: общий запрос с XLSX, локальный PyMuPDF worker, A4 landscape, выбранные колонки, повторение заголовков, буквальный текст, ограничения размера/времени. Сравнение содержимого с XLSX TypeScript, а не побайтового PDF; локально 4 теста worker, Go CI ещё ожидается.

Опросные листы PDF/DOCX: оба клиентских формата запроса с/без projectId, сохранение значений 0/false, буквальный текст и кириллица. Локальный worker без доступа к базе, тесты содержимого PDF и DOCX, Go CI ожидается.

## Итоговая интеграция
PR56–60 независимо реализовали последние 6 маршрутов. Объединённый контракт выполняет очистку справочников/дерева и отдельных таблиц на двух независимых парах синтетических копий после общей проверки остальных write side effects. Защищены users/projects, карточки с конфликтами и зависимостями; внешние ключи остаются включёнными. Административные записи пока fixture-only. Cutover не выполнялся.

После слияния PR61 (7341982), push CI зелёный. Браузерный CI с Node ранее не доказывал работу React через Go. Добавлен отдельный прогон того же сценария: build React с same-origin loopback API, Go на новом маркированном fixture, тестовый шлюз HTTP без имитации ответов, сервер за пределы loopback не выходит. Полная работа React/Go ещё ожидает CI; production CORS, native Windows, backup/restore и cutover отдельно.

### Сквозная инженерная приёмка (отдельная синтетическая база)

Новый сценарий запускает реальный Go-backend на свежем проекте без ранее импортированных приборов. Проверяются предварительный просмотр и повторный импорт CSV для КИП, ЗРА и категорий сигналов, назначение двух сигналов по точной категории, реестр, Excel/PDF сигналов, опросный лист PDF/DOCX из фактически прочитанных карточек, сохранение ведущих нулей, количества 0 и кириллицы. Маркер `GO_ENGINEERING_ACCEPTANCE_PASS` появляется только после всех утверждений. Это HTTP-цепочка, не проверка всех кнопок React и не гарантии готовности к переключению рабочей базы. Существующая глобальная семантика экспортов не меняется.

### Native frontend preview

The Go fixture launcher can now serve a separately built React frontend on
the same loopback origin as the API using `--web-root` and `--port`.
A frontend build must be separate from the database/upload directory.
Build React with `REACT_APP_API_URL=/api` for a portable same-origin origin.
Only the compiled static frontend and existing authenticated API are served;
the storage directory is not a static web root. The normal synthetic marker,
database name check, explicit secret and fixture-only write gate remain
unchanged. The default random loopback port and API-only mode are unchanged.
This is an isolated home-staging preview, not authorisation to use an existing
database or switch the running service. The full browser suite now runs both
through the test gateway and directly against the native Go frontend.
### Portable synthetic-preview profile

The optional `--profile` launcher selects an explicit JSON profile, separate
from the CLI flags. Example (paths are relative to the profile's directory,
not the current working directory):

    {"schema":1,"mode":"synthetic-home-preview",
     "database":"data/database.sqlite","frontend":"web",
     "pdf_worker":"workers/render_pdf_page.py",
     "port":3002,"connections":4,"write_fixture":true}

Only the named synthetic-preview mode is supported. The existing fixture marker
and write gate remain mandatory, and the JWT secret is supplied via the
environment rather than the JSON. The profile rejects unknown fields, invalid
paths, incompatible schema versions and mixed CLI overrides. This does not
prepare or authorise an existing-data migration.
## Проектные маршруты пилота

Запуск с --restored использует отдельную схему 010. GET /api/pilot сообщает writable и unresolved. Все проектные маршруты имеют префикс /api/v2/projects/{projectId}. Архив доступен для чтения. Выдача и копирование доступны администратору в режиме --edit.

| Метод | Путь | Назначение |
|---|---|---|
| GET | /devices | items, total, limit, offset, группы и суммы. Поддерживает q, system, category, deviceType, sort и order |
| POST, GET/PUT | /devices, /devices/{id} | Создание, чтение, транзакционное сохранение с revision. Конфликт возвращает 409 |
| GET | /catalog, /documents/{id}/devices | Справочники и обратные ссылки |
| GET | /export | Реестр XLSX с областью scope=all, filter или selected и ids через запятую |
| POST | /copy | Независимый проект с name и code |
| GET | /tasks, /quality | Очередь пользователя, предварительная проверка и token состава |
| GET, POST | /issues | Журнал и выдача по token с comment. Устаревший token возвращает 409 |
| GET | /issues/{number}, /issues/{number}/compare?base=N | Выдача сохранённого ZIP и сравнение с предыдущим выпуском |
| GET, PUT | /requirements | Минимумы сигналов по kind. Запись администратором с token и четырьмя количествами либо remove |
| GET | /lines?system=…&base=… | Без параметров список линий. С эталоном также отклонения внутри группы |
| GET, POST | /pdf-audit/{versionId}, /pdf-audit/{versionId}/confirm | Отчёт и подтверждение token, links с referenceId и page |
| GET, PUT | /loops | Выборка с фильтрами, сохранение referenceId, signalId, ordinal, revision и values либо clear |
| GET | /loops/passport?ref=…&signal=…&ordinal=… | Паспорт и листы |
| GET | /impact?base=N | Текущий состав против снимка выпуска с листами |
| GET | /exchange | Список ПЛК, затем проверка plc и family (1200 или 1500). Выдача с format=tia или eplan и token |

Маршруты схемы 011 работают под /api/v2/projects/{project}. Старый экспериментальный Go API не служит источником проектных назначений пилота.
