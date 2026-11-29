// Bowling naptár szerver. Nincs külső függőség, csak Node 18+ kell.
// Indítás: node server.js   (alapból a 3000-es porton fut)
const http = require("http");
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

const NAMES = ["Ricsi", "Viktor", "Máté", "Laci", "Márk", "Robi"];
const PORT = process.env.PORT || 3000;
const DATA_FILE = process.env.DATA_FILE || path.join(__dirname, "data.json");
const VALID = /^\d{4}-\d{2}-\d{2}$/;

let db = { users: {}, sessions: {} };
try { db = Object.assign(db, JSON.parse(fs.readFileSync(DATA_FILE, "utf8"))); } catch (e) {}

function persist() {
  const tmp = DATA_FILE + ".tmp";
  fs.writeFileSync(tmp, JSON.stringify(db));
  fs.renameSync(tmp, DATA_FILE);
}
function hash(pin, salt) { return crypto.scryptSync(pin, salt, 32).toString("hex"); }
function send(res, code, body) {
  res.writeHead(code, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
  res.end(JSON.stringify(body));
}
function readBody(req) {
  return new Promise((resolve) => {
    let s = "";
    req.on("data", (c) => { s += c; if (s.length > 20000) req.destroy(); });
    req.on("end", () => { try { resolve(JSON.parse(s || "{}")); } catch (e) { resolve({}); } });
  });
}
function authed(req) {
  const t = (req.headers.authorization || "").replace(/^Bearer /, "");
  return t && db.sessions[t] ? db.sessions[t] : null;
}

const fails = {};
function locked(name) { const f = fails[name]; return f && f.n >= 5 && Date.now() - f.t < 60000; }

const server = http.createServer(async (req, res) => {
  const url = req.url.split("?")[0];

  if (req.method === "GET" && (url === "/" || url === "/index.html")) {
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
    return res.end(fs.readFileSync(path.join(__dirname, "index.html")));
  }

  if (req.method === "GET" && url === "/api/users") {
    const out = {};
    NAMES.forEach((n) => { out[n] = !!(db.users[n] && db.users[n].hash); });
    return send(res, 200, out);
  }

  if (req.method === "POST" && url === "/api/login") {
    const { name, pin } = await readBody(req);
    if (!NAMES.includes(name) || typeof pin !== "string" || !/^\d{4,8}$/.test(pin)) return send(res, 400, { error: "bad" });
    if (locked(name)) return send(res, 429, { error: "locked" });
    let u = db.users[name];
    if (!u || !u.hash) {
      const salt = crypto.randomBytes(16).toString("hex");
      u = db.users[name] = { salt, hash: hash(pin, salt), dates: [] };
    } else if (hash(pin, u.salt) !== u.hash) {
      const f = fails[name] = fails[name] && Date.now() - fails[name].t < 60000 ? fails[name] : { n: 0, t: Date.now() };
      f.n++; f.t = Date.now();
      return send(res, 401, { error: "wrong_pin" });
    }
    delete fails[name];
    const token = crypto.randomBytes(24).toString("hex");
    db.sessions[token] = name;
    persist();
    return send(res, 200, { token, name });
  }

  if (req.method === "GET" && url === "/api/data") {
    const me = authed(req);
    if (!me) return send(res, 401, { error: "auth" });
    const users = {};
    Object.keys(db.users).forEach((n) => { users[n] = db.users[n].dates || []; });
    return send(res, 200, { me, users });
  }

  if (req.method === "PUT" && url === "/api/me") {
    const me = authed(req);
    if (!me) return send(res, 401, { error: "auth" });
    const { dates } = await readBody(req);
    if (!Array.isArray(dates)) return send(res, 400, { error: "bad" });
    db.users[me].dates = [...new Set(dates.filter((d) => typeof d === "string" && VALID.test(d)))].sort().slice(0, 100);
    persist();
    return send(res, 200, { ok: true });
  }

  if (req.method === "POST" && url === "/api/logout") {
    const t = (req.headers.authorization || "").replace(/^Bearer /, "");
    delete db.sessions[t]; persist();
    return send(res, 200, { ok: true });
  }

  send(res, 404, { error: "not_found" });
});

server.listen(PORT, () => console.log("Bowling naptár fut: http://localhost:" + PORT));
