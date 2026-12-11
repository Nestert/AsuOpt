# AsuOpt · инженерный реестр АСУ ТП

Рабочий сервер на Go обслуживает API, SQLite и собранный интерфейс React. Python с PyMuPDF обрабатывает документы. Node.js нужен для сборки клиента и сравнительных тестов прежнего сервера.

## Запуск

Скачайте артефакт windows-x64 из успешной [сборки Windows](https://github.com/Nestert/AsuOpt/actions/workflows/go-windows.yml), распакуйте AsuOpt.zip и откройте [инструкцию](docs/windows-pilot.md). Для новой установки есть создание администратора и пустой базы. Для перехода с Node.js используйте проверенный снимок и новый каталог. После подготовки данных выполните в каталоге программы `.\AsuOpt.ps1 Start` и откройте http://127.0.0.1:3001/. Только локальный доступ.

## Работа инженера

- Проекты, архив, копирование, карточки КИП и ЗРА, история изменений.
- Импорт CSV с предпросмотром, каталог сигналов и назначение по категориям.
- Нормы AI/AO/DI/DO, сравнение линий, сверка ведомостей PDF и привязка листов.
- Паспорта контуров, размещение каналов ПЛК, экспорт XLSX, PDF и опросных листов Word.
- Проверка документации, замечания, выпуски и сравнение с предыдущей редакцией.

## Сборка и тесты

Нужны Go 1.24 с CGO и GCC, Python 3.12 с PyMuPDF и Node.js с npm для React. Запускайте из корня проекта. Для Windows используйте путь к исполняемому файлу с расширением .exe в PILOT_BIN.

```sh
python3 -m pip install -r server/requirements-documents.txt
npm --prefix client ci
npm --prefix client run build
(cd backend-go && go test ./... && go vet ./... && go build -o asuopt-go ./cmd/asuopt)
python3 tests/go_runtime.py
```

Каталог server содержит прежний сервер для сверки контрактов, миграции и обработчики документов. Старый клиент собирается только при явном REACT_APP_PILOT=0. Не подключайте Express к рабочему каталогу Go.

[Рабочие инструкции](docs/work_instructions.md) · [Карта функций](docs/roadmap.md) · [Мемо](docs/go-engineering-memo.md) · [API](docs/api.md) · [Переход на Go](docs/go-backend-migration.md)
