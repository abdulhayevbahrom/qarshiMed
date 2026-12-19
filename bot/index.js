const { listDoctors, getDoctor, createAppointment } = require("./appointments");
const ClinicInfo = require("../model/clinicInfo");

const DAY = 86400000;
const sessions = new Map();
const offset = 5 * 3600000;
const localDay = (time = Date.now()) => new Date(time + offset).toISOString().slice(0, 10);
const displayDay = (date) => date.split("-").reverse().join(".");
const inline = (rows) => ({ reply_markup: { inline_keyboard: rows } });
const menu = inline([[{ text: "Klinika haqida", callback_data: "info" },
  { text: "Bizning doktorlar", callback_data: "doctors" }]]);
const removeKeyboard = { reply_markup: { remove_keyboard: true } };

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

  async function handle(update) {
    const cb = update.callback_query;
    const msg = cb ? cb.message : update.message;
    const user = cb ? cb.from : msg?.from;
    if (!msg || !user || msg.chat.type !== "private") return;
    const chat = msg.chat.id;
    const key = String(chat) + ":" + user.id;
    let state = sessions.get(key);
    if (state && Date.now() - state.updated > 30 * 60000) {
      sessions.delete(key);
      state = null;
    }
    if (cb) {
      await api("answerCallbackQuery", { callback_query_id: cb.id });
      const action = cb.data || "";
      if (action === "info") {
        const clinic = await ClinicInfo.findOne().lean();
        return send(chat, clinic ? [clinic.clinicName, clinic.address, clinic.phone].filter(Boolean).join("\n") : "Klinika ma’lumotlari hozircha kiritilmagan.");
      }
      if (action === "doctors") {
        sessions.delete(key);
        const doctors = await listDoctors();
        return send(chat, doctors.length ? "Mutaxassisni tanlang:" : "Hozircha doktorlar mavjud emas.",
          inline(doctors.map(d => [{ text: [d.specialization, d.firstName, d.lastName].filter(Boolean).join(" "), callback_data: "doc:" + d._id }])));
      }
      if (/^doc:[a-f0-9]{24}$/.test(action)) {
        const doctor = await getDoctor(action.slice(4));
        if (!doctor) return send(chat, "Doktor topilmadi.");
        const services = (doctor.servicesId?.services || []).map(s => s.name + ": " + s.price + " so‘m");
        const clinic = await ClinicInfo.findOne().lean();
        const schedule = clinic?.work_schedule;
        const details = [
          [doctor.firstName, doctor.lastName, doctor.specialization].filter(Boolean).join(" "),
          ...services,
          clinic?.address,
          schedule && ("Ish vaqti: " + schedule.start_time + " – " + schedule.end_time),
          "Qabulga yozilasizmi?"
        ].filter(Boolean).join("\n");
        return send(chat, details, inline([[{ text: "Qabulga yozilish", callback_data: "book:" + doctor._id }]]));
      }
      if (/^book:[a-f0-9]{24}$/.test(action)) {
        sessions.set(key, { step: "phone", doctorId: action.slice(5), updated: Date.now() });
        return send(chat, "Telefon raqamingizni yuboring:", {
          reply_markup: { keyboard: [[{ text: "Telefon raqamini yuborish", request_contact: true }]], resize_keyboard: true, one_time_keyboard: true },
        });
      }
      if (!state) return send(chat, "Qaytadan /start ni bosing.");
      if (state.step === "gender" && ["gender:Erkak", "gender:Ayol"].includes(action)) {
        state.gender = action.slice(7); state.step = "year"; state.updated = Date.now();
        return send(chat, "Tug‘ilgan yilingizni kiriting (masalan, 1990):");
      }
      if (state.step === "date" && /^date:\d{4}-\d{2}-\d{2}$/.test(action)) {
        const date = action.slice(5);
        if (!state.dates.includes(date) || date < localDay()) return send(chat, "Sanani qaytadan tanlang.");
        state.date = date; state.step = "confirm"; state.updated = Date.now();
        return send(chat, state.firstname + " " + state.lastname + "\n" + displayDay(date) + "\nYozilishni tasdiqlaysizmi?",
          inline([[{ text: "Ha", callback_data: "confirm" }, { text: "Bekor qilish", callback_data: "cancel" }]]));
      }
      if (action === "cancel") {
        sessions.delete(key);
        return send(chat, "Yozilish bekor qilindi.", removeKeyboard);
      }
      if (action === "confirm" && state.step === "confirm") {
        if (state.date < localDay()) { sessions.delete(key); return send(chat, "Sana o‘tib ketgan. /start ni bosing."); }
        state.step = "saving";
        try {
          const story = await createAppointment(state);
          sessions.delete(key);
          io.emit("new_story", story);
          io.emit("data_changed", { method: "POST", path: "/story/telegram" });
          return send(chat, "Arizangiz saqlandi. Klinika tasdiqlashini kuting.\n" + displayDay(state.date), removeKeyboard);
        } catch (err) {
          sessions.delete(key);
          console.error("Telegram appointment saqlanmadi");
          return send(chat, "Ariza saqlanmadi. /start orqali qayta urinib ko‘ring.", removeKeyboard);
        }
      }
      return;
    }
    const text = msg.text?.trim();
    if (text === "/start" || text === "/cancel") {
      sessions.delete(key);
      return send(chat, text === "/start" ? "Salom! Kerakli bo‘limni tanlang." : "Yozilish bekor qilindi.", text === "/start" ? menu : removeKeyboard);
    }
    if (!state) return send(chat, "Bo‘limni tanlang:", menu);
    state.updated = Date.now();
    if (state.step === "phone") {
      if (msg.contact && msg.contact.user_id !== user.id) return send(chat, "O‘zingizning telefon raqamingizni yuboring.");
      const phone = (msg.contact?.phone_number || text || "").replace(/[\s()-]/g, "");
      if (!/^\+?\d{9,15}$/.test(phone)) return send(chat, "Telefon raqamini to‘g‘ri kiriting.");
      const digits = phone.replace(/^\+/, "");
      state.phone = digits.length === 12 && digits.startsWith("998") ? digits.slice(3) : digits;
      state.step = "firstname";
      return send(chat, "Ismingizni yozing:", removeKeyboard);
    }
    if (state.step === "firstname" || state.step === "lastname") {
      if (!text || text.length > 100 || text.startsWith("/")) return send(chat, "Ism yoki familiyani yozing.");
      state[state.step] = text;
      if (state.step === "firstname") { state.step = "lastname"; return send(chat, "Familyangizni yozing:"); }
      state.step = "gender";
      return send(chat, "Jinsingizni tanlang:", inline([[{ text: "Erkak", callback_data: "gender:Erkak" }, { text: "Ayol", callback_data: "gender:Ayol" }]]));
    }
    if (state.step === "year") {
      const year = Number(text);
      if (!/^\d{4}$/.test(text || "") || year < 1900 || year > Number(localDay().slice(0, 4)))
        return send(chat, "Tug‘ilgan yilni 4 raqam bilan kiriting.");
      state.year = text; state.step = "date";
      const today = new Date(localDay() + "T00:00:00+05:00").getTime();
      state.dates = Array.from({ length: 7 }, (_, i) => today + i * DAY)
        .filter(t => new Date(t + offset).getUTCDay() !== 0).map(localDay);
      return send(chat, "Qabul kunini tanlang:", inline(state.dates.map(d => [{ text: displayDay(d), callback_data: "date:" + d }])));
    }
  }

  // Process updates in order so a user's next answer cannot overtake the previous one.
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
        for (const [key, state] of sessions) if (Date.now() - state.updated > 30 * 60000) sessions.delete(key);
      } catch {
        if (stopped) break;
        console.error("Telegram bilan aloqa xatosi; qayta ulanmoqda");
        await new Promise(resolve => setTimeout(resolve, 5000));
      }
    }
  })();
  return () => { stopped = true; controller.abort(); sessions.clear(); };
}

module.exports = { startBot };
