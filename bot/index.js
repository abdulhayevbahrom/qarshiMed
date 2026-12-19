const { linkCleaner, completeCleaning, completeLegacyCleaning, listCleaningTasks, notifyPending } = require("../services/roomCleaning");

function startBot(io) {
  const token = process.env.TELEGRAM_BOT_TOKEN;
  if (!token) {
    console.log("Telegram bot: TELEGRAM_BOT_TOKEN sozlanmagan");
    return () => {};
  }
  let stopped = false;
  const controller = new AbortController();

  async function api(method, body) {
    const response = await fetch("https://api.telegram.org/bot" + token + "/" + method, {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify(body), signal: controller.signal,
    });
    const result = await response.json();
    if (!result.ok) throw new Error("Telegram API: " + (result.error_code || response.status));
    return result.result;
  }

  const send = (chat_id, text, options = {}) => api("sendMessage", { chat_id, text, ...options });

  const menu = { reply_markup: { inline_keyboard: [[
    { text: "Tozalash kerak bo‘lgan xonalar", callback_data: "cleanlist:0" }
  ]] } };

  async function showCleaningList(chat, page = 0) {
    const tasks = await listCleaningTasks(chat);
    if (tasks === null) return send(chat, "Avval direktor bergan kod bilan akkauntni bog‘lang.");
    if (!tasks.length) return send(chat, "Hozir sizga biriktirilgan tozalash vazifasi yo‘q.", menu);
    const pageSize = 15;
    const lastPage = Math.ceil(tasks.length / pageSize) - 1;
    const current = Math.max(0, Math.min(page, lastPage));
    const rows = tasks.slice(current * pageSize, (current + 1) * pageSize).map(task => [{
      text: "Xona " + task.roomNumber + ", joy " + task.bedNumber + " · Tozalandi",
      callback_data: task.id ? "clean:" + task.id : "cleanbed:" + task.roomId + ":" + task.bedId,
    }]);
    const navigation = [];
    if (current > 0) navigation.push({ text: "Oldingi", callback_data: "cleanlist:" + (current - 1) });
    if (current < lastPage) navigation.push({ text: "Keyingi", callback_data: "cleanlist:" + (current + 1) });
    if (navigation.length) rows.push(navigation);
    rows.push([{ text: "Yangilash", callback_data: "cleanlist:0" }]);
    return send(chat, "Tozalash kerak bo‘lgan joylar: " + tasks.length,
      { reply_markup: { inline_keyboard: rows } });
  }

  async function handle(update) {
    const callback = update.callback_query;
    const message = callback ? callback.message : update.message;
    if (!message || message.chat.type !== "private") return;
    const chat = message.chat.id;

    if (callback) {
      await api("answerCallbackQuery", { callback_query_id: callback.id });
      const action = callback.data || "";
      if (/^cleanlist:\d+$/.test(action)) return showCleaningList(chat, Number(action.slice(10)));
      const legacy = /^cleanbed:([a-f0-9]{24}):([a-f0-9]{24})$/.exec(action);
      if (legacy || /^clean:[a-f0-9]{24}$/.test(action)) {
        const done = legacy
          ? await completeLegacyCleaning(legacy[1], legacy[2], chat)
          : await completeCleaning(action.slice(6), chat);
        if (done) {
          io.emit("data_changed", { method: "PUT", path: "/room/cleaning" });
          return send(chat, "Joy tozalandi deb belgilandi.");
        }
        return send(chat, "Bu vazifa yakunlangan yoki sizga biriktirilmagan.");
      }
      return send(chat, "Bu bo‘lim hozir faol emas.");
    }

    const text = message.text?.trim() || "";
    if (/^\/link(?:@\w+)? [a-f0-9]{24}$/i.test(text)) {
      const linked = await linkCleaner(text.split(" ")[1].toLowerCase(), chat);
      return send(chat, linked ? "Farrosh akkaunti bog‘landi." : "Kod yaroqsiz yoki akkaunt allaqachon bog‘langan.", menu);
    }
    return send(chat, "Bot farroshlar uchun ishlaydi. Akkauntni bog‘lash uchun direktor bergan kodni /link KOD shaklida yuboring.", menu);
  }

  let notifying = false;
  async function deliverCleaningTasks() {
    if (stopped || notifying) return;
    notifying = true;
    try { await notifyPending(send); }
    catch { console.error("Tozalash vazifalarini olishda xato"); }
    finally { notifying = false; }
  }
  const cleaningTimer = setInterval(deliverCleaningTasks, 15000);
  deliverCleaningTasks();

  (async () => {
    let offsetId = 0;
    while (!stopped) {
      try {
        const updates = await api("getUpdates", { offset: offsetId, timeout: 25, allowed_updates: ["message", "callback_query"] });
        for (const update of updates) {
          try { await handle(update); }
          catch { console.error("Telegram xabarini qayta ishlashda xato"); }
          offsetId = update.update_id + 1;
        }
      } catch {
        if (stopped) break;
        console.error("Telegram bilan aloqa xatosi; qayta ulanmoqda");
        await new Promise(resolve => setTimeout(resolve, 5000));
      }
    }
  })();

  return () => { stopped = true; clearInterval(cleaningTimer); controller.abort(); };
}

module.exports = { startBot };
