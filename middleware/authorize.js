const response = require("../utils/response");

module.exports = (req, res, next) => {
  if (req.path === "/admin/login" && req.method === "POST") return next();
  const role = req.admin?.role;
  if (role === "director") return next();

  const path = req.path;
  if (req.method === "GET") {
    const reads = {
      reception: [/^\/admin\//, /^\/admines\//, /^\/doctors\//,
        /^\/client\//, /^\/story\//, /^\/patientsStory/, /^\/room/,
        /^\/clinic\//, /^\/expense\//, /^\/services/, /^\/daily-report$/,
        /^\/employee-history\//, /^\/nurses$/, /^\/night-shifts/,
        /^\/shift-reports$/, /^\/statistics\//],
      doctor: [/^\/admines\//, /^\/doctors\//, /^\/client\//,
        /^\/story\//, /^\/patientsStory/, /^\/room/, /^\/clinic\//,
        /^\/services/, /^\/nurses$/],
      nurse: [/^\/admines\//, /^\/story\//, /^\/patientsStory/,
        /^\/room/, /^\/clinic\//, /^\/services/, /^\/night-shifts/],
      cleaner: [/^\/room/],
    };
    if ((reads[role] || []).some((pattern) => pattern.test(path))) return next();
    return response.forbidden(res, "Bu ma'lumot uchun ruxsat yo‘q");
  }
  const allowed = {
    reception: [
      /^\/client\//, /^\/story\/(redirect|updateRedirect|updateServices|delete)\b/,
      /^\/patients\/unconfirmed$/, /^\/room\//, /^\/roomStatus\//,
      /^\/roomStory\//, /^\/expense\//, /^\/services(?:\/|$)/,
      /^\/roomservices\//, /^\/admins\/[^/]+\/room$/, /^\/night-shifts(?:\/|$)/, /^\/shift-reports$/,
      /^\/room-services\/(assign|update|mark)\b/,
    ],
    doctor: [
      /^\/story\/(visit|update|redirect)\b/, /^\/client\/updateBmi\//,
      /^\/analis\/submit$/,
      /^\/room-services\/(assign|update|mark)\b/,
      /^\/room-services-story\/mark$/, /^\/stories\//,
    ],
    nurse: [
      /^\/room-services\/mark$/, /^\/room-services-story\/mark$/,
      /^\/stories\//,
    ],
  };
  if ((allowed[role] || []).some((pattern) => pattern.test(path))) return next();
  return response.forbidden(res, "Bu amal uchun ruxsat yo‘q");
};
