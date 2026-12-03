require("dotenv").config();

const base = process.env.API_BASE_URL || "http://localhost:8040/api";
const login = process.env.API_LOGIN;
const password = process.env.API_PASSWORD;
if (!login || !password) {
  console.error("API_LOGIN va API_PASSWORD kerak");
  process.exit(1);
}

async function main() {
  const auth = await fetch(`${base}/admin/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ login, password }),
  });
  const authBody = await auth.json();
  const token = authBody.innerData?.token;
  if (!auth.ok || !token) throw new Error("Login API javobi noto‘g‘ri");
  const headers = { Authorization: `Bearer ${token}` };
  const checks = [
    ["/admin/all", (body) => Array.isArray(body.innerData)],
    ["/admin/for_reception", (body) => Array.isArray(body.innerData)],
    ["/client/all", (body) => Array.isArray(body.innerData)],
    ["/story/all", (body) => Array.isArray(body.innerData)],
    ["/story/todays", (body) => Array.isArray(body.innerData?.stories) && typeof body.innerData?.counts?.all === "number"],
    ["/story/redirected", (body) => Array.isArray(body.innerData)],
    ["/patientsStory", (body) => body.success === true && Array.isArray(body.data) && typeof body.stats?.total === "number"],
    ["/clinic/info", (body) => body.state === true && (body.innerData === null || typeof body.innerData === "object")],
    ["/room/all", (body) => Array.isArray(body.innerData)],
    ["/room/stories", (body) => Array.isArray(body.innerData)],
    ["/expense/all", (body) => Array.isArray(body.innerData)],
    ["/dashboard", (body) => body.state === true && typeof body.innerData === "object"],
    ["/services", (body) => Array.isArray(body.innerData)],
    ["/nurses", (body) => Array.isArray(body)],
    ["/night-shifts", (body) => Array.isArray(body)],
    ["/shift-reports", (body) => Array.isArray(body)],
    ["/roomservices/all", (body) => Array.isArray(body.innerData)],
    ["/room-services/unassigned", (body) => Array.isArray(body.innerData)],
  ];
  const failures = [];
  for (const [route, valid] of checks) {
    try {
      const response = await fetch(`${base}${route}`, { headers });
      const body = await response.json();
      if (!response.ok || !valid(body)) failures.push(`${route}: HTTP ${response.status}, javob shakli noto‘g‘ri`);
    } catch (error) {
      failures.push(`${route}: ${error.name}`);
    }
  }
  if (failures.length) throw new Error(failures.join("\n"));
  console.log(`${checks.length} o‘qish API javobi tekshirildi`);
}

main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
