require("dotenv").config({ path: require("node:path").join(__dirname, ".env") });
const express = require("express");
const connectDB = require("./config/dbConfig"); // yoki ./utils/connect
const cors = require("cors");
const PORT = process.env.PORT || 8040;
const notfound = require("./middleware/notfound.middleware");
const router = require("./routes/router");
const authMiddleware = require("./middleware/AuthMiddleware");
const authorize = require("./middleware/authorize");
const { createServer } = require("node:http");
const path = require("node:path");
const fs = require("node:fs");
const corsOrigins = require("./config/corsOrigins");

const soket = require("./socket");

const AttendanceController = require("./controller/attendanceController");

const app = express();
fs.mkdirSync(path.join(__dirname, "uploads"), { recursive: true });
const server = createServer(app);
const io = require("./middleware/socket.header")(server);

app.use(express.urlencoded({ extended: true }));
app.use(express.json({ limit: "2mb" }));

// CORS sozlamalari
const corsOptions = {
  origin: corsOrigins,
  methods: ["GET", "POST", "PUT", "DELETE", "PATCH"],
  credentials: true,
};
app.use(cors(corsOptions));


// Socket.IO sozlamalari
app.set("socket", io);
soket.connect(io);

app.use("/uploads", authMiddleware, express.static(path.join(__dirname, "uploads")));
app.use("/check-in/:idCardNumber", AttendanceController.checkIn);
app.use("/api", authMiddleware, authorize, (req, res, next) => {
  if (req.method !== "GET" && req.path !== "/admin/login") {
    res.on("finish", () => {
      if (res.statusCode >= 200 && res.statusCode < 300) {
        io.emit("data_changed", { method: req.method, path: req.path });
      }
    });
  }
  next();
}, router);
app.get("/", (req, res) => res.send("Salom dunyo")); // Bosh sahifa
app.use(notfound); // 404 middleware

// Serverni ishga tushirish
connectDB().then(() => {
  server.listen(PORT, () => {
    console.log(`http://localhost:${PORT}`);
    const stopBot = require("./bot").startBot(io);
    server.once("close", stopBot);
  });
}).catch(() => {
  process.exitCode = 1;
});
