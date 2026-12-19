const crypto = require("node:crypto");
const mongoose = require("mongoose");
const Admin = require("../model/adminModel");
const Room = require("../model/roomModel");
const RoomStory = require("../model/roomStoryModel");

const hash = code => crypto.createHash("sha256").update(code).digest("hex");

async function issueLink(req, res) {
  if (req.admin?.role !== "director") return res.status(403).json({ message: "Ruxsat yo‘q" });
  if (!mongoose.isValidObjectId(req.params.id)) return res.status(400).json({ message: "ID noto‘g‘ri" });
  const code = crypto.randomBytes(12).toString("hex");
  const expires = new Date(Date.now() + 15 * 60000);
  const admin = await Admin.findOneAndUpdate(
    { _id: req.params.id, role: "cleaner" },
    { telegramLinkHash: hash(code), telegramLinkExpires: expires },
    { new: true }
  );
  if (!admin) return res.status(404).json({ message: "Farrosh topilmadi" });
  return res.json({ code, expires });
}

async function linkCleaner(code, chatId) {
  const existing = await Admin.findOne({ telegramChatId: String(chatId), role: "cleaner" }).select("_id");
  if (existing) return false;
  const admin = await Admin.findOneAndUpdate(
    { role: "cleaner", telegramLinkHash: hash(code), telegramLinkExpires: { $gt: new Date() } },
    { $set: { telegramChatId: String(chatId) }, $unset: { telegramLinkHash: 1, telegramLinkExpires: 1 } },
    { new: true }
  );
  if (admin) {
    const rooms = await Room.find({ cleaner: admin._id }).select("_id").lean();
    await RoomStory.updateMany(
      { roomId: { $in: rooms.map(room => room._id) }, cleaningState: "pending" },
      { $unset: { cleaningNotifiedTo: 1 } }
    );
  }
  return !!admin;
}

async function completeCleaning(storyId, chatId) {
  if (!mongoose.isValidObjectId(storyId)) return false;
  const cleaner = await Admin.findOne({ role: "cleaner", telegramChatId: String(chatId) }).select("_id");
  if (!cleaner) return false;
  const session = await mongoose.startSession();
  try {
    let done = false;
    await session.withTransaction(async () => {
      done = false;
      const story = await RoomStory.findOne({ _id: storyId, cleaningState: "pending", active: false }).session(session);
      if (!story?.bedId) return;
      const room = await Room.findOne({ _id: story.roomId, cleaner: cleaner._id }).session(session);
      const bed = room?.beds.id(story.bedId);
      if (!bed || bed.status !== "toza emas" || String(bed.roomStoryId) !== String(story._id)) return;
      bed.status = "toza";
      bed.roomStoryId = undefined;
      room.isCleaned = !room.beds.some(b => b.status === "toza emas");
      await room.save({ session });
      story.cleaningState = "done";
      story.cleanedAt = new Date();
      story.cleanedBy = cleaner._id;
      await story.save({ session });
      done = true;
    });
    return done;
  } finally {
    await session.endSession();
  }
}

async function listCleaningTasks(chatId) {
  const cleaner = await Admin.findOne({ role: "cleaner", telegramChatId: String(chatId) }).select("_id");
  if (!cleaner) return null;
  const rooms = await Room.find({ cleaner: cleaner._id }).select("roomNumber beds").sort({ roomNumber: 1 }).lean();
  const stories = await RoomStory.find({
    roomId: { $in: rooms.map(room => room._id) },
    cleaningState: "pending",
    active: false,
  }).select("_id roomId bedId").lean();
  const tasks = [];
  for (const room of rooms) {
    for (const story of stories.filter(item => String(item.roomId) === String(room._id))) {
      const index = room.beds.findIndex(bed => String(bed._id) === String(story.bedId) &&
        bed.status === "toza emas" && String(bed.roomStoryId) === String(story._id));
      if (index >= 0) tasks.push({ id: story._id, roomNumber: room.roomNumber, bedNumber: index + 1 });
    }
  }
  // Eski yozuvlarda RoomStory bog‘lanishi bo‘lmagan qizil joylar ham ko‘rsatiladi.
  for (const room of rooms) {
    room.beds.forEach((bed, index) => {
      if (bed.status === "toza emas" && !bed.roomStoryId) {
        tasks.push({ roomId: room._id, bedId: bed._id, roomNumber: room.roomNumber, bedNumber: index + 1 });
      }
    });
  }
  return tasks;
}

async function completeLegacyCleaning(roomId, bedId, chatId) {
  if (!mongoose.isValidObjectId(roomId) || !mongoose.isValidObjectId(bedId)) return false;
  const cleaner = await Admin.findOne({ role: "cleaner", telegramChatId: String(chatId) }).select("_id");
  if (!cleaner) return false;
  const session = await mongoose.startSession();
  try {
    let done = false;
    await session.withTransaction(async () => {
      done = false;
      const room = await Room.findOne({ _id: roomId, cleaner: cleaner._id }).session(session);
      const bed = room?.beds.id(bedId);
      if (!bed || bed.status !== "toza emas" || bed.roomStoryId) return;
      bed.status = "toza";
      room.isCleaned = !room.beds.some(item => item.status === "toza emas");
      await room.save({ session });
      done = true;
    });
    return done;
  } finally {
    await session.endSession();
  }
}

async function notifyPending(send) {
  const stories = await RoomStory.find({ cleaningState: "pending" }).select("_id roomId bedId cleaningNotifiedTo");
  for (const story of stories) {
    try {
      const room = await Room.findById(story.roomId).select("roomNumber cleaner beds");
      const bedIndex = room?.beds.findIndex(b => String(b._id) === String(story.bedId) &&
        b.status === "toza emas" && String(b.roomStoryId) === String(story._id));
      if (!room?.cleaner || bedIndex < 0) continue;
      const cleaner = await Admin.findOne({ _id: room.cleaner, role: "cleaner" }).select("+telegramChatId");
      if (!cleaner?.telegramChatId || story.cleaningNotifiedTo === String(cleaner._id)) continue;
      await send(cleaner.telegramChatId,
        "Xona " + room.roomNumber + ", joy " + (bedIndex + 1) + " tozalashni kutmoqda.",
        { reply_markup: { inline_keyboard: [[{ text: "Tozalandi", callback_data: "clean:" + story._id }]] } });
      await RoomStory.updateOne({ _id: story._id, cleaningState: "pending" }, { cleaningNotifiedTo: String(cleaner._id) });
    } catch {
      console.error("Tozalash xabarini yuborib bo‘lmadi");
    }
  }
}

module.exports = { issueLink, linkCleaner, completeCleaning, completeLegacyCleaning, listCleaningTasks, notifyPending };
