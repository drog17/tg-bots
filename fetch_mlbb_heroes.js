// fetch_mlbb_heroes.js
// Node.js script: получает все страницы из категории "Heroes" на Mobile-Legends Fandom
// и для каждой страницы запрашивает pageimages&piprop=original — чтобы получить прямой URL файла.

import fs from "fs";
import axios from "axios";
import pLimit from "p-limit";

const OUT_FILE = "./heroes-full.json";
const API_BASE = "https://mobile-legends.fandom.com/api.php";
const CONCURRENCY = 6; // одновременно столько запросов (умеренно)

async function fetchCategoryHeroes() {
  const url = `${API_BASE}?action=query&list=categorymembers&cmtitle=Category:Heroes&cmlimit=500&format=json`;
  const res = await axios.get(url);
  const members = res.data.query && res.data.query.categorymembers ? res.data.query.categorymembers : [];
  // названия страниц (title) — это имена героев (обычно)
  return members.map(m => m.title);
}

function chunkArray(arr, size) {
  const out = [];
  for (let i = 0; i < arr.length; i += size) out.push(arr.slice(i, i + size));
  return out;
}

async function fetchImagesForTitles(titlesBatch) {
  // titlesBatch — массив названий (не закодированные)
  // API принимает несколько titles через | — кодируем каждое
  const titlesParam = titlesBatch.map(t => encodeURIComponent(t)).join("|");
  const url = `${API_BASE}?action=query&titles=${titlesParam}&prop=pageimages&piprop=original&format=json`;
  const res = await axios.get(url);
  const pages = res.data.query && res.data.query.pages ? res.data.query.pages : {};
  const result = [];
  for (const p of Object.values(pages)) {
    const name = p.title;
    const image = p.original && p.original.source ? p.original.source : null;
    result.push({ name, image });
  }
  return result;
}

async function buildHeroesList() {
  console.log("1) Получаем список страниц (героев) из категории Category:Heroes ...");
  const titles = await fetchCategoryHeroes();
  console.log(`→ Найдено страниц: ${titles.length}`);

  // разбиваем на блоки (например по 10) чтобы не получить слишком длинный URL
  const batches = chunkArray(titles, 10);
  const limit = pLimit(CONCURRENCY);
  const requests = batches.map(batch =>
    limit(() => fetchImagesForTitles(batch).catch(err => {
      console.error("Ошибка при запросе batch:", err.message);
      return batch.map(t => ({ name: t, image: null }));
    }))
  );

  const batchesResults = await Promise.all(requests);
  // объединяем и фильтруем только те, где есть image
  let heroes = batchesResults.flat();
  // некоторые элементы могут быть повторены или не иметь image — фильтруем
  heroes = heroes
    .filter(h => h && h.name)
    // сохраняем уникальные имена (последняя запись перезапишет предыдущую)
    .reduce((acc, cur) => { acc[cur.name] = cur; return acc; }, {});
  const heroesArray = Object.values(heroes).map(h => ({ name: h.name, image: h.image }));
  console.log(`→ Итоговый массив героев: ${heroesArray.length} (из них с изображением: ${heroesArray.filter(h=>h.image).length})`);
  return heroesArray;
}

(async () => {
  try {
    const heroes = await buildHeroesList();
    fs.writeFileSync(OUT_FILE, JSON.stringify(heroes, null, 2));
    console.log(`✅ Сохранено в ${OUT_FILE}`);
  } catch (err) {
    console.error("Fatal error:", err);
    process.exit(1);
  }
})();
