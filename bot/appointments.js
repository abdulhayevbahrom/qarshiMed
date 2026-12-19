const Admin = require("../model/adminModel");
const Patient = require("../model/patientModel");
const Story = require("../model/storyModel");

async function listDoctors() {
  return Admin.find({ role: "doctor" })
    .select("_id firstName lastName specialization")
    .sort({ lastName: 1, firstName: 1 }).lean();
}

async function getDoctor(id) {
  return Admin.findOne({ _id: id, role: "doctor" })
    .select("_id firstName lastName specialization servicesId")
    .populate({ path: "servicesId", select: "services", model: require("../model/servicesModel") })
    .lean();
}

async function createAppointment({ doctorId, firstname, lastname, phone, year, gender, date }) {
  const doctor = await Admin.findOne({ _id: doctorId, role: "doctor" }).select("_id");
  if (!doctor) throw new Error("Doctor unavailable");

  // date is a calendar date in Uzbekistan.
  const scheduledAt = new Date(date + "T00:00:00+05:00");
  const session = await Patient.startSession();
  try {
    let story;
    await session.withTransaction(async () => {
      const variants = phone.length === 9
        ? [phone, "998" + phone, "+998" + phone]
        : [phone, "+" + phone];
      let patient = await Patient.findOne({ phone: { $in: variants } }).session(session);
      if (!patient) {
        [patient] = await Patient.create([{ firstname, lastname, phone, year, gender }], { session });
      }
      [story] = await Story.create([{
        patientId: patient._id,
        doctorId: doctor._id,
        scheduledAt,
        source: "telegram",
        status: "unconfirmed",
        payment_status: false,
      }], { session });
    });
    return story;
  } finally {
    await session.endSession();
  }
}

module.exports = { listDoctors, getDoctor, createAppointment };
