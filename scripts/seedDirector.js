require("dotenv").config();
const mongoose = require("mongoose");
const bcrypt = require("bcrypt");
const Admin = require("../model/adminModel");

async function main() {
  const { SEED_LOGIN, SEED_PASSWORD, SEED_PHONE, MONGO_URI } = process.env;
  if (!SEED_LOGIN || !SEED_PASSWORD || !SEED_PHONE || !MONGO_URI) {
    throw new Error("SEED_LOGIN, SEED_PASSWORD, SEED_PHONE va MONGO_URI kerak");
  }
  if (SEED_PASSWORD.length < 12) throw new Error("Parol kamida 12 belgi bo‘lsin");
  await mongoose.connect(MONGO_URI);
  const existing = await Admin.findOne({ login: SEED_LOGIN });
  if (existing) {
    console.log("Bu login mavjud; yangi akkaunt yaratilmaydi");
    return;
  }
  await Admin.create({
    firstName: process.env.SEED_FIRST_NAME || "Local",
    lastName: process.env.SEED_LAST_NAME || "Director",
    address: "Local",
    login: SEED_LOGIN,
    password: await bcrypt.hash(SEED_PASSWORD, 12),
    phone: SEED_PHONE,
    role: "director",
    permissions: ["all"],
  });
  console.log("Direktor yaratildi");
}

main().catch((err) => {
  console.error(err.message);
  process.exitCode = 1;
}).finally(() => mongoose.disconnect());
