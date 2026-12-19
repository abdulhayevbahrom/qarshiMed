const Room = require("../model/roomModel");
const response = require("../utils/response");
const RoomStory = require("../model/roomStoryModel");
const moment = require("moment");
const Expense = require("../model/expenseModel");
const mongoose = require("mongoose");

class RoomController {
  async createRoom(req, res) {
    try {
      const { roomNumber, usersNumber } = req.body;

      // Tekshiruv: xona raqami band bo'lmasligi kerak
      const exist_room = await Room.findOne({ roomNumber });
      if (exist_room) {
        return response.error(res, "Xona raqami band");
      }

      // Har bir bemor uchun joy holatini boshlang'ich tarzda 'bo'sh' qilib kiritamiz
      const beds = [];
      for (let i = 0; i < usersNumber; i++) {
        beds.push({ status: "bo'sh", comment: "" });
      }

      // Xona obyektini yaratamiz
      const room = await Room.create({
        ...req.body,
        beds,
      });

      if (!room) return response.notFound(res, "Xona yaratilmadi");
      return response.success(res, "Xona yaratildi", room);
    } catch (err) {
      return response.serverError(res, err.message, err);
    }
  }

  // Barcha xonalarni olish
  async getRooms(req, res) {
    try {
      const rooms = await Room.find()
        .populate("cleaner")
        .populate("nurse")
        .populate("doctorId")
        .populate({
          path: "capacity",
          populate: [{ path: "patientId" }, { path: "doctorId" }],
        });
      return response.success(res, "Xonalar ro'yxati", rooms);
    } catch (err) {
      return response.serverError(res, err.message, err);
    }
  }

