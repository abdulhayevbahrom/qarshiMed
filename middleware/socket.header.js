const { Server } = require("socket.io");
const jwt = require("jsonwebtoken");
const Admin = require("../model/adminModel");
const corsOrigins = require("../config/corsOrigins");
const io = (server) => {
  const socketServer = new Server(server, {
    cors: { origin: corsOrigins },
    methods: ["GET", "POST", "PUT", "DELETE", "PATCH"],
    credentials: true,
  });
  socketServer.use(async (socket, next) => {
    try {
      const token = socket.handshake.auth?.token;
      const payload = jwt.verify(token, process.env.JWT_SECRET_KEY);
      const admin = await Admin.findById(payload.id).select("_id");
      if (!admin) return next(new Error("Ruxsat yo‘q"));
      next();
    } catch {
      next(new Error("Ruxsat yo‘q"));
    }
  });
  return socketServer;
};

module.exports = io;
