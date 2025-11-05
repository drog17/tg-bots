import { Telegraf } from "telegraf";
import dotenv from "dotenv";
import fs from "fs";
import path from "path";

dotenv.config();

const BOT_TOKEN = process.env.MLBB_BOT_TOKEN;
if (!BOT_TOKEN) {
  console.error("❌ Missing MLBB_BOT_TOKEN in .env");
  process.exit(1);
}

const bot = new Telegraf(BOT_TOKEN);

// ====== Путь к файлу данных ======
const DATA_FILE = path.resolve("./botData.json");


const raw = JSON.parse(fs.readFileSync("./heroes-full.json", "utf-8")) as Array<{ name: string; image?: string | null }>;

const heroes: Hero[] = raw
  .filter((h): h is { name: string; image: string } => Boolean(h.image))
  .map(h => ({
    name: h.name,
    role: "Unknown",
    image: h.image, // тип уже narrowed из-за type guard
    stats: { atk: 70, def: 50, luck: 50 },
  }));


const getRandomHero = () => heroes[Math.floor(Math.random() * heroes.length)];

// ====== Типы ======
interface Hero { name: string; role: string; image: string; stats: { atk: number; def: number; luck: number; }; }
interface Player { heroes: Hero[]; lastHero: Hero; wins: number; losses: number; points: number; }
interface Battle { chatId: number; player1Id: number; player2Id: number; hero1?: Hero; hero2?: Hero; rounds: number; currentRound: number; scores: [number, number]; }

// ====== Загрузка и сохранение данных ======
interface BotData {
  players: Record<number, Player>;
  battles: Record<number, Battle>;
  pvpQueue: Record<number, number>;
}

function loadData(): BotData {
  try {
    if (!fs.existsSync(DATA_FILE)) {
      fs.writeFileSync(DATA_FILE, JSON.stringify({ players: {}, battles: {}, pvpQueue: {} }, null, 2));
    }
    const dataStr = fs.readFileSync(DATA_FILE, "utf-8").trim();
    return dataStr ? JSON.parse(dataStr) : { players: {}, battles: {}, pvpQueue: {} };
  } catch (err) {
    console.error("❌ Ошибка при загрузке данных:", err);
    return { players: {}, battles: {}, pvpQueue: {} };
  }
}

function saveData(data: BotData) {
  fs.writeFileSync(DATA_FILE, JSON.stringify(data, null, 2));
}

// ====== Инициализация ======
let { players, battles, pvpQueue } = loadData();

// ====== Helpers ======
async function safeSendMessage(ctx: any, chatId: number, text: string, extra: any = {}) {
  try { await ctx.telegram.sendMessage(chatId, text, extra); }
  catch (err: any) { console.error("❌ Ошибка отправки сообщения:", err); }
}

async function safeSendPhoto(ctx: any, chatId: number, photo: string, caption: string, parse_mode = "Markdown") {
  try { await ctx.telegram.sendPhoto(chatId, photo, { caption, parse_mode }); }
  catch (err: any) { console.error("❌ Ошибка при отправке фото:", err); }
}

// ====== Команды ======

// /start
bot.start((ctx) => {
  const userId = ctx.from.id;
  if (!players[userId]) {
    const hero = getRandomHero();
    players[userId] = { heroes: [hero], lastHero: hero, wins: 0, losses: 0, points: 0 };
    saveData({ players, battles, pvpQueue });
    safeSendPhoto(ctx, ctx.chat.id, hero.image, `🎴 Добро пожаловать, *${ctx.from.first_name}!* Твой первый герой:\n\n🧙‍♂️ ${hero.name} (${hero.role})\n⚔️ ${hero.stats.atk} / 🛡 ${hero.stats.def} / 🍀 ${hero.stats.luck}`);
  } else ctx.reply("Ты уже зарегистрирован!");
});

// /hero
bot.command("hero", (ctx) => {
  const userId = ctx.from.id;
  if (!players[userId]) return ctx.reply("Сначала напиши /start");
  const hero = getRandomHero();
  players[userId].heroes.push(hero);
  players[userId].lastHero = hero;
  saveData({ players, battles, pvpQueue });
  safeSendPhoto(ctx, ctx.chat.id, hero.image, `🎴 Ты получил нового героя!\n🧙‍♂️ ${hero.name} (${hero.role})\n⚔️ ${hero.stats.atk} / 🛡 ${hero.stats.def} / 🍀 ${hero.stats.luck}`);
});

