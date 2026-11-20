import fastifyWebsocket from "@fastify/websocket";
import { Type } from "@sinclair/typebox";
import { Value } from "@sinclair/typebox/value";
import type { FastifyPluginAsync } from "fastify";
import type { WebSocket } from "ws";
import { systemClock, type Clock } from "../../shared/clock.js";
import type { Events, LiveEvent } from "../../shared/events.js";
import type { Role } from "../../shared/principal.js";

const HEARTBEAT_MS = 30_000;
export const ENROLL_LISTEN_MS = 60_000;

const ClientMessage = Type.Object({
  event: Type.Literal("ENROLL_LISTEN"),
  payload: Type.Object({ kiosk_id: Type.String({ maxLength: 50 }), enabled: Type.Boolean() }),
});

/** Carries a raw UID: sent only to the custodian socket that armed this kiosk, never broadcast. */
type CardTapped = {
  event: "CARD_TAPPED";
  payload: { kiosk_id: string; rfid_uid: string; recorded_at_ms: number; bound_to: { id: string; full_name: string } | null };
};

export type EnrollResult = "UID_SENT" | "ALREADY_BOUND" | "NOT_LISTENING";
export type KioskMode = { mode: "ENROLL"; untilMs: number } | { mode: "ATTENDANCE" };

interface Client {
  socket: WebSocket;
  role: Role;
  alive: boolean;
  /** Custodian sockets only: the kiosk this socket put in ENROLL mode. */
  listening?: string;
}

export interface HubOptions {
  enrollListenMs?: number;
  clock?: Clock;
  /** Only a kiosk assigned to a laboratory can be armed. */
  isKnownKiosk?: (kioskId: string) => Promise<boolean>;
}

/** Client registry, the `Events` port the modules emit into, and the per-kiosk ENROLL arming (single process, in memory). */
export function createHub(opts: HubOptions = {}) {
  const clients = new Set<Client>();
  const listenMs = opts.enrollListenMs ?? ENROLL_LISTEN_MS;
  const clock = opts.clock ?? systemClock;
  const isKnownKiosk = opts.isKnownKiosk ?? (async () => true);
  const armed = new Map<string, { client: Client; timer: NodeJS.Timeout }>();
  let modeListener: (kioskId: string, m: KioskMode) => void = () => {};

  const send = (c: Client, e: LiveEvent | CardTapped) => {
    if (c.socket.readyState === c.socket.OPEN) c.socket.send(JSON.stringify(e));
  };
  /** Ends a kiosk's ENROLL mode and tells the kiosk (via the mode listener) to return to ATTENDANCE. */
  const disarm = (kioskId: string) => {
    const a = armed.get(kioskId);
    if (!a) return;
    clearTimeout(a.timer);
    armed.delete(kioskId);
    a.client.listening = undefined;
    modeListener(kioskId, { mode: "ATTENDANCE" });
  };
  const stopListening = (c: Client) => {
    if (c.listening) disarm(c.listening);
  };
  const arm = (c: Client, kioskId: string) => {
    stopListening(c);
    disarm(kioskId); // another socket's arming of the same kiosk is replaced
    const untilMs = clock.now().getTime() + listenMs;
    armed.set(kioskId, { client: c, timer: setTimeout(() => disarm(kioskId), listenMs) });
    c.listening = kioskId;
    modeListener(kioskId, { mode: "ENROLL", untilMs });
  };

  const events: Events = {
    emit(e) {
      for (const c of clients) send(c, e);
    },
  };

  return {
    events,
    add(socket: WebSocket, role: Role) {
      const client: Client = { socket, role, alive: true };
      clients.add(client);
      socket.on("pong", () => (client.alive = true));
      socket.on("close", () => {
        stopListening(client);
        clients.delete(client);
      });
      socket.on("error", () => socket.terminate());
      socket.on("message", async (raw) => {
        let msg: unknown;
        try {
          msg = JSON.parse(raw.toString());
        } catch {
          return;
        }
        if (client.role !== "CUSTODIAN" || !Value.Check(ClientMessage, msg)) return; // anything else is ignored
        if (!msg.payload.enabled) return stopListening(client);
        const known = await isKnownKiosk(msg.payload.kiosk_id).catch(() => false);
        if (known && clients.has(client)) arm(client, msg.payload.kiosk_id); // the socket may have closed while we checked
      });
    },
    /** The MQTT adapter registers here to publish the kiosk's mode. */
    setModeListener(fn: (kioskId: string, m: KioskMode) => void) {
      modeListener = fn;
    },
    /** A card read by a kiosk in ENROLL mode. Forwarded only to the socket that armed it. */
    enrollRead(kioskId: string, rawUid: string, recordedAtMs: number, boundTo: { id: string; full_name: string } | null): EnrollResult {
      const a = armed.get(kioskId);
      if (!a) return "NOT_LISTENING";
      send(a.client, { event: "CARD_TAPPED", payload: { kiosk_id: kioskId, rfid_uid: rawUid, recorded_at_ms: recordedAtMs, bound_to: boundTo } });
      return boundTo ? "ALREADY_BOUND" : "UID_SENT";
    },
    /** Pings everyone; a socket that did not answer the previous ping is dropped. */
    heartbeat() {
      for (const c of clients) {
        if (!c.alive) {
          c.socket.terminate();
          continue;
        }
        c.alive = false;
        c.socket.ping();
      }
    },
    closeAll() {
      for (const c of clients) {
        stopListening(c);
        c.socket.close(1001, "server shutting down");
      }
      clients.clear();
    },
  };
}

export type Hub = ReturnType<typeof createHub>;

export const wsPlugin: FastifyPluginAsync<{ hub: Hub }> = async (app, { hub }) => {
  await app.register(fastifyWebsocket);

  // Browsers cannot set headers on a WebSocket upgrade, so the JWT travels as ?token=. Checked before the upgrade.
  app.get<{ Querystring: { token?: string } }>(
    "/api/v1/iot/live",
    {
      websocket: true,
      preValidation: async (req, reply) => {
        const principal = req.query.token ? await app.principalFromToken(req.query.token) : null;
        if (!principal) return reply.code(401).send({ error: { code: "UNAUTHENTICATED", message: "missing, invalid or expired token" } });
        if (principal.mustChangePassword) return reply.code(403).send({ error: { code: "PASSWORD_CHANGE_REQUIRED", message: "change your temporary password first" } });
        if (principal.role === "STUDENT") return reply.code(403).send({ error: { code: "FORBIDDEN", message: "your role cannot do this" } });
        req.principal = principal;
      },
    },
    (socket, req) => hub.add(socket, req.principal.role),
  );

  const timer = setInterval(() => hub.heartbeat(), HEARTBEAT_MS);
  app.addHook("onClose", async () => {
    clearInterval(timer);
    hub.closeAll();
  });
};
