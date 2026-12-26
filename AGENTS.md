
## Обязательное правило: сначала Graphify, потом чтение файлов

Перед любым чтением файлов проекта (Read, grep, поиск по исходникам) **всегда** сначала используй локальный граф связей в `graphify-out/`:

- `graphify query "вопрос"` — найти нужные узлы и связи;
- `graphify outline <файл>` — список символов с номерами строк;
- `graphify def <имя>` / `graphify callers <имя>` / `graphify callees <имя>` — где определено / кто вызывает;
- `graphify path A B` / `graphify explain X` — путь и объяснение узла;
- `graphify-out/graph.json`, `graphify-out/GRAPH_REPORT.md` — готовые данные графа.

Не читай большие файлы целиком без необходимости: сначала запроси связи/символы через graphify, затем читай только нужные строки. После существенных изменений кода обновляй граф: `graphify update . --force` (или пересобери через `graphify-out/.graphify_python`).
