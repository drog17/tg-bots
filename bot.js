import { Telegraf } from "telegraf";
import OpenAI from "openai";
import dotenv from "dotenv";
dotenv.config();

// === Конфигурация ===
const BOT_TOKEN = process.env.CHAT_BOT_TOKEN;
const OPENAI_KEY = process.env.OPENAI_API_KEY;

if (!BOT_TOKEN || !OPENAI_KEY) {
  console.error("❌ Missing TELEGRAM_BOT_TOKEN or OPENAI_API_KEY in .env");
  process.exit(1);
}

// === Инициализация ===
const bot = new Telegraf(BOT_TOKEN);
const openai = new OpenAI({ apiKey: OPENAI_KEY });

// Хранилище контекста (в памяти)
const context = new Map(); // chatId -> [{ role, content }]
const cooldowns = new Map(); // chatId -> timestamp

const MAX_HISTORY = 10;
const COOLDOWN = 1500; // 1.5 секунды

function getUserContext(chatId) {
  if (!context.has(chatId)) {
    context.set(chatId, [
      {
        role: "system",
        content:
          "Ты — самый матерный человек, у которого каждое слово мат. Пиши с самыми жесткими матами которые есть. Пользователь общается через Telegram.",
      },
    ]);
  }
  return context.get(chatId);
}

function pushMessage(chatId, role, content) {
  const messages = getUserContext(chatId);
  messages.push({ role, content });
  if (messages.length > MAX_HISTORY) messages.splice(1, messages.length - MAX_HISTORY);
  context.set(chatId, messages);
}

// === Команды ===
bot.start((ctx) => {
  context.delete(ctx.chat.id);
  ctx.reply(
    "👋 Привет! Я — конченый бот.\n\nКоманды:\n/help — помощь\n/reset — очистить контекст"
  );
});

bot.help((ctx) =>
  ctx.reply("🛠 Команды:\n/start — начать заново\n/reset — очистить контекст\n/help — помощь")
);

bot.command("reset", (ctx) => {
  context.delete(ctx.chat.id);
  ctx.reply("Контекст очищен ✅");
});

// === Обработка текстовых сообщений ===
bot.on("text", async (ctx) => {
  try {
    const chatId = ctx.chat.id;
    const now = Date.now();

    // Простейшая защита от флуда
    if (cooldowns.has(chatId) && now - cooldowns.get(chatId) < COOLDOWN) {
      return ctx.reply("⏳ Подожди немного перед следующим сообщением.");
    }
    cooldowns.set(chatId, now);

    const userText = ctx.message.text.trim();
    if (!userText) return;

    ctx.sendChatAction("typing");

    pushMessage(chatId, "user", userText);
    const messages = getUserContext(chatId);

    // === Вызов ChatGPT ===
    const completion = await openai.chat.completions.create({
      model: "gpt-4o-mini", // быстрый и недорогой вариант
      messages,
      max_tokens: 800,
      temperature: 0.7,
    });

    const replyText = completion.choices[0]?.message?.content?.trim() || "🤔 Нет ответа.";
    pushMessage(chatId, "assistant", replyText);

    // Отправляем ответ (если длинный — делим)
    const MAX_LEN = 4000;
    if (replyText.length <= MAX_LEN) {
      await ctx.reply(replyText);
    } else {
      for (let i = 0; i < replyText.length; i += MAX_LEN) {
        await ctx.reply(replyText.slice(i, i + MAX_LEN));
      }
    }
  } catch (err) {
    console.error("❌ Handler error:", err);
    ctx.reply("⚠️ Произошла ошибка. Попробуй позже.");
  }
});

// === Запуск ===
bot.launch();
console.log("🤖 Bot started and listening...");

// Корректное завершение
process.once("SIGINT", () => bot.stop("SIGINT"));
process.once("SIGTERM", () => bot.stop("SIGTERM"));