// /collection
bot.command("collection", (ctx) => {
  const userId = ctx.from.id;
  const player = players[userId];
  if (!player) return ctx.reply("Ты ещё не зарегистрирован. /start");

  const list = player.heroes.map((h, i) => `${i + 1}. ${h.name} (${h.role}) ⚔️${h.stats.atk} / 🛡${h.stats.def} / 🍀${h.stats.luck}`).join("\n");
  ctx.replyWithMarkdown(`📜 *Твоя коллекция героев:*\n\n${list}`);
});

// /top
bot.command("top", (ctx) => {
  const topPlayers = Object.entries(players)
    .sort((a, b) => b[1].points - a[1].points)
    .slice(0, 5)
    .map(([id, p], i) => `${i + 1}. <a href="tg://user?id=${id}">${id}</a> — ${p.points} очков (🏆 ${p.wins} / ❌ ${p.losses})`).join("\n");
  ctx.replyWithHTML(`🏅 Топ игроков:\n\n${topPlayers}`);
});

// /delete — удалить игрока
bot.command("delete", (ctx) => {
  const userId = ctx.from.id;
  if (!players[userId]) return ctx.reply("Ты ещё не зарегистрирован.");

  delete players[userId];

  for (const chatId in pvpQueue) { if (pvpQueue[chatId] === userId) delete pvpQueue[chatId]; }
  for (const chatId in battles) { const b = battles[chatId]; if (b.player1Id === userId || b.player2Id === userId) delete battles[chatId]; }

  saveData({ players, battles, pvpQueue });
  ctx.reply("✅ Твои данные полностью удалены.");
});

// /clear — полностью очистить все данные бота
// bot.command("clear", (ctx) => {
//   players = {};
//   battles = {};
//   pvpQueue = {};
//   saveData({ players, battles, pvpQueue });
//   ctx.reply("🗑️ Все данные бота были полностью очищены!");
// });
const ADMIN_IDS = [6363729848];

// /reset — полное очищение всех данных бота
bot.command("clear", (ctx) => {
  const userId = ctx.from.id;
  // Проверка на админа
  if (!ADMIN_IDS.includes(userId)) {
    return ctx.reply("❌ Только администратор может очищать все данные.");
  }
  players = {};
  battles = {};
  pvpQueue = {};

  ctx.reply("🧹 Все данные бота были полностью очищены!");
});

// ====== PvP ======
bot.command("pvp", async (ctx) => {
  const chatId = ctx.chat.id;
  const userId = ctx.from.id;
  if (!players[userId]) return ctx.reply("Ты ещё не зарегистрирован! /start");

  const waiting = pvpQueue[chatId];
  if (waiting && waiting !== userId) {
    const battle: Battle = { chatId, player1Id: waiting, player2Id: userId, rounds: 3, currentRound: 1, scores: [0, 0] };
    battles[chatId] = battle;
    delete pvpQueue[chatId];

    // ctx.reply(`⚔️ PvP бой начался между <a href="tg://user?id=${waiting}">ID${waiting}</a> и ${ctx.from.first_name}!\nВыберите героя командой /choose <номер героя>`, { parse_mode: "HTML" });
    ctx.reply(
      `⚔️ PvP бой начался между <a href="tg://user?id=${waiting}">Игрок ${waiting}</a> и ${ctx.from.first_name}!\n` +
      `Выберите героя командой /choose номер_героя`,
      { parse_mode: "HTML" })
  } else {
    pvpQueue[chatId] = userId;
    safeSendMessage(ctx, chatId, "🕹 Ты в очереди на бой! Жди второго игрока...");
  }

  saveData({ players, battles, pvpQueue });
});