  // Xonani ID bo'yicha olish
  async getRoomById(req, res) {
    try {
      if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
        return response.error(res, "Xona _id si noto'g'ri yuborildi");
      }

      const room = await Room.findById(req.params.id).populate({
        path: "capacity",
        populate: [
          { path: "patientId", model: "patients" },
          { path: "roomId", model: "Room" },
          { path: "doctorId", model: "Admins" },
          // { path: "choosedRoomServices", model: "ChoosedRoomServices", },
          {
            path: "choosedRoomServices",
            model: "ChoosedRoomServices",
            populate: {
              path: "services.serviceId",
              model: "RoomServices", // Adjust model name if different
            },
          },
          {
            path: "storiesId",
            model: "stories",
            // SHART: Agar storiesId mavjud bo‘lsa, chuqur populate qil
            populate: {
              path: "retsept.prescription.doseTracking.workerId",
              model: "Admins",
            },
          },
        ],
      });

      if (!room) {
        return response.notFound(res, "Xona topilmadi");
      }

      return response.success(res, "Xona topildi", room);
    } catch (err) {
      console.error("Error in getRoomById:", err);
      return response.serverError(res, err.message, err);
    }
  }

  // Xonani yangilash
  async updateRoom(req, res) {
    try {
      const room = await Room.findByIdAndUpdate(req.params.id, req.body, {
        new: true,
      });
      if (!room) return response.error(res, "Xona yangilanmadi");
      return response.success(res, "Xona yangilandi", room);
    } catch (err) {
      return response.serverError(res, err.message, err);
    }
  }

  async updateRoomCleanStatus(req, res) {
    try {
      const { id } = req.params;
      const { isCleaned } = req.body;

      // Validate input
      if (typeof isCleaned !== "boolean") {
        return res.status(400).json({
          success: false,
          message: "isCleaned must be a boolean value",
        });
      }

      const session = await mongoose.startSession();
      let updatedRoom;
      try {
        await session.withTransaction(async () => {
          updatedRoom = await Room.findById(id).session(session);
          if (!updatedRoom) return;
          updatedRoom.isCleaned = isCleaned;
          if (isCleaned) {
            const ids = [];
            for (const bed of updatedRoom.beds) {
              if (bed.status !== "toza emas") continue;
              if (bed.roomStoryId) ids.push(bed.roomStoryId);
              bed.status = "toza";
              bed.roomStoryId = undefined;
            }
            if (ids.length) await RoomStory.updateMany(
              { _id: { $in: ids }, cleaningState: "pending" },
              { cleaningState: "done", cleanedAt: new Date(), cleanedBy: req.admin?._id },
              { session }
            );
          }
          await updatedRoom.save({ session });
        });
      } finally {
        await session.endSession();
      }
      if (!updatedRoom) return res.status(404).json({ success: false, message: "Room not found" });
      return res.status(200).json({ success: true, message: "Room clean status updated successfully", data: updatedRoom });
    } catch (error) {
      return res.status(500).json({
        success: false,
        message: "Server error",
        error: error.message,
      });
    }
  }
  // Xonani o'chirish
  async deleteRoom(req, res) {
    try {
      const room = await Room.findByIdAndDelete(req.params.id);
      if (!room) return response.notFound(res, "Xona topilmadi");
      return response.success(res, "Xona o'chirildi", room);
    } catch (err) {
      return response.serverError(res, err.message, err);
    }
  }

  //   closeRoom change !closeRoom
  async closeRoom(req, res) {
    try {
      const room = await Room.findById(req.params.id);
      if (!room) return response.notFound(res, "Xona topilmadi");

      room.closeRoom = !room.closeRoom;
      await room.save();

      return response.success(res, "Xona yangilandi", room);
    } catch (err) {
      return response.serverError(res, err.message, err);
    }
  }

  async addPatientToRoom(req, res) {
    const session = await mongoose.startSession();
    session.startTransaction();
    try {
      const { patientId, treatingDays, doctorId, storiesId } = req.body;
      if (!patientId) {
        await session.abortTransaction();
        session.endSession();
        return response.error(res, "Bemor _id si kiritilmagan");
      }
      if (!treatingDays || treatingDays < 1) {
        await session.abortTransaction();
        session.endSession();
        return response.error(res, "Davolanish kunini belgilang");
      }
      if (!mongoose.Types.ObjectId.isValid(patientId)) {
        await session.abortTransaction();
        session.endSession();
        return response.error(res, "Bemor _id si noto'g'ri yuborildi");
      }

      // Check if patient, room, and doctor exist
      const patient = await mongoose
        .model("patients")
        .findById(patientId)
        .session(session);
      const room = await Room.findById(req.params.id).session(session);
      const doctor = doctorId
        ? await mongoose.model("Admins").findById(doctorId).session(session)
        : null;

      if (!patient) {
        await session.abortTransaction();
        session.endSession();
        return response.error(res, "Bemor topilmadi");
      }
      if (!room) {
        await session.abortTransaction();
        session.endSession();
        return response.error(res, "Xona topilmadi");
      }
      if (doctorId && !doctor) {
        await session.abortTransaction();
        session.endSession();
        return response.error(res, "Doktor topilmadi");
      }

      // Bir bemor bir vaqtning o'zida faqat bitta faol xonada bo'lishi mumkin.
      const existingRoomStory = await RoomStory.findOne({
        patientId,
        active: true,
      }).session(session);
      if (existingRoomStory) {
        await session.abortTransaction();
        session.endSession();
        return response.error(
          res,
          "Bu bemor allaqachon faol xonaga joylashtirilgan"
        );
      }

      // Check room capacity
      if (room.capacity.length >= room.usersNumber) {
        await session.abortTransaction();
        session.endSession();
        return response.error(res, "Xonada bo'sh joy yo'q");
      }

      const emptyBedIndex = room.beds.findIndex(
        (bed) => bed.status === "bo'sh" || bed.status === "toza"
      );
      if (emptyBedIndex === -1) {
        await session.abortTransaction();
        session.endSession();
        return response.error(res, "Xonada bo'sh karavot yo'q");
      }

      // Create paidDays array
      const paidDays = [];
      const today = moment();
      for (let i = 0; i < treatingDays; i++) {
        paidDays.push({
          day: i + 1,
          date: today.clone().add(i, "days").format("DD.MM.YYYY"),
          price: 0,
          isPaid: false,
        });
      }

      // Create RoomStory
      const [roomStory] = await RoomStory.create(
        [
          {
            patientId,
            bedId: room.beds[emptyBedIndex]._id,
            roomId: room._id,
            doctorId,
            startDay: today.format("DD.MM.YYYY HH:mm"),
            paidDays,
            payments: [],
            active: true,
            storiesId,
          },
        ],
        { session }
      );

      // Add roomStory._id to room capacity
      room.capacity.push(roomStory._id);

      // Joyni band qilish
      room.beds[emptyBedIndex].status = "band";
      room.beds[emptyBedIndex].roomStoryId = roomStory._id;

      await room.save({ session });

      // Populate the RoomStory
      const populatedRoomStory = await RoomStory.findById(roomStory._id)
        .populate("patientId")
        .populate("roomId")
        .populate("doctorId")
        .session(session);

      if (!populatedRoomStory.patientId || !populatedRoomStory.roomId) {
        console.error("Population failed:", {
          patientId: populatedRoomStory.patientId,
          roomId: populatedRoomStory.roomId,
          doctorId: populatedRoomStory.doctorId,
        });
      }

      await session.commitTransaction();
      session.endSession();

      return response.success(res, "Bemor xonaga biriktirildi", {
        room,
        roomStory: populatedRoomStory,
      });
    } catch (err) {
      await session.abortTransaction();
      session.endSession();
      console.error("Error in addPatientToRoom:", err);
      return response.serverError(res, err.message, err);
    }
  }

  // Get Room Stories
  async getRoomStories(req, res) {
    try {
      let filter = {};
      if (req.query.roomId) {
        if (!mongoose.Types.ObjectId.isValid(req.query.roomId)) {
          return response.error(res, "Xona _id si noto'g'ri yuborildi");
        }
        filter.roomId = req.query.roomId;
      }

      const stories = await RoomStory.find(filter)
        .populate({ path: "patientId", model: "patients" })
        .populate({ path: "roomId", model: "Room" })
        .populate({ path: "doctorId", model: "Admins" })
        .populate({ path: "storiesId", model: "stories" })
        .sort({ createdAt: -1 });

      return response.success(res, "Room storylar ro'yxati", stories);
    } catch (err) {
      console.error("Error in getRoomStories:", err);
      return response.serverError(res, err.message, err);
    }
  }

  async removePatientFromRoom(req, res) {
    const session = await mongoose.startSession();
    session.startTransaction();
    try {
      const { patientId } = req.body;
      const { id: roomId } = req.params;

      if (!mongoose.Types.ObjectId.isValid(patientId)) {
        await session.abortTransaction();
        session.endSession();
        return response.error(res, "Bemor ID noto‘g‘ri");
      }

      const room = await Room.findById(roomId).session(session);

      if (!room) {
        await session.abortTransaction();
        session.endSession();
        return response.notFound(res, "Xona topilmadi");
      }

      if (!room.capacity.includes(patientId)) {
        await session.abortTransaction();
        session.endSession();
        return response.error(res, "Bemor ushbu xonada emas");
      }

      // RoomStory ni topamiz va yangilaymiz
      const activeStory = await RoomStory.findOne({
        roomId,
        _id: patientId,
        active: true,
      }).session(session);

      if (!activeStory) {
        await session.abortTransaction();
        session.endSession();
        return response.error(res, "Faol RoomStory topilmadi");
      }

      activeStory.active = false;
      activeStory.endDay = require("moment")().format("DD.MM.YYYY HH:mm");
      // Bemorni xonadan o‘chiramiz
      room.capacity = room.capacity.filter((id) => id.toString() !== patientId);

      // Yangi yozuvlarda joy ID orqali aniqlanadi. Eski yozuvlar uchun
      // biriktirilmagan band joydan foydalaniladi.
      let bedToUpdate = room.beds.find(bed => String(bed._id) === String(activeStory.bedId));
      if (!bedToUpdate) {
        bedToUpdate = room.beds.find(bed => String(bed.roomStoryId) === String(activeStory._id))
          || room.beds.find(bed => bed.status === "band" && !bed.roomStoryId);
      }
      if (!bedToUpdate || bedToUpdate.status !== "band") {
        throw new Error("Bemorning band joyi topilmadi");
      }
      bedToUpdate.status = "toza emas";
      bedToUpdate.roomStoryId = activeStory._id;
      activeStory.bedId = bedToUpdate._id;
      activeStory.cleaningState = "pending";
      await activeStory.save({ session });
      room.isCleaned = false;

      await room.save({ session });

      await session.commitTransaction();
      session.endSession();

      return response.success(res, "Bemor xonadan chiqarildi", {
        room,
        updatedStory: activeStory,
      });
    } catch (err) {
      await session.abortTransaction();
      session.endSession();
      return response.serverError(res, err.message, err);
    }
  }

  async payForRoom(req, res) {
    const session = await mongoose.startSession();
    session.startTransaction();
    try {
      const { roomStoryId, amount, paymentType } = req.body;
      if (!roomStoryId || !amount)
        return response.error(res, "Bemor ID va to'lov summasi kerak");

      const roomStory = await RoomStory.findOne({
        _id: roomStoryId,
        active: true,
      }).session(session);

      if (!roomStory) return response.notFound(res, "Faol RoomStory topilmadi");

      const room = await Room.findById(roomStory.roomId).session(session);
      if (!room) return response.notFound(res, "Xona topilmadi");

      let remainingAmount = amount;
      const pricePerDay = room.pricePerDay;

      // paidDaysni loop qilib to'lovni taqsimlash (to'liq va qisman to'lovlarni hisobga oladi)
      for (let day of roomStory.paidDays) {
        if (day.isPaid) continue;

        // Qolgan to'lovni hisobga olamiz
        let unpaid = pricePerDay - (day.price || 0);

        if (unpaid <= 0) {
          day.isPaid = true;
          continue;
        }

        if (remainingAmount >= unpaid) {
          day.price = (day.price || 0) + unpaid;
          day.isPaid = true;
          remainingAmount -= unpaid;
        } else if (remainingAmount > 0) {
          day.price = (day.price || 0) + remainingAmount;
          day.isPaid = false;
          remainingAmount = 0;
          break;
        } else {
          break;
        }
      }

      // payments massiviga to'lovni qo‘shish
      roomStory.payments.push({
        amount,
        paymentType,
        date: new Date(),
      });

      await roomStory.save({ session });

      await Expense.create(
        [
          {
            name: "Xona to'lovi",
            amount,
            type: "kirim",
            category: "Xona to'lovi",
            paymentType,
            description: "Xona to'lovi relevantId ni room storydan olinadi",
            relevantId: roomStory._id,
          },
        ],
        { session }
      );

      await session.commitTransaction();
      session.endSession();

      return response.success(res, "To'lov amalga oshirildi", roomStory);
    } catch (err) {
      await session.abortTransaction();
      session.endSession();
      return response.serverError(res, err.message, err);
    }
  }
  // Davolanish kunini oshirish yoki kamaytirish (inc/dec)

  async changeTreatingDays(req, res) {
    const session = await mongoose.startSession();
    session.startTransaction();
    try {
      const { roomStoryId, days, action } = req.body;
      if (
        !roomStoryId ||
        !days ||
        days < 1 ||
        !["inc", "dec"].includes(action)
      ) {
        await session.abortTransaction();
        session.endSession();
        return response.error(
          res,
          "roomStoryId, days va action (inc/dec) to'g'ri yuborilishi kerak"
        );
      }

      const roomStory = await RoomStory.findById(roomStoryId).session(session);
      if (!roomStory) {
        await session.abortTransaction();
        session.endSession();
        return response.error(res, "RoomStory topilmadi");
      }

      if (action === "inc") {
        // paidDays massivining oxirgi kunini aniqlash
        let lastDay = 0;
        let lastDate = moment();
        if (roomStory.paidDays.length > 0) {
          lastDay = roomStory.paidDays[roomStory.paidDays.length - 1].day;
          lastDate = moment(
            roomStory.paidDays[roomStory.paidDays.length - 1].date,
            "DD.MM.YYYY"
          );
        } else if (roomStory.startDay) {
          lastDate = moment(roomStory.startDay, "DD.MM.YYYY HH:mm");
        }
        // Yangi kunlarni qo'shish
        for (let i = 1; i <= days; i++) {
          roomStory.paidDays.push({
            day: lastDay + i,
            date: lastDate.clone().add(i, "days").format("DD.MM.YYYY"),
            price: 0,
            isPaid: false,
          });
        }
        roomStory.active = true;
        roomStory.endDay =
          roomStory.paidDays[roomStory.paidDays.length - 1].date;
      } else if (action === "dec") {
        // paidDays massivining oxiridan days ta kunni olib tashlash
        if (roomStory.paidDays.length > days) {
          roomStory.paidDays = roomStory.paidDays.slice(
            0,
            roomStory.paidDays.length - days
          );
        } else {
          roomStory.paidDays = [];
        }
        // endDay ni oxirgi kun sanasiga o‘zgartirish
        if (roomStory.paidDays.length > 0) {
          roomStory.endDay =
            roomStory.paidDays[roomStory.paidDays.length - 1].date;
        } else {
          roomStory.endDay = moment().format("DD.MM.YYYY");
        }
        // Agar paidDays bo'sh bo'lsa, active false qilinadi
        if (roomStory.paidDays.length === 0) roomStory.active = false;
      }

      await roomStory.save({ session });
      await session.commitTransaction();
      session.endSession();

      return response.success(res, "Davolanish kunlari yangilandi", roomStory);
    } catch (err) {
      await session.abortTransaction();
      session.endSession();
      return response.serverError(res, err.message, err);
    }
  }

  async getRoomStoriesforDoctor(req, res) {
    try {
      let data = await RoomStory.find()
        .populate("patientId")
        .populate("roomId")
        .populate("doctorId")
        .populate("payments.paymentType")
        .populate("storiesId");

      if (data.length === 0) {
        return response.success(res, "Bemorlar mavjud emas", data);
      }

      return response.success(res, "Bemorlar mavjud", data);
    } catch (err) {
      return response.serverError(res, err.message, err);
    }
  }
}

module.exports = new RoomController();
