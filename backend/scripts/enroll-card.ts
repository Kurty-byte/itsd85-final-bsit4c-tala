/**
 * Binds a physical RFID card to a student through the real enrollment path (no frontend needed yet):
 * custodian login -> WebSocket ENROLL_LISTEN -> tap the card on the kiosk -> CARD_TAPPED -> POST /users/{id}/rfid.
 * Never prints the raw UID.
 *   npm run enroll:card -- <student email>   (logs in as CUSTODIAN_EMAIL / CUSTODIAN_PASSWORD from .env)
 */
const API = process.env.API_URL ?? "http://localhost:3000";
const KIOSK = process.env.KIOSK_ID ?? "kiosk-lab25";
const email = process.argv[2];
if (!email) throw new Error("usage: npm run enroll:card -- <student email>");
const { CUSTODIAN_EMAIL, CUSTODIAN_PASSWORD } = process.env;
if (!CUSTODIAN_EMAIL || !CUSTODIAN_PASSWORD) throw new Error("CUSTODIAN_EMAIL and CUSTODIAN_PASSWORD are required (root .env)");

const api = async (path: string, init: RequestInit = {}, token?: string) => {
  const res = await fetch(`${API}${path}`, {
    ...init,
    headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) },
  });
  const body = await res.json().catch(() => null);
  if (!res.ok) throw new Error(`${init.method ?? "GET"} ${path} -> ${res.status} ${JSON.stringify(body)}`);
  return body;
};

const { token } = await api("/api/v1/auth/login", {
  method: "POST",
  body: JSON.stringify({ email: CUSTODIAN_EMAIL, password: CUSTODIAN_PASSWORD }),
});
const { items } = await api(`/api/v1/users?role=STUDENT&q=${encodeURIComponent(email)}`, {}, token);
const student = (items as { id: string; email: string; full_name: string }[]).find((u) => u.email === email);
if (!student) throw new Error(`no student with email ${email}`);

const ws = new WebSocket(`${API.replace("http", "ws")}/api/v1/iot/live?token=${token}`);
await new Promise((res, rej) => ((ws.onopen = res), (ws.onerror = rej)));
ws.send(JSON.stringify({ event: "ENROLL_LISTEN", payload: { kiosk_id: KIOSK, enabled: true } }));
console.log(`${KIOSK} is in ENROLL mode (LCD: ENROLL MODE). Tap the card for ${student.full_name} within 60 s...`);

const uid = await new Promise<string>((res, rej) => {
  const timer = setTimeout(() => rej(new Error("no tap within 60 s")), 60_000);
  ws.onmessage = (m) => {
    const e = JSON.parse(String(m.data));
    if (e.event !== "CARD_TAPPED" || e.payload.kiosk_id !== KIOSK) return;
    clearTimeout(timer);
    const owner = e.payload.bound_to;
    if (owner && owner.id !== student.id) rej(new Error(`card already bound to ${owner.full_name}; unbind it first`));
    else res(e.payload.rfid_uid);
  };
}).finally(() => {
  // Ends ENROLL mode so the kiosk goes back to taking attendance.
  ws.send(JSON.stringify({ event: "ENROLL_LISTEN", payload: { kiosk_id: KIOSK, enabled: false } }));
  ws.close();
});

await api(`/api/v1/users/${student.id}/rfid`, { method: "POST", body: JSON.stringify({ rfid_uid: uid }) }, token);
console.log(`Card bound to ${student.full_name}. Its next tap during a class checks in.`);
