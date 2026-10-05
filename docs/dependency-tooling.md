# Проверенные инструменты разработки

Текущая версия использует Node 24, Jest/babel-jest/jest-environment-jsdom 30.5.2 и @types/jest 30. ts-jest 29.4.6 допускает Jest 30 в peerDependencies. TypeScript и production-зависимости при этом переходе не обновлялись. Изменения тестового окружения проверены полными coverage-наборами: server 47 suites / 353 tests, client 21 suites / 76 tests.

Цепочки Jest 29 и nodemon/chokidar содержали braces, для которого [GHSA-vfj7-8cjw-p6xm](https://github.com/advisories/GHSA-vfj7-8cjw-p6xm) на момент проверки не указывает исправленную версию. Jest обновлён с учётом [руководства перехода](https://jestjs.io/docs/upgrading-to-jest30); nodemon удалён. После перехода braces отсутствует в обоих lock-файлах, общий и production npm audit возвращают 0 vulnerabilities. Audit gate moderate сохранён, исключения и принудительное скрытие предупреждений не добавлены.

Серверный dev использует `node --watch --require ts-node/register src/server.ts`. Встроенный watch [поддерживается Node 24](https://nodejs.org/api/cli.html#--watch); загрузка TS остаётся за ts-node. На отдельной копии данных проверены запуск API, изменение времени файла, смена процесса и возвращение HTTP200/ready. SIGTERM и существующее завершение очереди/SQLite сохранены. Один watch-процесс владеет одной базой.

Первый lock после установки поверх существующих node_modules не содержал полную вложенную информацию необязательного WASM resolver для Jest: чистый npm ci выявил несовместимость @emnapi/wasi-threads и отсутствующие core/runtime. Lock завершён штатным `npm install --package-lock-only` в новом каталоге без node_modules, затем возвращён в соответствующий server/client. Только dev-платформенные записи изменились; production версии сравнивались с исходным lock.

Оба итоговых lock-файла подтверждены чистым npm ci в отдельных каталогах. Production-пакет дополнительно проходит чистый `npm ci --omit=dev`, manifest, Node/Python/PyMuPDF/Chromium runtime и настоящий API. Локальная проверка выполнена на macOS; внешняя Linux CI выполняется после передачи изменения в репозиторий.

Логи, частные конфигурации и каталоги проверки находятся вне отслеживаемых файлов. Каноническая рабочая база, uploads и её сервер не используются для этих проверок. При следующем обновлении зависимостей повторяйте audit, чистую установку, coverage и соответствующие runtime-проверки; прежний результат аудита не подтверждает новую версию.
