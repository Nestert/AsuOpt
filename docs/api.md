# Документация API

## Рабочий API Go

GET /api/runtime возвращает backend, schema и writable. Профиль и регистрация используют /api/auth. Проекты доступны по /api/projects. Для чтения и изменения документов по ID передавайте X-AsuOpt-Project. Все запросы кроме проверки режима, регистрации и входа требуют действующего токена пользователя.

К [маршрутам проекта](go-backend-migration.md#проектные-маршруты-пилота) с префиксом /api/v2/projects/{project} добавлены следующие операции.

| Метод | Путь | Назначение |
|---|---|---|
| GET, POST | /signals | Сводка и создание определения |
| PUT, DELETE | /signals/{id} | Изменение и исключение свободного определения. Для контроля версии передавайте If-Match с токеном в кавычках |
| GET | /signals/export?format=xlsx | Ведомость XLSX или PDF |
| POST | /import | multipart с kind из kip, zra, signals, assign. Сначала action=preview, затем action=apply с If-Match из preview, теми же file и columnMap |
| PUT | /batch | rows с id и revision, общие поля reference. При ошибке отменяется вся транзакция |
| GET | /questionnaire?ids=1,2&format=pdf | Опросный лист PDF или docx по выбранным позициям |

## Прежний контекст проекта в Node.js

Для операций с /api/signals, /api/device-type-signals, импорта КИП, ЗРА, временных файлов, категорий и назначения сигналов, пакетного чтения и редактирования устройств (/api/device-references/by-ids и /batch), выгрузок /api/exports/signals и /api/exports/signals/pdf передавайте projectId в строке запроса. При наличии значения в теле запроса оно должно совпадать. Пропуск допустим только при единственном проекте. В запросе назначения deviceId — идентификатор позиции DeviceReference. Внутри device_signals.deviceId хранится ID из devices. Сопоставление выполняется по проекту и точному обозначению.

Администратору доступен GET /api/signals/diagnostics?projectId=ID. В результате перечислены ID назначений, устройств и сигналов, а также причина исключения. Устранение коллизий вручную после проверки исходника. Сводка и экспорт пропускают сомнительные строки. Для конфликтующих связей операции записи и очистки могут вернуть 409. Выгрузка всего справочника устройств через /api/exports/excel остаётся общей.

Для [маршрутов Go 011](go-backend-migration.md#проектные-маршруты-пилота) проект указан в пути.


Сервер предоставляет REST API на порту **3001**. Ниже перечислены основные маршруты.

| Метод | URL | Описание |
| --- | --- | --- |
| `GET` | `/api/devices` | Список всех устройств |
| `GET` | `/api/devices/tree` | Иерархия устройств |
| `GET` | `/api/devices/:id` | Получить устройство по ID |
| `POST` | `/api/devices` | Создать устройство |
| `PUT` | `/api/devices/:id` | Обновить устройство |
| `DELETE` | `/api/devices/:id` | Удалить устройство |
| `GET` | `/api/signals` | Список сигналов |
| `DELETE` | `/api/signals/clear` | Очистить таблицу сигналов |
| `GET` | `/api/device-type-signals` | Сигналы по типам устройств |
| `PUT` | `/api/device-type-signals` | Создать или обновить запись |
| `DELETE` | `/api/device-type-signals/:deviceType` | Удалить запись |
| `POST` | `/api/import/assign-signals/:deviceType?projectId=ID` | Назначить сигналы устройствам указанного типа. Передайте `projectId` для ограничения назначения устройствами проекта |
| `POST` | `/api/import/assign-signals-all?projectId=ID` | Назначить сигналы всем типам устройств. Укажите `projectId`, чтобы обрабатывать только текущий проект |


Также доступны маршруты для импорта данных (`/api/import`), экспорта (`/api/exports`) и управления проектами (`/api/projects`).