// /choose
bot.command("choose", (ctx) => {
  const chatId = ctx.chat.id;
  const userId = ctx.from.id;
  const battle = battles[chatId];
  if (!battle) return ctx.reply("Нет активного боя в этом чате.");

  const player = players[userId];
  if (!player) return ctx.reply("Ты ещё не зарегистрирован! /start");

  const args = ctx.message.text.split(" ");
  if (args.length < 2) return ctx.reply("Используй: /choose <номер героя>");
  const index = parseInt(args[1], 10) - 1;
  if (isNaN(index) || index < 0 || index >= player.heroes.length) return ctx.reply("Неверный номер героя!");

  const hero = player.heroes[index];
  if (battle.player1Id === userId) battle.hero1 = hero;
  else if (battle.player2Id === userId) battle.hero2 = hero;
  else return ctx.reply("Ты не участвуешь в этом бою!");

  ctx.reply(`✅ ${ctx.from.first_name} выбрал героя ${hero.name}`);

  if (battle.hero1 && battle.hero2) runBattleRound(ctx, battle);
  saveData({ players, battles, pvpQueue });
});

// /help
bot.command("help", (ctx) => {
  const helpText = `
📜 *Список команд MLBB Battle Bot:*

/start — Получить первого героя и зарегистрироваться
/hero — Получить нового случайного героя
/collection — Показать всю коллекцию своих героев
/pvp — Вступить в PvP бой (ставь в очередь, дождись соперника)
/choose <номер героя> — Выбрать героя для текущего боя
/top — Показать топ игроков по очкам
/delete — Полностью удалить свои данные
/clear — Полностью очистить все данные бота
/help — Показать это сообщение
  `;
  ctx.replyWithMarkdown(helpText);
});

// ====== Функция боя ======
function runBattleRound(ctx: any, battle: Battle) {
  const hero1 = battle.hero1!;
  const hero2 = battle.hero2!;
  const rand1 = Math.random() * 20 - 10;
  const rand2 = Math.random() * 20 - 10;
  const score1 = hero1.stats.atk * 0.5 + hero1.stats.def * 0.3 + hero1.stats.luck * 0.2 + rand1;
  const score2 = hero2.stats.atk * 0.5 + hero2.stats.def * 0.3 + hero2.stats.luck * 0.2 + rand2;

  let roundResult = "";
  if (score1 > score2) { roundResult = `${hero1.name} побеждает в раунде!`; battle.scores[0]++; }
  else if (score2 > score1) { roundResult = `${hero2.name} побеждает в раунде!`; battle.scores[1]++; }
  else roundResult = "Ничья в раунде!";

  ctx.reply(`🏟 Раунд ${battle.currentRound}:\n${hero1.name} ⚔️ ${score1.toFixed(1)}\n${hero2.name} ⚔️ ${score2.toFixed(1)}\n${roundResult}`);

  battle.currentRound++;
  if (battle.currentRound > battle.rounds) {
    const [s1, s2] = battle.scores;
    const player1 = players[battle.player1Id]!;
    const player2 = players[battle.player2Id]!;

    let final = "";
    if (s1 > s2) { final = `🏆 Побеждает ${hero1.name} и игрок <a href="tg://user?id=${battle.player1Id}">ID${battle.player1Id}</a>!`; player1.wins++; player1.points += 10; player2.losses++; player2.points -= 5; }
    else if (s2 > s1) { final = `🏆 Побеждает ${hero2.name} и игрок <a href="tg://user?id=${battle.player2Id}">ID${battle.player2Id}</a>!`; player2.wins++; player2.points += 10; player1.losses++; player1.points -= 5; }
    else final = "🤝 Ничья боя!";

    ctx.replyWithHTML(final);
    delete battles[battle.chatId];
  } else {
    battle.hero1 = undefined;
    battle.hero2 = undefined;
    ctx.reply("Следующий раунд! Игроки, выберите героя командой /choose <номер героя>");
  }

  saveData({ players, battles, pvpQueue });
}

// ====== Авто-приветствие ======
bot.on("new_chat_members", (ctx) => {
  ctx.reply("👋 Привет! Я MLBB Battle Bot. Напиши /hero, чтобы получить своего героя!");
});

// ====== Запуск ======
bot.launch();
console.log("🔥 MLBB Battle Bot запущен!");

process.once("SIGINT", () => bot.stop("SIGINT"));
process.once("SIGTERM", () => bot.stop("SIGTERM"));
