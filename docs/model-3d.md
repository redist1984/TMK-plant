# 3D-модель: перенос из tmk-plant-next (23.12.2026)

По команде владельца 23.12.2026 сюда перенесена исправленная 3D-модель: `model.html`, `pipes-net.js`, `cables.js`, `steel-data.js` (площадки и эстакады), `dcs-cabs.js` (внутренность шкафов),
`kip-data.js`, `eq-uz.js`, `abk-furn.js`, проверки `tools/geometry/` и `tools/startup-check.js`, раздел о модели в `help.html`.
«Схемы» и «Двойник» перенесены отдельно (PR 162).

Источники, допущения и условные места описаны в документах `truby-3d.md`, `oborudovanie-3d.md`, `pribory-3d.md`,
`kabeli-3d.md` и `pusk-3d.md` репозитория `tmk-plant-next` (папка `docs/`); на них ссылаются комментарии в коде.
Модель правится там, сюда переносится целиком: копировать перечисленные файлы, поднять `CACHE` в `service-worker.js`.
