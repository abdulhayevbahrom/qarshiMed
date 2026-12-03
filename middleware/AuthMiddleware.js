const response = require("../utils/response");
const jwt = require("jsonwebtoken");
const Admin = require("../model/adminModel");

const authMiddleware = async (req, res, next) => {
  try {
    const path = req.path;

    const openRoutes = ["/admin/login"];
    if (openRoutes.includes(path)) return next();

    const token = req?.headers?.authorization?.split(" ")[1];
    if (!token) return response.unauthorized(res, "Token topilmadi");

    let result = jwt.verify(token, process.env.JWT_SECRET_KEY);

    const admin = await Admin.findById(result.id).select("role permissions");
    if (!admin) return response.unauthorized(res, "Foydalanuvchi topilmadi");
    req.admin = admin;
    next();
  } catch (err) {
    if (err.name === "TokenExpiredError" || err.name === "JsonWebTokenError") {
      return response.unauthorized(res, "Token yaroqsiz yoki muddati tugagan");
    }
    response.serverError(res, "Autentifikatsiya xatosi");
  }
};

module.exports = authMiddleware;
