# Документация API

Сервер предоставляет REST API на порту **3001**. Все прикладные маршруты, кроме `/api/auth/login`, `/api/auth/register` и `/api/auth/config`, требуют JWT Bearer token. Интерактивная спецификация доступна по адресу `http://localhost:3001/api-docs`.

## Основные группы маршрутов

| Группа | Маршруты | Доступ | Назначение |
| --- | --- | --- | --- |
| Auth | `POST /api/auth/login`, `POST /api/auth/register`, `GET /api/auth/me`, `POST /api/auth/logout` | Public для login/register, token для me/logout | Аутентификация и профиль пользователя |
| Projects | `/api/projects`, `/api/projects/:id`, `/api/projects/:id/export`, `/api/projects/:id/copy`, `/api/projects/:id/stats` | Token | Управление проектами |
| Device references | `/api/device-references`, `/api/device-references/tree`, `/api/device-references/search`, `/api/device-references/by-ids`, `/api/device-references/batch` | Token; batch доступен пользователю после 007, clear/duplicates admin | Справочник устройств, дерево, поиск и массовые операции |
| Devices | `/api/devices`, `/api/devices/tree`, `/api/devices/search`, `/api/devices/:parentId/children` | Token; clear admin | Иерархическая модель устройств |
| Signals | `/api/signals`, `/api/signals/summary`, `/api/signals/type/:type`, `/api/signals/device/:deviceId`, `/api/signals/assign` | Token; изменение справочника и clear admin | Справочник сигналов и назначения |
| Device type signals | `/api/device-type-signals/*` | Token | Сводные сигналы по типам устройств |
| Import | `/api/import/analyze`, `/api/import/kip`, `/api/import/zra`, `/api/import/signal-categories`, `/api/import/assign-signals*`, `/api/import/stats` | Admin | CSV импорт и назначение сигналов |
| Export | `/api/v2/projects/:projectId/exports`, `/api/v2/projects/:projectId/exports/preview`; прежние `/api/exports/*` | Token | Проектные XLSX/PDF/DOCX; адаптеры старых адресов |
| Documents | `/api/documents`, `/api/documents/:id/versions`, `/api/documents/:id/comparisons/:comparisonId` | Token | Документы проекта, версии, скачивание и сравнения |
| Database | `/api/database/tables`, `/api/database/tables/:tableName` | Admin | Просмотр и очистка allowlisted таблиц |

## Security и конфигурация

- `JWT_SECRET` обязателен в production.
- `CORS_ORIGINS` задает список разрешенных origins через запятую. Если переменная не задана, используются локальные origins `3000`, `3001`, `3002`.
- `ALLOW_PUBLIC_REGISTRATION=false` отключает публичную регистрацию; это значение по умолчанию во всех окружениях.
- destructive endpoints защищены `authenticateToken + requireAdmin`.

## Учётные записи и сессии (024)

`POST /api/auth/login` и регистрация при разрешённой настройке сохраняют сессию на 24 часа и возвращают привычный ответ `{token,user}`. `GET /api/auth/me` проверяет существование сессии и актуальную роль/активность пользователя в SQLite. `POST /api/auth/logout` завершает только текущую сессию. JWT предыдущей версии возвращает 401 `SESSION_REAUTH_REQUIRED`. JWT передаётся как непрозрачный bearer-токен. Клиент получает текущую роль из ответа API.

Личные операции находятся под `/api/v2/account`:

- `GET /` возвращает `{user,preferences}`. Настройки по умолчанию — `{startSection:"devices",devicePageSize:50,updatedAt:null}`.
- `PUT /preferences` принимает `{startSection,devicePageSize,expectedUpdatedAt}`. Разделы `devices|overview|jobs`, размеры `50|100|200`. Устаревший `expectedUpdatedAt` даёт 409.
- `POST /password` принимает `{currentPassword,newPassword}` и отвечает 204. Смена пароля в одной транзакции завершает все сессии. Неверный текущий пароль даёт 400 и ошибку поля `currentPassword`.
- `GET /sessions?limit=25&offset=0` возвращает `{items,total,limit,offset}`. У сессии есть ID, время входа и окончания, браузер и признак текущего входа.
- `DELETE /sessions/:id` завершает свою выбранную сессию и отвечает 204. Сессия другого пользователя возвращает 404. `POST /sessions/revoke` с `{scope:"others"|"all"}` завершает другие или все свои сессии и возвращает `{revoked}`.

Административные операции находятся под `/api/v2/admin/users`:

- `GET /` принимает `q,role,status,limit,offset`. Статусы `active|inactive`, роли `admin|user`. Пользователи возвращаются без паролей.
- `POST /` принимает `{username,email,password,role?}`. Роль по умолчанию `user`. Ответ 201 содержит активную учётную запись.
- `PUT /:id` принимает `{role?,isActive?,expectedUpdatedAt}`. Изменение роли или активности завершает сессии пользователя. Администратор меняет эти поля только у другой учётной записи. Устаревшая версия возвращает 409.
- `POST /:id/sessions/revoke` завершает все сессии указанной учётной записи и возвращает `{revoked}`.

Для нового пароля при создании администратором или личной смене требуется минимум 12 символов и максимум 72 байта UTF-8. JWT и хэш пароля не передаются в профиле или списках. Права администратора и действующая сессия перепроверяются в транзакции записи.

## Доступ к проекту (025)

`GET /api/v2/projects` показывает только проекты пользователя. `total`, поиск и пагинация учитывают членство. Поле `role` в списке и карточке содержит `owner`, `editor` или `reader`. Новый проект или рабочая копия получает одного владельца — создавшего его пользователя. Для копии и создания из шаблона нужен доступ редактора или владельца к источнику.

Читатель просматривает проект, скачивает документы и формирует выгрузки. Редактор также меняет инженерные данные. Владелец редактирует метаданные и состояние проекта, управляет составом. Проектная очистка и окончательное удаление требуют также системных полномочий администратора. Невидимый или несуществующий проект даёт `404 PROJECT_NOT_FOUND`, недостающая проектная роль — `403 PROJECT_FORBIDDEN`. Для архивного проекта остаются чтение, экспорт и восстановление владельцем.

| Метод в `/api/v2/projects/:projectId` | Назначение |
|---|---|
| `GET /members?limit=50&offset=0` | Список участников с ролью и активностью, доступен участникам |
| `POST /members` | Владелец назначает роль действующей записи по точному `username`, тело `{ username, role }` |
| `PUT /members/:userId` | Владелец меняет роль, тело `{ role }` |
| `DELETE /members/:userId` | Владелец завершает участие, результат 204 |

Маршруты прежнего API используют ту же проверку проектного доступа. Для старых списков типов устройств и сводок обязателен `projectId`. Общие справочники сигналов считают назначения только по доступным проектам. Сравнение выпусков из исходного и скопированного проекта проверяет обе стороны. Отключение учётной записи прекращает доступ с её существующих сессий.

## Задачи и замечания (026)

В разделе `/api/v2/projects/:projectId` читатель получает список. Редактор и владелец меняют данные действующего проекта. Записи принимают только существующие объекты этого проекта.

| Метод | Сценарий |
|---|---|
| `GET /tasks` | Список задач. Фильтры `status`, `assigneeId`, `limit`, `offset` |
| `POST /tasks` | `{ requestKey, title, details, assigneeId, dueDate, status }`. Срок в формате `YYYY-MM-DD`. Статусы `open/in_progress/done` |
| `PUT /tasks/:id` | Поля задачи с `expectedUpdatedAt` вместо `requestKey` |
| `GET /remarks` | Список замечаний. `targetKind` и `targetId` передаются парой. Доступны `status`, `limit`, `offset` |
| `POST /remarks` | `{ requestKey, targetKind, targetId, text }`. Объект — `device` или `document` |
| `PUT /remarks/:id` | `{ status, expectedUpdatedAt }`. Статусы `open/resolved` |

UUID создания можно повторить с тем же телом. Другое тело с тем же ключом даёт 409. При конфликте версии обновите список. Новый ответственный должен быть действующим владельцем или редактором проекта. Исторический ответственный остаётся виден после отзыва участия или отключения. У завершённой задачи появляется `completedAt`. Протоколы проверки и статусы объектов от этого действия не меняются. Замечание об удалённом объекте сохраняет название и возвращает `targetAvailable: false`.

## Инженерные параметры (F21, миграция 027)

Префикс `/api/v2/projects/:projectId/engineering`. Для `kind=kip` и `kind=zra` параметр `id` — канонический ID DeviceReference. Для `kind=signal` — UUID отдельного сигнала.

| Метод | Результат |
|---|---|
| `GET /range-preview?kind=kip&id=101` | Прежний предпросмотр диапазона КИП или сигнала |
| `GET /parameters?kind=kip&id=101` | Исходные поля, предпросмотр, `sourceToken`, последняя версия и её статус |
| `POST /parameters?kind=kip&id=101` | Явное подтверждение с `requestKey`, `sourceToken`, `expectedRevision` и `decision` |
| `GET /parameters/history?kind=kip&id=101&limit=10&offset=0` | История с исходными данными, решением, автором и датой |
| `GET /parameters/compare?leftKind=kip&leftId=101&rightKind=kip&rightId=102` | Сравнение подтверждённых актуальных параметров внутри проекта |

Первая версия ожидает `expectedRevision: 0`. Варианты решения — `{ method: "candidate" }`, `{ method: "manual_range", min, max, unit, note }` и `{ method: "manual_nominals", dn, pn, note }`. Для ручных решений требуется обоснование. В обозначениях можно указать один из DN и PN, передав `null` для второго. Редактор и владелец записывают новые версии. Архив допускает чтение и сверку. Конфликт исходных полей или последней версии возвращает 409. Повтор ключа с тем же решением возвращает первоначальную версию.

