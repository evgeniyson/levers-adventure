# Levers Adventure

Мрачный пошаговый данжен-кроулер с видом от третьего лица и партией из четырёх героев. Веб-версия для телефонов (горизонтально).

Дизайн-документ: [docs/DESIGN.md](docs/DESIGN.md).

## Запуск

```bash
npm install
npm run dev        # локальный сервер (с --host, можно открыть с телефона в той же сети)
npm test           # тесты логики
npm run build      # сборка в dist/
```

Отладка: `?debug=1` показывает FPS и координаты, `?debug=1&at=x,y,N` ставит партию в клетку первого этажа, `&nobake` отключает склейку мешей монстров (для сравнения). Для кнопки «Случайное подземелье»: `?seed=слово` — фиксированный seed, `&depth=7` — начать с 7-го этажа, `&gen=rooms|caves|catacombs|mine|mixed` — только один вид генерации.

## Ассеты

Оригиналы картинок — в `art/source/`. Игровые версии собирает скрипт:

```bash
npm run assets     # python3 + Pillow + numpy
```

Звуки и музыка (все CC0, с OpenGameArt) скачиваются и обрабатываются скриптом:

```bash
npm run audio      # ffmpeg + numpy + py7zr (или 7z); кэш оригиналов — art/audio-cache/
```

Иконки предметов: заглушки для новых предметов и список всех предметов — `npm run icons`; листы 3×3 из ChatGPT (`art/source/sheet_NN.png`, раскладка в `art/icon_sheets.json`) режет и ставит в игру

```bash
python3 -I scripts/process_assets.py items
```

3D-модели предметов (архивы с GLB — по папке на лист, папки названы номером листа `01` … `20`) проверяет, ужимает и кладёт в `public/assets/items3d/`, заодно пишет `src/render/itemModelIndex.ts`:

```bash
python3 -I scripts/process_items3d.py путь/01 путь/02 …   # python3 + numpy + Pillow
node scripts/render_item_icons.mjs                        # картинки моделей → art/renders/ (нужны, где у листа нет рисунка)
python3 -I scripts/process_assets.py items                # нарисованные листы + рендеры → иконки 64×64
```

Модели монстров (GLB с Sketchfab) лежат в `art/models/`, игровые версии собирает:

```bash
npm run models     # чинит устаревшие материалы → public/assets/models/
```

Авторы и лицензии — в [CREDITS.md](CREDITS.md) и на экране «Авторы» в игре.

## Структура

```
src/core      направления, утилиты сетки
src/world     карта подземелья, тайлы, уровни (ASCII)
src/game      партия, предметы, движение, игровой цикл
src/render    Three.js: геометрия подземелья, факелы, камера
src/audio     звук: эффекты в пространстве, треск факелов, музыка
src/input     клавиатура, свайпы
src/ui        панель партии, сумка, крестовина, стили
```
