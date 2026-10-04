# F08: проверяемое управление фоновыми заданиями

Статус: интегрирована локально; проверено. Координатор/исполнитель/владелец общих файлов: Codex, один исполнитель. Baseline: 7c2166c; browser-safe контракты: 5ac41b7. Ветка codex/functional-expansion, отдельный managed worktree.

## Результат и границы

Центр заданий, cancel_requested/cancelled, независимые retry attempts, персональные уведомления и точные ссылки старых отчётов. Файлы: contracts/jobs/imports/importHistory; queue/import/comparison/history/maintenance/canonical schema services; job-center/project/import routes; миграция 016/runner; client jobs/App/project context/exchange/documents; связанные tests/E2E/Python cutover/docs. Lock-файлы не меняются.

Исходная рабочая база/uploads и чужие процессы сохраняются. Redis/PostgreSQL, новый kind экспорта, push/PR/публикация и переключение рабочей базы — отдельные действия. Миграции 006–015 неизменяемы.

## Зависимости и стенд

F07, EngineeringOperations receipt/guards, canonical writer, документный storage. Новая восстановленная копия утверждённого снимка до записей прошла цепочку 006–016 и сохранность строк/колонок/uploads. После синтетических операций это тестовый стенд. Порты 3100/3101/4321; Node 24, PyMuPDF и Chromium. Конкретные локальные пути, процессы, credential/config и логи только в ignored .tools/functional-expansion.

## Приёмка

Отмена queued/running/до подготовленной записи/при уже взятой commit-блокировке; отсутствие частичных устройств/audit, restart, независимая попытка и сохранность старого отчёта; receipt после потери ответа; строгие actor/project/user guards; архив; FK/index/trigger preservation. UI loading/empty/error/retry, URL, четыре ширины, клавиатура, защита pending перехода. Реальные API/UI/SQLite и Python/PDF дополняют перехваченные fixtures. Команды и фактические результаты фиксируются в functional-implementation.md после окончания проверки.