Численная сверка работает для совпадающих величин и единиц СИ. DN и PN сверяются как обозначения. Исходное число в поле арматуры требует ручного решения, если префикс отсутствует. Исходные строки и отдельная отметка проверки сигнала сохраняются. [Справочник СИ BIPM](https://www.bipm.org/en/publications/si-brochure) · [Коэффициенты NIST](https://www.nist.gov/pml/special-publication-811/nist-guide-si-appendix-b-conversion-factors/nist-guide-si-appendix-b8) · [Термины ISO](https://www.iso.org/obp/ui?_escaped_fragment_=iso%3Astd%3Aiso%3A17292%3Aed-2%3Av1%3Aen)

## Документы

Документы загружаются multipart-запросами:

- `POST /api/documents`: поля `projectId`, `name`, optional `description`, `changeComment`, файл `file`.
- `POST /api/documents/:id/versions`: optional `changeComment`, файл `file`.
- `GET /api/documents/:id/versions/:versionId/download`: скачивание версии.
- `GET /api/documents/:id/versions/:versionId/comparison`: последний отчет сравнения для версии.
- `GET /api/documents/:id/comparisons/:comparisonId/download`: скачивание текстового отчета.

Для production таблицы документов создаются миграцией `server/src/migrations/005_add_documents.sql`.

## API v2: подготовленные маршруты чтения

Маршруты требуют JWT и схему после миграции 006. На старой схеме возвращается `503` с кодом `MIGRATION_REQUIRED`. Рабочая база пока не переключена; см. [состояние переработки](redesign-progress.md).

- `GET /api/v2/projects/:projectId/devices`: `{ items, total, limit, offset }`; `limit=100` по умолчанию, максимум 500. Параметры: `q`, `deviceType`, `dataCategory=kip|zra|unknown`, `systemCode`, `noSystem=true|false`, `sort=posDesignation|deviceType|description|systemCode|updatedAt`, `order=ASC|DESC`, `offset`.
- `GET /api/v2/projects/:projectId/devices/:deviceId`: `{ device, kip, zra, signals }`. `deviceId` — основной ID `DeviceReference`. Чужой ID возвращает 404. Устройство содержит `signalCounts: { AI, AO, DI, DO }`.
- `GET /api/v2/projects/:projectId/signals/summary`: `{ AI, AO, DI, DO }`, вычисленные из назначений текущего проекта. Архивные проекты доступны для чтения.

Список также содержит `signalCounts` на каждой строке. Сортировка имеет дополнительный ключ `id` для стабильной пагинации. Пустая система включает NULL/пустую строку. Сочетание `noSystem=true` и `systemCode` отклоняется. Символы `%` и `_` в поиске трактуются буквально; SQLite LIKE не выполняет регистронезависимое сравнение кириллицы. Ошибки параметров: `{ error: { code, message, fieldErrors, requestId }, message }`.

## API v2: транзакционная запись (схема 007)

Все операции требуют JWT; обычный пользователь может вести данные своего текущего проекта. В архивном проекте запись возвращает `409 PROJECT_ARCHIVED`. Общие схемы: `server/src/contracts/devices.ts`.

- `POST /api/v2/projects/:projectId/devices`: `{ device: { posDesignation, deviceType, dataCategory?, ... }, kip?, zra? }`; ответ 201 — полная карточка. Категория по умолчанию `unknown`; параметры должны соответствовать категории. Поля идентификаторов и проекта внутри тела не принимаются.
- `PUT /api/v2/projects/:projectId/devices/:deviceId`: `{ expectedUpdatedAt, device: { ... }, kip?, zra?, clearPreviousParameters? }`; параметры и общие поля сохраняются вместе. `expectedUpdatedAt` берётся из текущей карточки. Устаревшая версия — `409 DEVICE_CHANGED`. Заполненные параметры при смене категории удаляются только с `clearPreviousParameters=true`.
- `DELETE /api/v2/projects/:projectId/devices/:deviceId`: тело `{ expectedUpdatedAt }`; ответ 204. Удаляются параметры, назначения и исключения; дети остаются без родителя. Старые записи `Device` сохраняются как исторические.
- `PUT /api/v2/projects/:projectId/devices/:deviceId/signals/:signalId`: `{ count }`, целое от 0 до 1 000 000. Создаёт или обновляет одно ручное назначение; возвращает полную карточку.
- `DELETE /api/v2/projects/:projectId/devices/:deviceId/signals/:signalId`: ответ 204. Ручное исключение сохраняется, чтобы повторное автоматическое назначение не вернуло удалённый сигнал. Ручное назначение того же сигнала снимает исключение.
- `POST /api/v2/projects/:projectId/signals/auto-assign`: `{ deviceIds, signalCategory }`; назначает по одному экземпляру определений общего справочника выбранной категории. Категория должна соответствовать типу устройства, схеме подключения КИП или категории ЗРА. Сравнение учитывает кириллицу, регистр и повторяющиеся пробелы. Ответ `{ created, preserved, devices }`; любые ошибки откатывают весь набор.
- `POST /api/v2/projects/:projectId/devices/batch/preview`: `{ deviceIds, changes: { device?, kip?, zra? } }`, до 500 уникальных выбранных ID. Каждый изменяемый атрибут: `{ operation: "keep" }`, `{ operation: "set", value }` или `{ operation: "clear" }`. `set:null` отклоняется; очистка обязательного типа устройства запрещена. Категория, обозначение и родитель массово не меняются. Ответ `{ items: [{ before, after, changed }], total, affected, previewToken }`.
- `POST /api/v2/projects/:projectId/devices/batch/apply`: такое же тело плюс `previewToken`. Ответ `{ updated, deviceIds }`. Если данные, выбор или изменения отличаются от предпросмотра, возвращается `409 BATCH_PREVIEW_STALE`; ни одно устройство не записывается.

На рабочей старой схеме запись v2 возвращает `503 MIGRATION_REQUIRED`; переключение базы отложено до завершения адаптеров и остальных этапов плана.

## Навигация нового клиента

`GET /api/v2/projects/:projectId/devices/groups` возвращает компактный массив `{ systemCode: string|null, deviceType, count }` только выбранного проекта. Пустые и пробельные коды группируются как `null` («Без системы»). Устройства в группу не включаются: клиент запрашивает их через обычный пагинированный список с `systemCode`/`noSystem` и `deviceType`.

`GET /api/auth/config` доступен до входа и возвращает `{ publicRegistration: boolean }`. По умолчанию `ALLOW_PUBLIC_REGISTRATION=false` во всех окружениях; форма регистрации появляется только при `true`.

## Сигналы v2 (схема 007)

- `GET /api/v2/projects/:projectId/signals`: пагинированные определения с количествами выбранного проекта; по умолчанию `assignedOnly=true`. `assignedOnly=false` добавляет определения без назначений с количеством 0. Область проекта обязательна даже при отсутствии назначений.
- `GET /api/v2/signals`: глобальный справочник; `totalCount` рассчитывается по назначениям всех проектов. Проектный контекст в query здесь не принимается.
- Общие параметры списков: `limit` 1–500 (по умолчанию 100), `offset`, `q`, `type=AI|AO|DI|DO`, `sort=type|name|createdAt|updatedAt|totalCount`, `order=ASC|DESC`. Ответ `{ items, total, limit, offset }`; поиск трактует `%`, `_` и `!` буквально.
- `POST /api/v2/signals` (admin): `{ name, type, description?, category?, connectionType?, voltage? }`, ответ 201. `PUT /api/v2/signals/:signalId` (admin) принимает непустой patch этих полей. Количество и ID из тела не принимаются.
- `DELETE /api/v2/signals/:signalId` (admin): ответ 204. Определение с назначениями в любом проекте защищено `409 SIGNAL_IN_USE`; глобальное удаление не снимает чужие назначения.

## Адаптеры прежних маршрутов после 007

`/api/device-references`, `/api/devices`, `/api/kip`, `/api/zra` и `/api/signals` на новой схеме используют те же транзакционные службы, что v2. До миграции сохраняются прежние обработчики. Схема 006 без 007 отвечает `503 MIGRATION_REQUIRED`; ошибки проверки схемы не разрешают возврат к старой записи.

Правила переходного контракта:

- Проектные операции обязательно получают `projectId` в query или теле; допускается `reference.projectId` при создании. Все одновременно переданные контексты должны совпадать. ID или проект по умолчанию не используются для определения контекста.
- Все устройства на новой схеме используют **ID DeviceReference**, включая `/api/devices/:id`, сигналы и дочерние позиции. Старые числовые ID таблицы `devices` не угадываются и не преобразуются по совпадению числа. `/devices` сохраняет алиасы `deviceDesignation` и `parentId` для названий полей.
- `/device-references/:id` сохраняет форму `{ reference, kip, zra, dataType }`. Создание принимает `{ reference, dataType?, kip?, zra?, projectId? }`. Общие и специальные поля проходят общие схемы и записываются вместе.
- Изменение/удаление устройства и изменение отдельной записи КИП/ЗРА требуют `expectedUpdatedAt` основной карточки. `PUT /device-references/:id` принимает плоские общие поля плюс `kip?`, `zra?`, `clearPreviousParameters?`. Архивные проекты защищены так же, как в v2.
- Массовая запись обычным пользователем: `POST /device-references/batch/preview` принимает `{ projectId, ids, updates?, kipUpdates?, zraUpdates? }`; `PUT /device-references/batch` требует то же тело и возвращённый `previewToken`. Пропущенное поле означает «не менять», `null` — очистку; отмена изменений токена и сбои проверяются основной службой.
- `/signals/device/:deviceId`, `/signals/assign` и удаление назначения используют основной ID и обязательный проект. `/signals/summary?projectId=...` сохраняет массив `{ type, totalCount }`, вычисленный из явных назначений. `/signals?projectId=...&filterByProject=true` возвращает только определения с назначениями выбранного проекта и его количества.
- Старые массивы сохранены как переходный формат; передача `limit`/`offset` для справочников устройств/сигналов возвращает объект страницы. Непагинированный список устройств ограничен 100 строками, КИП/ЗРА и общий справочник сигналов — 1000. При ограничении выдаётся `X-Items-Limited: true`; для полной выборки используйте страницы v2.
- Старые глобальные `clear`/`duplicates` после миграции отвечают `410 LEGACY_OPERATION_RETIRED`. Необработанные прежние маршруты также не передаются старым операциям записи.

Адаптеры импорта, экспорта и остальные административные операции пока требуют отдельного перехода. Старые клиентские службы также должны передавать новый контекст/версию; переключение рабочей базы до завершения этого перехода не разрешено.


### Проекты и полное копирование

Для новых операций проектов требуется миграция 008. `GET /api/v2/projects` возвращает `{items,total,limit,offset}`; поддержаны `q`, `status=active|archived|template`, `sort=name|code|status|createdAt|updatedAt`, `order=ASC|DESC`, страницы до 500 записей. DTO включает настоящие `deviceCount`/`documentCount`, сырые сохранённые `settings` и метаданные.

- `POST /api/v2/projects`: `{name,code,description?,settings?}`. Код нормализуется в верхний регистр и проверяется без учёта регистра. Настройки — JSON объект или null.
- `GET /api/v2/projects/:projectId`: метаданные проекта.
- `PUT /api/v2/projects/:projectId`: изменения и обязательный `expectedUpdatedAt` (строка либо null для исходной пустой версии). Статусы меняются этим же маршрутом. Конфликт версии — `409 PROJECT_CHANGED`; архив блокирует правку остальных полей. Неуказанные настройки сохраняются.
- `POST /api/v2/projects/:projectId/copy`, `POST /api/v2/projects/from-template/:projectId`: `{name,code,description?}`. Результат `201 {projectId,operationId,devices,documents,versions,project}` только после полного переноса и фиксации файлов/данных. Отсутствующие, изменившиеся или небезопасные исходные файлы вызывают откат, без частично созданного проекта.

Старые `/api/projects` после 008 адаптированы к тому же сервису. Массив без пагинации ограничен 500 проектами, признак усечения — `X-Items-Limited`; PUT и мягкий DELETE требуют `expectedUpdatedAt` в теле. Создание с `templateId` и старый `/:id/copy` используют полный механизм копирования. Окончательный DELETE требует администратора, схему 012 и подтверждённый предпросмотр; контракт описан ниже.


### Сравнения и постоянная очередь (миграция 009)

- `POST /api/v2/projects/:projectId/documents/:documentId/comparisons`: `{baseVersionId,targetVersionId,requestKey?}`. Версии принадлежат указанному документу. Ответ 202 включает метаданные сравнения и `jobId`. Повтор пары версий без requestKey возвращает существующий результат. Для явного повторного анализа передайте новый UUID requestKey; повтор того же ключа идемпотентен.
- `GET /api/v2/projects/:projectId/documents/:documentId/comparisons/:comparisonId`: результат и объект `job` со стадией, состоянием и реальными счётчиками.
- `GET /api/v2/projects/:projectId/jobs/:jobId`: `{id,projectId,status,stage,completed,total,attempts,result,error}`. Чужой проект — 404; все маршруты требуют авторизацию.

Состояния задания queued/running/cancel_requested/completed/failed/cancelled отличаются от результата сравнения: DONE — полное извлечение, PARTIAL — неполное, UNAVAILABLE — сравнить текст достоверно невозможно, FAILED — ошибка исполнения, CANCELLED — отмена до публикации результата. completed задания означает завершение обработки, а не успешное извлечение всего текста. Стадии extracting_base/extracting_target/comparing; счётчики относятся к двум файлам. reportJson содержит pageCount, comparedPages, partialPages, unavailablePages, changedPages и diffs по страницам с исходным/новым текстом и оценкой покрытия. Исторические отчёты без этих данных показываются с предупреждением.

### Документы и версии (миграция 010)

Все операции требуют JWT и явного projectId. Архивные проекты доступны для чтения.

- `GET /api/v2/projects/:projectId/documents`: `{items,total,limit,offset}`, параметры `q`, `limit` (1–100, по умолчанию 25), `offset`. Поиск названия и описания учитывает кириллицу независимо от регистра.
- `POST .../documents`: multipart `file` (непустой, до 50 МБ), `name`, `description?`, `changeComment?`, `requestKey?` (UUID). Ответ 201: `{document,version,comparisonId,operationId}`. Повтор ключа с тем же содержимым возвращает сохранённую версию; другое содержимое даёт 409 UPLOAD_KEY_CONFLICT.
- `GET .../documents/:documentId`: метаданные, versionCount и latestVersion.
- `PUT .../documents/:documentId`: `{name,description?,expectedUpdatedAt}`. Конфликт формы — 409 DOCUMENT_VERSION_CONFLICT; ошибки полей включают fieldErrors и requestId.
- `GET .../documents/:documentId/versions`: серверная пагинация с таким же envelope; версии отсортированы по номеру убыванию, имеют comparisonId/comparisonStatus, не содержат внутренних путей.
- `POST .../documents/:documentId/versions`: multipart `file`, `expectedUpdatedAt`, `changeComment?`, `requestKey?`, `compareWithPrevious?` (строки true/false, по умолчанию true). Для NULL timestamp передайте строку null. Версия, сравнение, задание и подтверждение файла фиксируются одной транзакцией. Ответ как при создании документа.
- `GET .../documents/:documentId/versions/:versionId/download`: авторизованное вложение, Cache-Control private/no-store. Проверяет принадлежность документа и версии, размер и SHA-256 нового файла; запрещает символьные ссылки и выход за STORAGE_DIR. Поддерживает файлы копий проектов.
- `GET .../documents/:documentId/versions/:versionId/comparison`: последнее сравнение версии или null.
- `GET .../documents/:documentId/comparisons/:comparisonId/download?format=txt`: текстовый отчёт для DONE/PARTIAL/UNAVAILABLE.
- `DELETE .../documents/:documentId`: `{expectedUpdatedAt}`; возвращает `{documentId,operationId,cleanupPending}`. Документ, версии, сравнения и задания удаляются одной транзакцией. При ошибке физической очистки cleanupPending=true; журнал позволяет завершить её после перезапуска. Файлы, на которые ссылаются оставшиеся версии, сохраняются.

Прежний `/api/documents` на схеме 010 — адаптер того же сервиса. Во всех запросах передаётся projectId в query или multipart/body; противоречащие контексты отклоняются. Без limit/offset списки возвращаются старым массивом, максимум 100 элементов с заголовком X-Items-Limited. Новая версия и удаление требуют expectedUpdatedAt. На промежуточной/повреждённой канонической схеме адаптер возвращает 503, не включает прежнюю нетранзакционную запись. `/uploads` не обслуживается публично.

### Проверенный импорт устройств (миграция 011)

JWT обязателен; обычный пользователь импортирует в выбранный проект. Архив блокирует загрузку, новый предпросмотр, применение и уже поставленные в очередь записи; анализ/отчёты доступны для чтения. Все пути начинаются с `/api/v2/projects/:projectId/imports`.

- `POST /imports`: multipart file CSV/XLSX до 10 МБ и optional parse (JSON). Ответ 201 содержит session, sheets, table с заголовками/первыми 10 строками и totalRows. parse: sheet?, delimiter (`,`/`;`/tab/`|`, default `;`), encoding (utf-8/windows-1251/utf-16le, default utf-8), headerRow (физическая строка, default 1). Лимиты: 10 000 строк данных, 200 колонок, распакованный XLSX до 64 МБ.
- `GET /imports/:sessionId`: сохранённые session, config и previewToken; восстанавливает адрес мастера после обновления страницы. Без явного sheet XLSX открывает первый лист с заполненной строкой заголовков; список sheets содержит все листы.
- `POST /imports/:sessionId/analyze`: настройки parse; повторное чтение сохранённого файла с другим листом/кодировкой/заголовком.
- `POST /imports/:sessionId/preview?limit=25&offset=0`: `{parse,category,mapping,defaultDeviceType?,clearEmpty?}`. category: kip/zra/unknown; mapping связывает поле `device.posDesignation`, `device.deviceType`, другие общие поля или параметры `kip.*`/`zra.*` с индексом колонки от 0. Сопоставление обозначения обязательно. defaultDeviceType используется для новых позиций; clearEmpty=false сохраняет прежние значения пустых ячеек. Родители и назначения сигналов этим импортом не меняются; смена уже определённой категории требует отдельной правки карточки.
- `GET /imports/:sessionId/preview?limit=25&offset=0`: сохранённая страница `{items,total,limit,offset,counts,previewToken,warnings}`. Строка имеет физический rowNumber, designation, create/update/skip/error, deviceId, changes before/after, ошибки полей и причину пропуска. Повтор обозначения внутри файла даёт ошибку у всех его строк. Обозначения XLSX читаются с числовым форматом (ведущие нули сохраняются), целые количества проверяются по исходному числу без округления отображением. Формулы требуют сохранённый результат.
- `POST /imports/:sessionId/apply`: `{previewToken,requestKey,excludeErrorRows?}`. Ответ 202 `{jobId,sessionId}`. При ошибочных строках нужен явный excludeErrorRows=true. Состояние позиций проверяется при постановке и внутри общей транзакции применения; устаревший token даёт 409 IMPORT_PREVIEW_STALE либо failed задания при изменении после постановки. Повтор одного UUID возвращает прежнее задание; другой payload даёт JOB_KEY_CONFLICT. После успешной постановки предпросмотр фиксирован; тот же session нельзя снова применить другим ключом после успеха.
- `GET /imports/:sessionId/report?limit=25&offset=0`: job со стадией/счётчиками, result, текущий preview. result.rows и preview.items пагинируются; result имеет totalRows/limit/offset. Стадии validating/applying отражают работу; до фиксации completed=0, успешный COMMIT фиксирует все строки и их фактические ID. appliedCounts отдельно считает реально созданные/обновлённые позиции. failed сохраняет rolledBack=true, ошибку и appliedCounts=0.
- `GET /imports/:sessionId/report/download`, `GET /imports/:sessionId/jobs/:jobId/report/download`: полный JSON-отчёт завершённой или неудачной попытки, включая все строки и ошибки, Cache-Control private/no-store. Второй путь сохраняет доступ к прежнему отчёту после повторной попытки.

На немигрированной базе `/api/import` сохраняет прежнее поведение и административные права. На канонической схеме 011 маршруты устройств адаптируются к тому же сервису и доступны обычному пользователю. Нужен явный projectId в query/body; противоречивый контекст отклоняется. Отсутствующая миграция 011 или повреждённая история дают 503 MIGRATION_REQUIRED, без перехода к прежнему writer.

- `POST /api/import/analyze`: multipart file и optional parse (JSON); возвращает новый analysis и прежние headers/sampleData/tempFileName. tempFileName теперь UUID серверной сессии, а не файловый путь.
- `POST /api/import/kip`, `/zra`, `/temp`: первый запрос принимает file либо tempFileName/fileName UUID, columnMap (JSON/object; путь поля или прежнее имя → индекс от 0/точное имя заголовка), parse, defaultDeviceType?, clearEmpty?. Для /temp требуется type kip/zra. Повторяющееся имя заголовка требует индекса. Ответ `{success:false,state:'preview',previewToken,sessionId,tempFileName,...preview}` не записывает устройства.
- Явное применение через тот же маршрут: `{projectId,tempFileName,previewToken,requestKey,excludeErrorRows?}`; /temp также получает type. Новый файл в таком запросе отклоняется, категория должна совпадать с предпросмотром. Ответ 202 `{success:false,state:'queued',sessionId,jobId}` означает постановку; итог проверяется и скачивается через API v2. Ответ не сообщает ложного завершения старому клиенту.
- `GET /api/import/stats?projectId=...`: только счётчики выбранного проекта. Прежние глобальные операции с категориями сигналов и назначением через /api/import возвращают 410 LEGACY_OPERATION_RETIRED; используются редактор общего справочника и проектное автоназначение API v2.

## API v2: проектный экспорт

`POST /api/v2/projects/:projectId/exports/preview` возвращает проект, количество устройств/назначений и `{ AI, AO, DI, DO }` выбранной области. `POST /api/v2/projects/:projectId/exports` возвращает авторизованный файл с `Content-Disposition: attachment` и `Cache-Control: private, no-store`. Оба маршрута доступны обычному пользователю, включая архивные проекты, и требуют каноническую схему 006. Они не изменяют проект.

Общая схема `server/src/contracts/exports.ts` задаёт тело:

```json
{
  "kind": "signals",
  "format": "xlsx",
  "scope": { "mode": "selected", "deviceIds": [101, 102] },
  "columns": ["device", "name", "type", "count", "plc"]
}
```

Поддерживаются `devices/xlsx`, `signals/xlsx|pdf`, `questionnaire/pdf|docx`. `columns` нужны только сигналам: `device`, `deviceType`, `systemCode`, `name`, `type`, `count`, `category`, `connectionType`, `voltage`, `description`, `plc`. По умолчанию — обозначение, тип устройства, название/тип сигнала, количество и ПЛК. Пустые, повторные и неизвестные столбцы отклоняются.

Область одна для всех форматов:

- `{ "mode": "all" }` — все устройства проекта, без ограничения страницей списка.
- `{ "mode": "filter", "filter": { "q": "0001", "dataCategory": "kip", "noSystem": true, "sort": "posDesignation", "order": "ASC" } }` — тот же поиск/условия, что в таблице. Дополнительно доступны `deviceType`, `systemCode`; `noSystem` — JSON boolean. `limit`/`offset` не передаются. `%` и `_` трактуются буквально.
- `{ "mode": "selected", "deviceIds": [101, 102] }` — от 1 до 10 000 разных основных ID. Чужой или отсутствующий ID отклоняет всю операцию ответом 404.

Сервер читает общие поля, КИП/ЗРА, назначения, родителей и сводку в одной SQLite-транзакции. Скачивание читает новый актуальный снимок: предпросмотр показывает текущую сводку и не фиксирует данные для будущего файла. Клиентские строки/параметры в v2 не принимаются. При пустой области предпросмотр возвращает нулевые счётчики, скачивание — `409 EXPORT_EMPTY`.

XLSX устройств содержит листы «Устройства», «КИП», «ЗРА», «Сводка», «Область экспорта». Основной ID и реальные обозначения родителей сохраняются, в том числе при выборе ребёнка без родителя. Текстовые обозначения с ведущими нулями остаются текстом; строки с `=` не становятся формулами. XLSX/PDF сигналов содержат фактические назначения и одинаковую сводку. ПЛК берётся из специальных параметров, затем из общего поля. PDF/DOCX опросных листов используют общие подписи полей, сохраняют нулевые числовые значения, повторяют заголовки таблиц и начинают следующее устройство с новой страницы.

PDF печатает Chromium через Puppeteer; один экземпляр работает одновременно, запросы сериализуются. Встроенный шрифт кириллицы копируется сборкой в `dist/assets/fonts`, исходный файл используется при разработке. `CHROMIUM_EXECUTABLE_PATH` позволяет указать установленный Chromium. Скрипты и внешние сетевые ресурсы в шаблоне отключены, значения экранируются. Ошибка браузера/шрифта — `503 EXPORT_PDF_UNAVAILABLE`. XLSX/DOCX не зависят от Chromium. Экспорт — синхронное скачивание; постоянные задания SQLite используются для импорта и сравнений.

На канонической схеме старые `/api/exports/excel`, `/signals`, `/signals/pdf`, `/questionnaire` вызывают тот же сервис. `projectId` обязателен в query/body, два разных значения отклоняются. Старое `format: "word"` преобразуется в DOCX, `devices` используются только для извлечения основных ID — присланные параметры игнорируются. Также принимаются `scope`, `deviceIds`, `filter`; `include_plc` — boolean. Повреждённая каноническая схема не переключается на старый глобальный обработчик. На полностью немигрированной схеме сохранён прежний обработчик на переходный период.

### Административное обслуживание (миграция 012)

Все маршруты `/api/v2/admin` требуют JWT администратора, включая чтение состояния. Схема 012 хранит подтверждения выполненных операций отдельно от удаляемого проекта.

- `GET /overview`: количества записей, SQLite quick_check, число нарушенных внешних ключей, задания queued/running/failed и незавершённая очистка файлов. Содержимое таблиц и учетные данные не выдаются.
- `POST /preview`: `{action,projectId}` для `project_devices`, `project_assignments`, `project_delete`; `{action:"unused_signals"}` для общего справочника. Ответ `{scope,project,counts,confirmation,previewToken}` показывает состояние выбранной области. Для глобальной операции projectId запрещён.
- `POST /apply`: `{scope,previewToken,requestKey,confirmation}`. requestKey — UUID, confirmation должен точно совпадать с показанным кодом проекта либо `СПРАВОЧНИК`. Состояние повторно проверяется внутри транзакции; изменение данных даёт 409 MAINTENANCE_CHANGED. Ответ `{operationId,scope,counts,cleanupPending}` — подтверждение зафиксированной операции. Повтор того же payload и пользователя возвращает прежний результат даже после удаления проекта; другой payload или пользователь — 409 MAINTENANCE_KEY_CONFLICT.
- `POST /files/recover`: повторяет отложенную очистку и возвращает актуальное состояние.

`project_devices` удаляет основные устройства, КИП/ЗРА, назначения, исключения и сопоставления ID выбранного проекта; документы, проект и прежние записи devices сохраняются. `project_assignments` сохраняет устройства, параметры и прежние исключения, добавляет исключения для снятых назначений: автоматическое назначение не восстанавливает их. Оба действия запрещены для архива и при queued/running/cancel_requested импорте. Количества общего справочника пересчитываются по оставшимся назначениям всех проектов.

`project_delete` удаляет также проектные настройки, прежние записи устройств, документы, версии, сравнения, задания и сеансы импорта. Общий профиль и данные других проектов сохраняются. DEFAULT защищён; архив может быть окончательно удалён администратором. Файлы фиксируются в журнале вместе с SQL-удалением; ошибка физической очистки возвращает cleanupPending=true, повтор/перезапуск продолжает её. Ссылки оставшихся версий проверяются с учётом разделителей Windows и эквивалентных путей. Работающий обработчик удалённого задания не восстанавливает результаты.

`unused_signals` удаляет только определения без назначений во всех проектах и их ручные исключения. Количество overrides в предпросмотре показывает прежние исключения выбранной области; снятие назначений сохраняет и дополняет их.

Окончательное удаление доступно также через `GET /api/v2/projects/:projectId/delete/preview` и `DELETE /api/v2/projects/:projectId` с `{previewToken,requestKey,confirmation}`. Прежний `DELETE /api/projects/:id?force=true` использует тот же механизм на канонической базе. Старые глобальные очистки `/api/database` возвращают 410; `GET /api/database/tables` возвращает только имена/количества. Отсутствующая схема 012 блокирует их ответом 503, без перехода к прежним очисткам с отключёнными внешними ключами.

### Состояние сервера и готовность выпуска

`GET /api/health/live` — публичный 200 `{status:"alive"}`. `GET /api/health/ready` — публичный `{status,checkedAt,checks:[{name,ready,code,details?}]}`: 200 при готовности всех проверок, 503 иначе, с обычным объектом error/requestId. Ответы имеют Cache-Control no-store. Они не раскрывают секреты, пути хранилища и содержимое таблиц.

Готовность проверяет зарегистрированные ревизии миграций, физическую схему/уникальные индексы/триггеры, SQLite/FK/запись, хранилище и файлы версий, запущенный обработчик с обоими видами заданий, Node.js 24, Python/PyMuPDF и печать PDF. Общий результат кэшируется 5 секунд, файлы/PDF-зависимости — 30; одновременные запросы используют один запуск. Остановка не выдаёт прежний ready. Проверка не создаёт инженерные записи и не ставит задания. Подробности — в `docs/deployment.md`.


## Инженерные функции (схема 013)

Префикс всех следующих маршрутов — `/api/v2/projects/:projectId`. Маршруты требуют проверенную сессию; ID документа, версии и устройства проверяются в проекте. Запись архива возвращает `409 PROJECT_ARCHIVED`.

### Фильтры и группы

Список устройств и фильтр экспорта принимают один контракт `deviceFilters.ts`: `conditions` (до 20), `hasSignals`, `hasDocuments`, `facet`. В query условия и facet передаются JSON, флаги — `true|false`. В JSON экспорта — массив/объект и boolean. Условие: `{field,operator:"equals"|"contains"|"empty",value?}`; поле выбирается из allowlist, для `empty` value отсутствует. Пустой параметр КИП/ЗРА выбирает только соответствующую категорию. `hasSignals=true` означает назначение с count>0; наличие документа определяется новой связью, не историческим docLink.

`GET /devices/facets?field=cabinet|line|area|plc` — компактные группы `{field,value,count}`. Для выбранной группы `facet={field,value}`; null включает пустые значения. Кабинет/линия берутся из общих полей, участок — из параметров категории, ПЛК — из параметров с fallback на plcType. Список включает `parameters:{kip,zra}` для колонок; карточка — `documentLinkCount`. Некорректный фильтр отклоняется, а не расширяет область экспорта.

### Качество

- `GET /quality?limit=25&offset=0&severity=error|warning&showExcluded=true|false`: проблемы плюс devices, checkedDevices, devicesWithIssues, enabledRules, errors, warnings, exclusions, checkedAt и fingerprint. `total` относится к выбранным проблемам; счётчики — ко всему проекту.
- `GET /quality/policy`, `PUT /quality/policy`: `{rules,expectedUpdatedAt}`. Правила `required_field`, `fields_equal`, `signals_required`, `category_known`, `documents_required`; категории, типы, важность и включение задаются явно. Конфликт версии — `QUALITY_POLICY_CHANGED`.
- `PUT /quality/devices/:deviceId/exclusions`: `{ruleId,reason}`; непустая причина обязательна. `DELETE /quality/devices/:deviceId/exclusions/:ruleId`: снять исключение. Оба ответа 204.
- `POST /quality/runs` с `{}`: 201 `{id,report}`. Сохранённый отчёт не меняется. `GET /quality/runs` — пагинированная история; `GET /quality/runs/:runId` — `{id,report,stale,currentFingerprint}`.
- `GET /quality/export`: XLSX со всеми проблемами, причинами исключений и областью/версией проверки. Обозначения сохраняются текстом.

### Журнал и обратное применение

`GET /devices/:deviceId/history?limit=20&offset=0` возвращает пагинированные события, включая историю удалённой позиции. Событие содержит actorId проверенной сессии, source, requestId, operationId, action, before/after и createdAt. Значения до/после ограничены инженерными полями, назначениями и ручными исключениями.

`POST /operations/:operationId/inverse/preview` с `{}` возвращает все поля всей массовой операции и previewToken. `POST /operations/:operationId/inverse/apply` с `{previewToken}` восстанавливает их одной транзакцией через канонический writer. Только операция batch поддерживает обратное применение. Последующие изменения затронутых полей, устаревший предпросмотр или повторное восстановление вызывают конфликт. Другие поля, сигналы и ручные исключения сохраняются. Физическое удаление этим API не восстанавливается.

### Документы устройства

- `GET /devices/:deviceId/documents?limit=20&offset=0`: Page связей с documentName, resolvedVersionId/Number, filename и mimeType.
- `POST /devices/:deviceId/documents`: `{documentId,versionId:null|ID,role,page:null|positiveInteger}`; 201. null следит за последней версией; конкретный ID закрепляет её. Роли: passport/wiring/questionnaire/drawing/instruction/other. Повтор одинаковой связи возвращает существующую запись.
- `DELETE /devices/:deviceId/documents/:linkId`: удалить только связь; документ сохраняется.
- `GET /documents/:documentId/devices?limit=20&offset=0`: Page обратных связей.

PDF загружается через прежний авторизованный маршрут версии; клиент получает Blob и освобождает временный URL при закрытии. Страница передаётся PDF-просмотрщику, при невозможности встроенного просмотра доступно скачивание. Исторический kip.docLink сохраняется. Удаление документа удаляет его связи; копирование проекта переназначает ссылки на новые устройства, документы и версии, копирует политику/исключения качества, создаёт новую историю создания. История исходного проекта, сохранённые проверки и сравнения PDF не копируются.

### Проверка полей по PDF (F24)

`GET /api/v2/projects/:projectId/devices/:deviceId/documents/:linkId/field-assistant?versionId=ID&first=N` работает для связанного PDF карточки КИП. `versionId` обязателен и должен совпасть с разрешённой версией связи. `first` необязателен. Если в связи задана страница, анализируется только она. Иначе анализируется до 25 страниц, начиная с `first` или первой страницы. Запрос доступен в архиве и требует прав чтения проекта.

Ответ содержит источник (`documentId`, `versionId`, `versionNumber`, `lockedPage`), версию карточки `deviceUpdatedAt`, сведения о покрытии и `suggestions`. Предложения сгруппированы по `manufacturer` и `article`. Для каждого поля передаётся текущее значение и состояние `fill|different|match|ambiguous`. У каждой строки источника есть значение, номер страницы и выдержка. Сканирование отмечает изображения, недоступные страницы и превышение 50 возвращаемых строк. Недоступный PDF и отсутствующая страница имеют собственные статусы. Маршрут предназначен для чтения. Изменения сохраняются обычным `PUT /devices/:deviceId` с версией карточки.

## Типовые устройства и правила сигналов

Контракты: `server/src/contracts/deviceTemplates.ts`, `signalRules.ts`. Все маршруты требуют сессии, проектной области и проверки архива на сервере. Общие/специальные поля используют существующие DTO; обозначение и родитель не входят в шаблон.

- `GET/POST /api/v2/projects/:projectId/device-templates` — список `{items,total,limit,offset}` с `q`, создание первой версии.
- `GET /.../device-templates/:templateId` — метаданные и последняя версия с названиями определений/документов.
- `GET/POST /.../device-templates/:templateId/versions` — постраничная история, публикация новой версии с `expectedLatestVersionId`. Старая версия неизменяема; устройства автоматически не обновляются.
- `GET /.../device-template-versions/:versionId` — конкретная версия. `GET /.../device-templates/:templateId/instances` — постраничные привязанные устройства, поиск `q` по обозначению.
- `PUT /.../device-templates/:templateId/archive` — `{archived,expectedUpdatedAt}`; архив закрывает новое применение, сохраняет чтение.
- `POST /.../device-templates/create/preview` — `{versionId,designations}` до 500 уникальных обозначений. Предпросмотр показывает занятые позиции; конфликт блокирует весь ряд.
- `POST /.../device-templates/create/apply` — тот же ввод плюс `previewToken,requestKey`; атомарно создаёт канонические устройства, параметры, сигналы, документы, привязки, журнал и результат.
- `POST /.../device-templates/update/preview|apply` — `{versionId,deviceIds,preserveEditedParameters,clearPreviousParameters}`; apply также получает token/key. Позиции должны быть привязаны к этому шаблону. Предпросмотр включает прежнюю версию, поля, сигналы и связи; ручные назначения/исключения сохраняются. Очистка при смене категории разрешается явно. Поля, изменённые после прошлого набора, сохраняются по умолчанию.
- `GET /.../devices/:deviceId/template` — привязка версии либо null. История устройства включает переход версии.
- `GET/PUT /.../signal-rules` — профиль проекта; PUT `{rules,expectedUpdatedAt}`. Сохранение не запускает назначение. Типизированные правила задают категорию/типы, allowlisted условия и определения с целыми количествами. Для выбранного определения `GET /api/v2/signals/:signalId` возвращает актуальное название/тип справочника.
- `POST /.../signal-rules/preview|apply` — `{deviceIds}`, для apply также token/key. Предпросмотр показывает сработавшие правила, количества, manual/excluded/protected и конфликты. Одинаковые требования объединяются; разные количества блокируют операцию. Удаляются только неизменные automatic назначения, принадлежащие ранее применённому профилю. Изменённое после профиля количество сохраняется и при последующих применениях.

Для apply повтор неизменного запроса с прежним UUID возвращает прежний результат и ID. Изменённое тело под прежним ключом — `ENGINEERING_REQUEST_KEY_REUSED`; изменённые данные/профиль после preview — 409 stale. Завершённый повтор разрешён и после архивирования проекта; новые записи запрещены. Удаление определения/документа, используемого библиотекой или профилем, возвращает 409 до удаления файлов. Все сущности проверяются в явном проекте; автор берётся из проверенной сессии.

## F07: профили и история импорта

Проектный префикс `/api/v2/projects/:projectId/imports`, обычная авторизованная сессия. Общие DTO/схемы: `contracts/importHistory.ts` и `contracts/imports.ts`.

- `GET /` — `{items,total,limit,offset}`; `q` по имени файла, `author` по имени пользователя, `from/to` ISO UTC включительно. Возвращает автора/ID, актуальный статус последнего задания, наличие исходника/предпросмотра, размер и дату очистки; BLOB не включён.
- `GET /retention` — явная политика хранения.
- `GET /profiles?q=&limit=&offset=` — проектные профили; `POST /profiles {name,sessionId}` — сохранить настройки последнего проверенного сопоставления.
- `PUT /profiles/:profileId {name,sessionId,expectedUpdatedAt}` — обновить с проверкой конкурирующей версии. Имена уникальны в проекте.
- `POST /profiles/:profileId/resolve {sessionId}` — проверить формат, перечитать с настройками профиля, разрешить индексы по точным уникальным заголовкам. При пропавшем/повторённом заголовке возвращает fieldErrors; не меняет устройства и не создаёт предпросмотр автоматически.
- `POST /:sessionId/preview` принимает дополнительно `reconcile:true`. Token включает список отсутствующих устройств выбранной категории; изменение этого списка требует нового preview.
- `GET /:sessionId/reconciliation?limit=&offset=` — количества добавления/изменения/пропуска/ошибок и постраничные отсутствующие позиции из сохранённого предпросмотра. Ошибочная строка с обозначением считается присутствующей. Отсутствие не удаляет устройство.
- `GET /:sessionId/jobs/:jobId/report.xlsx` — полный XLSX завершённого/ошибочного задания, авторизованная загрузка, `private,no-store`. Содержит физическую строку, текстовое обозначение, план, факт применения, ошибки/изменения, SHA-256 и итог. JSON-маршруты сохранены.
- `POST /:sessionId/retire {confirmation:"УДАЛИТЬ ИСХОДНИК"}` — логическая очистка BLOB и preview автором или администратором. Все queued/running/cancel_requested задания этой сессии блокируют очистку. Повтор очистки возвращает прежнюю дату. Архив запрещает новую очистку.

Очистка сохраняет метаданные/хэш, результаты каждого задания и ключи повторов до удаления проекта. Повтор ранее принятого apply с тем же телом/ключом возвращает задание даже после очистки или архивирования; новое применение требует нового файла. Очистка не гарантирует физическое стирание страниц SQLite и не удаляет резервные копии. Копия проекта получает независимые профили с новыми ID; сессии/задания исходного проекта не копируются.

### Центр заданий и персональные уведомления (F08)

`GET /api/v2/projects/:projectId/jobs`: `{items,total,limit,offset}`, query `q`, `kind=device_import|document_comparison`, `state=queued|running|cancel_requested|completed|failed|cancelled|active`, limit 1–100, offset 0–40000. DTO содержит реальные stage/completed/total, attempts, verified createdBy или NULL, parentJobId, лёгкую сводку результата и проверенную ссылку target. Payload, исходник и все строки результата в список не включаются. `GET .../jobs/:jobId` — карточка в этом проекте.

`POST .../jobs/:jobId/cancel` и `POST .../jobs/:jobId/retry` принимают строго `{requestKey: UUID, expectedUpdatedAt: string}`; actor/state/payload от клиента запрещены. Управлять может автор или admin, архив запрещает новые операции. Повтор запроса возвращает сохранённый receipt. Состояние изменилось — 409 JOB_STALE; завершённое задание не отменяется. Running отменяется через cancel_requested; после проверки под write lock становится cancelled без инженерной записи. Queued отменяется сразу. Повтор failed/cancelled создаёт отдельный job с parentJobId, не более одного дочернего задания на попытку; повтор завершённого импорта запрещён. Изменённый preview/snapshot или очищенный исходник требуют новой проверки. Старый отчёт не перезаписывается.

`GET .../imports/:sessionId/jobs/:jobId/report?limit=25&offset=0` открывает отчёт конкретной попытки; session/job/project проверяются совместно. Прежний `/imports/:sessionId/report` возвращает текущую попытку. JSON/XLSX скачиваются по jobId для completed/failed/cancelled. `applied` — фактическое применение строки, её status описывает план проверки.

`GET .../job-notifications` возвращает `{items,total,limit,offset,unread}`; query unreadOnly — буквальные строки true/false. User ID всегда из JWT. `POST .../job-notifications/:notificationId/read` принимает `{}`, проверяет проект и владельца, идемпотентно возвращает readAt. Отметка прочтения в архиве запрещена как новая запись. Завершение/ошибка/отмена нового задания и уведомление автора фиксируются в одной транзакции; для старого неизвестного автора уведомления не создаются. Копия проекта не переносит задания/уведомления.

## Отдельные сигналы (017)

Все маршруты — /api/v2/projects/:projectId/signal-instances, под авторизацией проекта. GET / возвращает {items,total,limit,offset} с q/deviceId/signalId/ioType/nature/review; GET /summary — канонические counts, detailed, undetailed, byNature и checked/unchecked. GET /:instanceId — карточка UUID.

POST /detail/preview принимает deviceId/signalId/count (1–500)/nature; показывает total/detailed/remainingAfter, ручное назначение и token. POST /detail/apply дополнительно требует previewToken и requestKey UUID; receipt/все экземпляры/manual/audit фиксируются одной транзакцией, прежний count сохраняется. Повтор возвращает прежние ID, включая архив; другой автор/содержание с прежним ключом отклоняется.

PUT /:instanceId принимает expectedUpdatedAt и непустой sparse changes: name/purpose/nature/electricalInterface/measureUnit/rangeText/rangeMin/rangeMax/plc. Идентичность/type/reviewer неизменяемы; проверяются merged числовые границы, реальная правка снимает review. POST /:instanceId/review — expectedUpdatedAt/action checked|unchecked; checked требует имени и определённой природы, автор берётся из сессии. POST /:instanceId/undetail — expectedUpdatedAt/requestKey/confirmation «ВЕРНУТЬ В КОЛИЧЕСТВЕННЫЙ УЧЁТ»; удаляет только metadata, count не меняется. Возврат не отменяет manual. Ошибки количества/имени/версии — существующий ApiError с fieldErrors. Сервер запрещает новые записи в архив.

Назначение нельзя снизить ниже числа экземпляров или снять с сохранившимися экземплярами. Тип определения нельзя изменить при наличии детализации. Copy даёт новые UUID/deviceId и unchecked; сохранённые имена/исходные диапазоны независимы. XLSX signals добавляет «Экземпляры сигналов» и «Остаток детализации» в том же read snapshot и выбранной области all/filter/selected; сводка использует count без двойного учёта.


## Размещение I/O (018, серверная часть F10)

Маршруты `/api/v2/projects/:projectId/io` авторизуются родительским маршрутом. projectId/автор не принимаются из тела. UI ручных назначений/оборудования/экспорта реализован; интерфейс автоподбора реализован и проверен вместе с production-пакетом F10. DTO и тела: `server/src/contracts/ioPlacement.ts`, `server/src/contracts/ioProposal.ts`. Списки имеют q/limit/offset и `{items,total,limit,offset}`; по умолчанию 25, максимум 100. Слоты станции ограничены 500 и возвращаются целиком с total/limit/offset.

- `GET/POST /cabinets`, `GET/PUT /cabinets/:id` — шкафы, имя/location/description, optimistic expectedUpdatedAt + sparse changes.
- `GET/POST /controllers`, `GET/PUT /controllers/:id` — контроллеры; список допускает cabinetId. `PUT /controllers/:id/reserve` — expectedUpdatedAt, requiredReserve с AI/AO/DI/DO либо NULL «не задан».
- `GET/POST /stations`, `GET/PUT /stations/:id` — станции; список допускает controllerId. При создании задаются явные слоты/допустимые семейства и шкаф размещения. Контроллер станции неизменяем; шкаф может отличаться от шкафа ПЛК.
- `GET/POST /stations/:id/slots`, `PUT /slots/:id`, `POST /slots/:id/remove` — позиции со строковой меткой и явным ordinal. Порядок существующего слота неизменяем; занятый слот нельзя удалить или сделать несовместимым. NULL семейства — неизвестно, [] — ничего не допускается. Новая позиция не добавляет I/O без установленного модуля.
- `GET/POST /module-definitions`, `GET /module-definitions/:id`, `GET/POST /module-definitions/:id/versions`, `GET /module-versions/:id`, `PUT /module-definitions/:id/archive` — проектный версионный каталог. Create: `{content}`, publish: `{expectedLatestVersionId,content}`, archive: `{expectedUpdatedAt,archived}`. Версии фильтруются по имени в content; новые версии не изменяют установленные модули.
- `GET /modules` с stationId, `GET/PUT /modules/:id` — установки; меняется только имя. `POST /modules/install/preview` — definitionVersionId/slotIds/name; слоты одной станции, последовательные, свободные и явно совместимые с семейством. Apply дополнительно требует previewToken/requestKey UUID; создаёт неизменяемые каналы/режимы/связи слотов атомарно.
- `POST /cabinets|controllers|stations|modules/:id/remove` — удаление свободного объекта с expectedUpdatedAt, requestKey и confirmation «УДАЛИТЬ». Дочерние объекты/занятые каналы требуют предварительного явного освобождения. Такая же форма действует для удаления слота.
- `GET /instances/:id/assignment` — подключение отдельного сигнала с сохранённым путём либо NULL, если канал не назначен; чужой экземпляр даёт 404.
- `GET /channels` — q/cabinetId/controllerId/stationId/moduleId/ioType/state all|free|occupied|unknown; `GET /channels/:id` — путь, режимы и назначение.
- `POST /assignments/preview` — instanceId/channelId/modeKey/address (явный текст либо NULL)/pinned. Возвращает compatibility compatible|incompatible|unknown, previous/occupiedBy/addressConflict, allowed и token. Неопределённость не объявляется совместимостью.
- При схеме 019+ preview назначения содержит `wiringImpact`: NULL при отсутствии физического контекста либо fingerprint/counts/circuits/connectionIds/pointIds/requiresConfirmation. Область включает цепи экземпляра, контакты прежнего/нового каналов, их соединения и полный состав цепей, связанных общими проводниками. UUID физического соединения учитывается один раз. Изменение объектов или membership инвалидирует общий previewToken. Не более 5000 строк одного вида и 20000 суммарно; превышение — 422 `WIRING_IMPACT_TOO_LARGE`, без усечения.
- Смена канала/режима и новое назначение при введённом физическом контексте дополнительно требуют `wiringConfirmation: "СОХРАНИТЬ ФИЗИЧЕСКУЮ ПРОВОДКУ"`; отсутствие даёт 409 `IO_WIRING_CONFIRMATION_REQUIRED`. Адрес/закрепление на прежнем канале не требуют этого поля. Концы, UUID и membership не перемещаются; граф может показывать mismatch после переноса.
- `POST /assignments/:id/unassign/preview` принимает `{expectedUpdatedAt}` и возвращает assignment/wiringImpact/previewToken. Освобождение при физическом контексте требует этот актуальный token и тот же wiringConfirmation, дополнительно к «ОСВОБОДИТЬ КАНАЛ». При устаревшем token — 409 `IO_PREVIEW_STALE`. Для прежних клиентов освобождение без проводки допускает старое тело без token. Существующий успешный receipt повторяется после изменения графа или архива.
- `POST /assignments/apply` — те же данные + previewToken/requestKey; перепроверка под BEGIN IMMEDIATE. Ошибка переноса сохраняет прежнее назначение. Закреплённое назначение сначала явно снимается через `PUT /assignments/:id/pin` с expectedUpdatedAt/pinned. `POST /assignments/:id/unassign` — expectedUpdatedAt/requestKey/confirmation «ОСВОБОДИТЬ КАНАЛ».
- `POST /proposals/preview` — `{controllerId,instanceIds,allowPartial?}`: явно выбранный контроллер, 1–500 уникальных UUID, частичное применение по умолчанию запрещено. Сервер нормализует UUID/порядок; не выводит контроллер из текстового ПЛК. Предложение содержит proposed/preserved/unplaced для каждого экземпляра, точный путь/режим и причину, резерв до/после и защищённые каналы. Любые существующие подключения сохраняются, включая ручные/закреплённые подключения другого контроллера. Только physical с подтверждённой совместимостью занимают свободные каналы; адрес остаётся NULL. Допустимы не более 2000 свободных каналов и 500000 сочетаний физических экземпляров/каналов; превышение — 422 IO_PROPOSAL_TOO_LARGE без усечения.
- Proposal preview также содержит `wiringImpact` объединённой области новых предложений. Preserved назначения не переписываются. При requiresConfirmation apply требует один wiringConfirmation для всей области; прямые пакетные вставки не обходят эту защиту. Физические строки и wire audit остаются прежними. Клиент сохраняет подтверждение в точном запросе восстановления после потери ответа.
- `POST /proposals/apply` — те же поля плюс previewToken/requestKey UUID. Под BEGIN IMMEDIATE пересчитываются сигналы, свободные каналы и резерв; изменение даёт 409 IO_PREVIEW_STALE без записи. Недостижимый исходный резерв, отсутствие новых назначений или неподобранные экземпляры без явного allowPartial дают 409 IO_PROPOSAL_BLOCKED. При allowPartial=true возвращаются реальные assignments и числа preserved/unplaced. Новый канал сбрасывает инженерную проверку экземпляра; counts и сохранённые подключения не изменяются. DeviceAudit для каждого затронутого устройства, ioAudit `proposal-assign` для каждой связи и repeat-safe receipt фиксируются в общей транзакции. Автор берётся из JWT; потерянный ответ восстанавливается тем же ключом, другой автор/данные с этим ключом отвергаются.
- `GET /summary` — канонические количества, детализация/остаток, физические/логические/сетевые/неопределённые и физические без канала, ёмкость/общие режимы/слоты/резерв контроллеров. Один физический канал учитывается один раз при проверке общего резерва. Неизвестная потребность и предпосылки интерфейсов будущих сигналов видимы.
- `GET /audit` — проектный журнал before/after/actor/operationId; q/limit/offset и optional entityKind/entityId. DeviceAudit также хранит подключения/путь и новые действия.
- `POST /export/preview`, `POST /export` — `{scope}` all/filter/selected из общего exportScope. Настоящий XLSX читает одну согласованную SQLite-транзакцию. Ограниченная область содержит только подключения/неразрешённые сигналы устройств и характеристики их подключённых модулей. Общий резерв/свободные позиции выводятся только для all, это указано в «Область и предпосылки».

Архив доступен для чтения; новые изменения отвергаются сервером. Повтор прежнего receipt возвращает его исходный результат; другой автор/действие/тело с этим ключом не допускаются. Copy выдаёт новые UUID всех элементов и экземпляров, независимые адреса/закрепления; проектный журнал исходника не переносится. Maintenance preview учитывает подключения и число аппаратных объектов; очистка назначений/устройств освобождает каналы, сохраняя структуру, а окончательное удаление проекта удаляет её явно в безопасном порядке.


## Проводка F11: `/api/v2/projects/:projectId/wiring`

Все маршруты находятся под существующей авторизацией проектного API. Общие DTO и строгие схемы — `server/src/contracts/wiring.ts`; необходима офлайн-схема 019. Тело не принимает автора или projectId; записи проверяют архив проекта. Создание, изменение и удаление возвращают сохранённый результат при повторе одинакового requestKey/тела/автора; изменение действия или данных с прежним ключом даёт 409.

- `GET /cables|strips|points|connections|circuits` — серверные `items,total,limit,offset`, поиск q и фильтры соответствующей схемы. До 100 объектов страницы; ошибочная граница отклоняется. `GET /cables/:id/cores` — проводники указанного проектного кабеля. `GET /cables|cores|strips|points|connections|circuits/:id` — точный объект и вычисленные связи/неизвестные концы.
- `POST /cables|strips|points|connections|circuits`, `POST /cables/:id/cores` — `{requestKey,content}`; кабель дополнительно получает явно заданный `cores` (до 500). Запись состава/истории/receipt атомарна. UUID владельцев нормализуются; ссылки проверяются в том же проекте. Одна физическая жила не создаёт два соединения. Несколько цепей допустимы только для explicit shared с непустой сохранённой причиной.
- `PUT /cables|cores|strips|points|connections|circuits/:id` — `{requestKey,expectedUpdatedAt,changes}`; соединение также получает kind. Sparse edit сохраняет отсутствующие поля, включая ссылки цепи; явный пустой массив снимает указанные связи. Идентичность физической жилы, владельца контакта и вид соединения неизменяемы. Снятие общего использования запрещено, пока есть несколько цепей.
- `POST /cables|cores|strips|points|connections|circuits/:id/remove/preview` — `{expectedUpdatedAt}`. Возвращает `allowed,affected,affectedCircuitIds,explanation,previewToken`. Used physical objects блокируются до явного разъединения. Свободный кабель/клеммник показывает удаляемый состав. Удаление цепи снимает её ссылки, сохраняя физические соединения и экземпляры сигналов. affected — область последствий, не обещание удаления всех связанных объектов; explanation задаёт конкретное действие.
- `POST .../:id/remove/apply` — `{requestKey,expectedUpdatedAt,previewToken,confirmation:"УДАЛИТЬ ОБЪЕКТ ПРОВОДКИ"}`. Зависимости и версии перепроверяются под IMMEDIATE транзакцией; изменение дочернего/связанного объекта после preview даёт `WIRING_PREVIEW_STALE`. Поздняя ошибка откатывает дочерние удаления, историю и receipt. Повтор завершённого удаления возвращает прежний результат даже после архива.

Граф пути, серверный XLSX, копирование, обслуживание и защита при смене I/O подключены. История и вычисляемые проблемы доступны через read API. Основной клиентский интерфейс проводки и полная приёмка F11 ещё требуются.


### Граф F11

`GET /wiring/circuits/:id/graph` возвращает цепь, точки, физические соединения, отдельные компоненты, missingEnds с connectionId/стороной, ответвления degree и признак cyclic. Незаданный конец — отдельная неизвестная вершина; общие обозначения/кабель/тип точки не создают соединение.

`GET /wiring/instances/:id/graph` возвращает граф каждой явно связанной цепи, актуальный assignedChannelId/assignedUpdatedAt, реальные кратчайшие ненаправленные paths в пределах одной сигнальной цепи, status/explanation и fingerprint полного наблюдаемого состояния. Статусы: unclassified (природа не задана), not_required (logical/network), unassigned (physical без I/O), no_wiring (нет signal-цепи), incomplete (путь/участки не подтверждены), mismatch (достигается другой канал), matches (введённые сигнальные цепи достигают назначенного канала). Питание/экран не подменяют путь сигнала; незавершённые концы этих цепей показаны отдельно. Изолированные проводники одной signal-цепи допустимы, если каждый участок имеет устройство и канал; два проводника через клеммник не объединяются автоматически в одну вершину. Разные цепи не мостятся даже через общий UUID контакта.

Graph query не принимает дополнительные параметры. В одной цепи до 5000 соединений; экземпляр — до 100 цепей/10000 принадлежностей соединений, проверка до 10000 пар контактов и 20000 элементов возвращаемых путей. Превышение даёт 422 WIRING_GRAPH_TOO_LARGE, без усечения/фиктивного полного результата. Graph не рассчитывает длины, электрическую допустимость зажимов или автоматическую трассировку. Смена I/O не перемещает физические концы; следующий GET покажет расхождение и новый fingerprint.

`POST /wiring/export/preview` принимает `{scope}` с каноническим all/filter/selected по устройствам. Возвращает проект/область, количество устройств, уникальных cables/cores/strips/points/connections/circuits, incompleteConnections/sharedConnections и equipmentScope project|related. Ограниченная область содержит полные явно связанные цепи и дальние концы; состав связанных кабелей включён целиком. Пустой filter не расширяется до all; чужой selected ID даёт 404 EXPORT_DEVICE_NOT_FOUND. На вид объекта в возвращаемой области допускается до 50000 записей; больше — 422 WIRING_EXPORT_TOO_LARGE без усечения. `POST /wiring/export` принимает ту же область и возвращает актуальный серверный XLSX с восемью листами; неизвестные значения и текстовые обозначения сохраняются.

### История и проблемы F11

`GET /wiring/history` принимает `q,limit,offset,entityKind?,entityId?` и возвращает Page. До 100 событий страницы; стабильный порядок `created_at DESC,id DESC`. Поиск буквальный, включая прежний/новый JSON. Событие содержит исходные `before,after`, фактические `actorId,operationId`, подпись из payload `labelAtEvent` либо NULL и текущий `entityPresent`. Старые payload не преобразуются по нынешней create schema. Удалённый UUID остаётся в истории; отсутствующая подпись не заменяется нынешним именем. Чужой entityId-фильтр даёт пустую страницу, отсутствующий проект — 404.

`GET /wiring/issues` принимает `q,limit,offset,circuitId?,instanceId?,deviceId?`. Чужие или отсутствующие ссылки области отклоняются 404; дополнительные поля/ошибочные UUID — 400. Фильтры пересекаются. Фильтр устройства учитывает и членство экземпляра, и реальный контакт устройства без назначенного экземпляра цепи. Для выбранного экземпляра проверяются все его связанные цепи: фильтр одной цепи не скрывает путь к другому I/O. `context` показывает количество цепей/экземпляров полного контекста проверки.

Page содержит `fingerprint,generatedAt` и полный `total` найденных проблем до пагинации. Поиск буквальный по коду, объяснению, UUID цели и подписям. `generatedAt`, поиск и пагинация не меняют fingerprint; hash учитывает физические DTO, реальные memberships общих проводников и актуальные версии экземпляров/I/O. Каждая проблема имеет устойчивый ID, `code,severity,message,target,circuitIds,instanceIds,labels`; target содержит настоящий UUID и вид объекта, включая `instance`.

Коды: `MISSING_END,EMPTY_CIRCUIT,BRANCH,CYCLE,SHARED_CONNECTION,EXCLUSIVE_REUSED,INSTANCE_UNCLASSIFIED,INSTANCE_UNASSIGNED,SIGNAL_WIRING_MISSING,SIGNAL_PATH_INCOMPLETE,IO_WIRING_MISMATCH,DEVICE_CONTACT_MISSING`. Ветвление/цикл — наблюдение с предупреждением, разрешённое общее использование — info. Несогласованное повторное использование и расхождение I/O — error. Две полноценные независимые жилы не считаются разрывом; резервная жила без цепи не является проблемой. Питание/экран не подменяют сигнальный путь. Незаданный конец — NULL, а не выдуманный вид точки.

Все чтения отчёта выполняются одной транзакцией без исправлений данных. Область ограничена 100 экземплярами, 100 цепями полного контекста, 10000 memberships каждого вида и 10000 глобальными memberships выбранных проводников. Применяются пределы graph API; совокупно до 20000 пар контактов и 20000 элементов путей. Превышение возвращает 422 `WIRING_ISSUES_TOO_LARGE` с требованием уточнить область, без частичного успешного отчёта. История/проблемы доступны в архиве под обычной авторизацией.

## Инженерный обмен (F20)

Маршруты `GET` под `/api/v2/projects/:projectId/engineering-exchange` доступны участникам проекта с правом чтения, включая архив. Без `revisionId` источник — текущие назначения. С `revisionId` используются сохранённые назначения выпуска. Если выпуск сохранён до появления снимка I/O, API вернёт 409 `EXCHANGE_REVISION_WITHOUT_IO`.

- `GET /` принимает `revisionId?,limit?,offset?`. Возвращает страницу контроллеров и сведения о проекте, выпуске и числе физических экземпляров без канала во всём проекте.
- `GET /preview` также требует `controllerId`, `family` (`s7_1200` или `s7_1500`), `wordType` (`INT`, `UINT`, `WORD`) и `dwordType` (`REAL`, `DINT`, `UDINT`, `DWORD`). Возвращает страницу назначений физического I/O выбранного контроллера, исходные адреса, имена тегов, результаты проверки, счётчики и `fingerprint` всего предпросмотра. Чужой контроллер даёт 404.
- `GET /download` принимает те же настройки источника и контроллера, без параметров страницы, а также `format=eplan|tia|masterscada`, `fingerprint` и при необходимости `allowPartial=true`. Изменение данных даёт 409 `EXCHANGE_PREVIEW_CHANGED`. Для файла с пропусками требуется явное согласие, иначе 409 `EXCHANGE_PARTIAL_REQUIRED`. Если подходящих строк нет, ответ — 409 `EXCHANGE_EMPTY`.

Проверка учитывает направление, разрядность и перекрытие адресов. Поддерживаются битовые и аналоговые адреса в областях I/Q, включая обозначения E/A. Допустимые номера байтов в профиле S7-1200 — 0–1023, в S7-1500 — 0–32767. Слово или двойное слово должно помещаться в диапазон целиком. Отметка о непроверенном сигнале видна в предпросмотре. Исходное обозначение и имя сигнала остаются в комментарии файла.

## Выпуски проекта (021/022, F12)

Все пути ниже находятся под `/api/v2/projects/:projectId/revisions` и требуют авторизации. ID выпуска — UUID. Порядковый номер начинается с 1 отдельно для каждого проекта; дата фиксируется в UTC.

- `GET /` принимает `limit,offset` и возвращает `{items,total,limit,offset}`, начиная с последнего выпуска.
- `POST /` принимает `{name,comment,requestKey,versionIds?}`. Без `versionIds` берётся последняя версия каждого документа; пустой массив создаёт выпуск без файлов. Явный список может включать прежние версии и несколько версий одного документа. Сервер проверяет принадлежность всего списка проекту. Сохраняются устройства, параметры КИП/ЗРА, количества и экземпляры сигналов, автор, дата и точные версии файлов с размерами и SHA-256.
- `GET /:revisionId` возвращает метаданные и список файлов без путей хранения. `GET /:revisionId/files/:versionId` скачивает проверенные байты по принадлежности записи выпуску, в том числе после удаления рабочего документа.
- `GET /:revisionId/compare/:afterId` возвращает изменения устройств: `added,removed,renamed,modified`. Сравнение привязано к ID устройства в одном проекте. Переименование может одновременно содержать изменения полей; отсутствие поля не равно `null`, нулю или пустой строке. Для другого проекта передайте `targetProjectId` явно. Сервер проверит ID обоих выпусков в своих проектах и сохранённое родство. Ответ содержит `match:copyOrigin`, а у изменённых устройств — `beforeDeviceId` и/или `afterDeviceId`. Для несвязанных проектов — 409 `REVISION_ORIGIN_UNKNOWN`. Числовые ID и обозначения разных проектов сами по себе никогда не сопоставляются.
- `GET /related-projects` возвращает связанные копированием проекты `{id,name,code}[]`, без текущего проекта. Связь сохраняется при последующем копировании. Для копий до миграции 022 прошлое происхождение автоматически не восстанавливается.

Тот же ключ, автор, проект и содержимое возвращают существующий выпуск, включая повтор после архивирования. Иное содержимое с тем же ключом даёт 409. Новый выпуск в архиве запрещён. Запись целиком откатывается при недоступном, изменившемся или чужом файле. Предел: 1 000 файлов и 512 МиБ на выпуск. Готовые выпуски нельзя менять или удалять; проект с выпусками можно архивировать, но нельзя окончательно удалить. Обычная копия проекта не наследует выпуски.

### Пакет выдачи из фиксированного выпуска (F14)

Маршруты находятся под `/api/v2/projects/:projectId/revisions/:revisionId/package`. Авторизация и совпадение проекта обязательны. В архиве все операции пакета доступны для чтения.

- `GET /` принимает `q,limit,offset`. Возвращает `{devices:{items,total,limit,offset},templates}`. Поиск работает по обозначению, типу устройства и коду системы в сохранённом снимке.
- `POST /preview` принимает `{template,scope,documentVersionIds?}`. `template` — `engineering-v1` (DOCX) или `procurement-v1` (PDF). `scope` — `{mode:"all"}` либо `{mode:"selected",deviceIds:[...]}`. Если `documentVersionIds` отсутствует, используются все закреплённые версии. Пустой массив оставляет пакет без документов. Чужой ключ или отсутствующая позиция дают 404, пустая область — 409. Возвращает шаблон, область, количество устройств и назначений, счётчики сигналов и выбранные версии файлов.
- `POST /` принимает те же поля и отдаёт `application/zip`. Заголовок `X-Revision-Package-Sha256` содержит SHA-256 всего ZIP. В архиве находятся три отчёта под `reports/`, выбранные закреплённые файлы под `documents/` и `manifest.json`. Манифест фиксирует номер выпуска, SHA-256 снимка, время генерации, версию шаблона, область, пути и SHA-256 каждого файла. Архив формируется полностью до ответа. При ошибке проверки сохранённой версии частичный ZIP не возвращается.

Все отчёты используют один сохранённый снимок. Отчёты содержат дату фиксации выпуска, а манифест — время формирования ZIP. Метаданные контейнеров DOCX, PDF и ZIP могут меняться при повторе. При изменении состава или содержательной разметки вводите новый идентификатор шаблона. Сохраняйте прежний вариант генерации для выдач по старому шаблону.

## Спецификация и расчёт стоимости (серверная часть F13)

Маршруты находятся под `/api/v2/projects/:projectId/bom` и требуют авторизации. Чтение и расчёт доступны в архиве. Запись нового варианта или цены в архиве запрещена.

- `GET /`: `q,kind,limit,offset`. Возвращает `{project,items,total,limit,offset,assumptions}`. Для каждой строки сохранены ключ изделия, исполнение, единица, итог, известная часть и исходные позиции. Поиск по обозначению одной позиции возвращает всю соответствующую строку.
- `GET /export`: `q,kind`; XLSX с листами «Спецификация», «Исходные позиции» и «Предпосылки». Выгружается вся текущая область фильтра. Ограничение чтения — 30 000 исходных позиций; превышение возвращает 422 без усечения.
- `POST /materials/lookup`: `{keys}` со списком ключей строк BOM. Возвращает `{items}` с названием, артикулом и исполнением найденных строк из текущего проекта. Ключи вне спецификации текущего проекта отсутствуют в результате.
- `POST /estimate`, `POST /estimate/export`: `{name,materials,excludedMaterials?,extras,labor}`. Материалы ссылаются на ключ текущей строки BOM и задают `price,reserveBasisPoints,roundWhole`; доп. материалы и работы содержат свой ID, название, количество и цену. Работы делятся на `assembly,engineering,commissioning`. Цена содержит сумму в минимальных единицах валюты, валюту, статус НДС, дату, источник и условия. `price:null` означает неизвестную цену. XLSX содержит расчёт, исходные позиции и предпосылки.
- `POST /estimate/compare`: `{before,after}`, две сметы для одного снимка текущего BOM. Выдаёт изменения строк и известной части по одинаковой валюте и статусу НДС. Не конвертирует валюты и не объединяет суммы с разным НДС.

Артикул и исполнение не подставляются из описания. При отсутствующих данных количества/цены остаются пустыми. Известная часть не является полной сметой. Вариант хранит условия и исключённые строки; сам расчёт всегда читает текущую спецификацию.


### Сохранённые варианты и импорт цен (023)

- `GET /variants?limit=25&offset=0`: проектный реестр. `GET /variants/:variantId`: полные условия и текущий номер версии.
- `POST /variants`: `{requestKey,content}`; `PUT /variants/:variantId`: `{requestKey,expectedVersion,content}`. `content` использует тот же формат, что расчёт. Все ключи материалов проверяются по текущему проекту, совпадение версий защищает изменения другого пользователя.
- `POST /variants/:variantId/prices/preview`: `{csv}`, текст CSV UTF-8, с BOM или без, разделитель `;`. Заголовки: `key;unitMinor;currency;vat;date;source;conditions`. Ключ строки берётся из листа «Спецификация»; цена дана целым числом в минимальных единицах валюты. Статус НДС: `included|excluded|unknown`. Дата: `YYYY-MM-DD`. Предел — 512 КиБ и 1 000 непустых строк. Дубли, ошибки полей, чужие/отсутствующие и исключённые строки запрещают применение всего файла. Ответ показывает прежнюю и новую цену, исходный номер строки и ошибку, если она есть. Предпросмотр не меняет данные.
- `POST /variants/:variantId/prices/apply`: `{csv,previewToken,requestKey}`. Сервер повторно проверяет все строки. Изменение исходного CSV, версии варианта или затронутой спецификации даёт 409. При успехе обновляются только цены из файла, прежние коэффициенты запаса сохраняются.

Повтор того же действия с тем же ключом возвращает прежний результат, в том числе после перезапуска сервера или архивирования проекта. Другие данные с тем же ключом отклоняются. Исходный CSV после применения не хранится; сохраняются условия цены и результат операции. Варианты смет не копируются в новый проект.

## Контуры и блокировки (F17, миграция 028)

Маршруты начинаются с `/api/v2/projects/:projectId/control-loops`. Списки контуров и версий используют `{ items, total, limit, offset }`. Список контуров также принимает `q` по обозначению или наименованию.

| Метод и путь | Данные |
|---|---|
| `GET /` | Текущие версии контуров в проекте |
| `POST /` | `{ code, requestKey, content }` создаёт контур и первую версию |
| `GET /:loopId` | Текущая версия, замечания, токен проверки и действующее подтверждение |
| `GET /:loopId/versions` | История версий |
| `POST /:loopId/versions` | `{ expectedVersion, requestKey, content }` сохраняет следующую версию |
| `GET /:loopId/versions/:version` | Неизменяемая версия и её подтверждения |
| `GET /:loopId/versions/:version/export` | XLSX указанной версии |
| `POST /:loopId/review` | `{ expectedVersion, checkToken, requestKey, note }` подтверждает актуальную проверку |

В `content` входят название, источник с ревизией и необязательным `documentVersionId`, устройства, отдельные сигналы и строки требований со стабильными UUID. Требование хранит уставку, сигнализацию или блокировку. Для условия доступны дискретное состояние или числовой порог. Действие может содержать сообщение, состояние дискретного выхода или числовое значение аналогового выхода. У сигнализаций и блокировок задаются задержка, способ сброса и режим. Сигналы условий и действий должны входить в контур. Доступ к устройствам, сигналам и версиям документов проверяется в проекте.

Проверка сверяет числовые значения с актуально подтверждёнными диапазонами F21. Замечания включают отсутствующие связи, несовместимую единицу, выход за диапазон и одновременно применимые условия одного сигнала с разными состояниями одного выхода. Подтверждение фиксирует инженера, обоснование и токен конкретной версии. После изменения подтверждённого диапазона требуется новая версия. Записи доступны владельцу и редактору в действующем проекте. Читатель и участники архивного проекта могут просматривать и выгружать сохранённые версии.

## Испытания FAT/SAT и пусконаладка (F18, миграция 029)

Маршруты начинаются с `/api/v2/projects/:projectId/commissioning-sheets`. Чтение разрешено участникам проекта. Записывать могут владелец и редактор действующего проекта.

| Метод и путь | Данные |
|---|---|
| `GET /` | Пагинированный реестр с фильтром `stage=fat|sat|commissioning` |
| `POST /` | `{ stage, requestKey, content }` создаёт лист по указанному выпуску |
| `GET /releases/:releaseId/signals` | Сигналы указанного выпуска с поиском `q` и пагинацией |
| `GET /:sheetId` | Текущая версия, пункты и последние результаты. Фильтр `status=not_tested|passed|failed|retest` |
| `GET /:sheetId/versions` | Пагинированный список сохранённых версий |
| `POST /:sheetId/versions` | `{ expectedVersion, requestKey, content }` создаёт новую версию |
| `GET /:sheetId/versions/:version` | Сохранённая версия и результаты по ней |
| `POST /:sheetId/cases/:caseId/attempts` | Добавляет попытку к текущей версии |
| `GET /:sheetId/versions/:version/cases/:caseId/attempts` | Пагинированная история попыток пункта в указанной версии |
| `GET /:sheetId/versions/:version/export` | XLSX текущего состава выбранной версии с историей её попыток |

Содержание листа задаёт `releaseId`, название и пункты. Пункт хранит стабильный `id`, название, ожидаемый результат и необязательные ссылки на сигнал выпуска, цепь и строку конкретной версии контура. Снимок цепи соответствует моменту сохранения листа. Технические изменения связанных объектов и ожидаемого результата требуют повторного испытания. Неизменённые пункты сохраняют ссылку на прежний результат.

Попытка принимает `requestKey`, `expectedVersion`, `expectedAttemptId` (последний показанный результат или `null`), `outcome`, `actual`, `performedAt`, `performerId`, `evidenceVersionId` и `note`. Сохраняются автор записи и время регистрации. Историческая попытка хранит реквизиты версии свидетельства. Скачивание самого файла использует маршруты документов и зависит от доступности версии в проекте.

## Эксплуатационная панель (F22)

`GET /api/v2/admin/operations` доступен администратору и возвращает `checkedAt`, `readiness`, `jobs` и `backup`. Готовность содержит имена проверок и коды состояний. Задания представлены количеством по каждому состоянию. Резервирование показывает даты и результат проверки копии и восстановления, их давность и связь с указанным снимком. Отсутствующий, недоступный и не настроенный отчёты различаются. В ответе отсутствуют пути, контрольные суммы источника, параметры заданий и сведения о проектах. Ответ используется без кеширования.

### Представления устройств (F23)

Префикс: `/api/v2/projects/:projectId/device-views`. Требуется действующее участие в проекте и схема 030.

- `GET /` возвращает `{items,total,limit,offset}`. Параметры `scope=personal|shared` (необязательный), `limit` (1–200), `offset`. Участник видит свои личные и общие виды проекта. В элементе есть `id,name,scope,configuration,version,updatedAt,canManage`.
- `POST /` принимает `{requestKey,name,scope,configuration}` и возвращает 201. Ключ UUID повторяет результат исходного запроса в том же проекте для того же пользователя и содержимого.
- `PUT /:id` принимает `{name,expectedVersion}` и возвращает новую версию. `DELETE /:id?expectedVersion=N` возвращает 204. Устаревшая версия даёт `DEVICE_VIEW_CHANGED`. Имена проверяются на повтор без учёта регистра в пределах личных видов пользователя или общих видов проекта.
- `configuration` хранит `{filter,sort,order,pageSize,columns}`. `filter` использует общий `DeviceFilter`. Допустимые колонки соответствуют реестру устройств, включая обязательное обозначение. Номер страницы в конфигурацию не входит.
- Участник управляет своими личными видами. Редактор управляет созданными им общими видами, владелец проекта — любым общим видом. В архиве разрешено чтение. Чужой личный вид и объект другого проекта возвращают 404.

### Графика и поиск по PDF (F19)

Префикс `/api/v2/projects/:projectId/documents/:documentId`. Доступ требует прав чтения проекта. Все результаты привязаны к точным версиям. Ответы используют `Cache-Control: private, no-store`.

- `GET /versions/:versionId/text-search?q=…&first=1&limit=25` ищет по тексту версии. `first` задаёт начальный номер страницы, `limit` — число проверяемых страниц до 100. Результат `available` или `partial` возвращает `pageCount,firstPage,nextPage,hits,unreadablePages`. Элемент `hits` содержит `page,occurrences,snippet`. `nextPage: null` обозначает конец документа.
- `GET /versions/:versionId/preview/:page` возвращает PNG страницы точной версии. Этот маршрут используется при переходе из результатов поиска и графического отчёта.
- `GET /comparisons/:comparisonId/graphics?first=1&limit=4` возвращает сводку до восьми страниц за запрос. Состояния страницы — `changed`, `unchanged`, `geometry`, `added`, `removed`, `unavailable`. В сводке есть размеры исходных страниц в pt, число изменённых и проверенных пикселей для сравнимого растра и до 40 рамок областей в относительных координатах. `regionCount` даёт полное число найденных областей.
- `GET /comparisons/:comparisonId/graphics/:page?layer=overlay|base|target` возвращает `image/png` для существующего слоя. Несопоставимая геометрия или отсутствующий слой дают `409 PDF_LAYER_UNAVAILABLE`. Номер вне документа даёт `404 PDF_PAGE_NOT_FOUND`.
- Защищённый, повреждённый или пустой PDF даёт `unavailable` с кодом причины. Временная занятость обработчика даёт `429 PDF_INSPECTION_BUSY`. Обработка выполняется при чтении и ограничена диапазоном страниц. Перенос данных для этой функции не нужен.

Сравнение использует видимую страницу с учётом поворота и обрезки. Сопоставление идёт по порядковым номерам, без автоматической регистрации. Предельный масштаб — около 1600 px по длинной стороне и 2 px/pt. Порог изменения — больше 24 уровней хотя бы в одном канале RGB. Результаты помогают просматривать отличия и зависят от масштаба. Поиск использует извлечённый текст без OCR и явно показывает страницы с неполным покрытием.
