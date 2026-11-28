import fastifyWebsocket from "@fastify/websocket";
import { Type } from "@sinclair/typebox";
import { Value } from "@sinclair/typebox/value";
import type { FastifyPluginAsync } from "fastify";
import type { WebSocket } from "ws";
import { systemClock, type Clock } from "../../shared/clock.js";
import type { Events, LiveEvent } from "../../shared/events.js";
import type { Principal } from "../../shared/principal.js";

const HEARTBEAT_MS = 30_000;
export const ENROLL_LISTEN_MS = 60_000;
export const BULK_ENROLL_LISTEN_MS = 180_000;

const ClientMessage = Type.Object({
  event: Type.Literal("ENROLL_LISTEN"),
  payload: Type.Object({
    kiosk_id: Type.String({ maxLength: 50 }),
    enabled: Type.Boolean(),
    mode: Type.Optional(Type.Union([Type.Literal("SINGLE"), Type.Literal("BULK")])),
    target_user_id: Type.Optional(Type.String({ pattern: "^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$" })),
    replace: Type.Optional(Type.Boolean()),
  }),
});

/** Carries a raw UID: sent only to the custodian socket that armed this kiosk, never broadcast. */
type CardTapped = {
  event: "CARD_TAPPED";
  payload: { kiosk_id: string; rfid_uid: string; recorded_at_ms: number; bound_to: { id: string; full_name: string } | null };
};

type EnrollmentBound = {
  event: "ENROLLMENT_BOUND";
  payload: { kiosk_id: string; user_id: string; full_name: string; student_name: string };
};

export type EnrollResult = "UID_SENT" | "BOUND" | "ALREADY_BOUND" | "CONFIRM_REPLACE" | "NOT_LISTENING";
export type KioskMode = { mode: "ENROLL"; untilMs: number } | { mode: "ATTENDANCE" };

export interface ArmedEnroll {
  by: Principal;
  mode: "SINGLE" | "BULK";
  targetUserId?: string;
  replace?: boolean;
}

interface Client {
  socket: WebSocket;
  principal: Principal;
  alive: boolean;
  /** Custodian sockets only: the kiosk this socket put in ENROLL mode. */
  listening?: string;
}

export interface HubOptions {
  enrollListenMs?: number;
  bulkEnrollListenMs?: number;
  clock?: Clock;
  /** Only a kiosk assigned to a laboratory can be armed. */
  isKnownKiosk?: (kioskId: string) => Promise<boolean>;
}

/** Client registry, the `Events` port the modules emit into, and the per-kiosk ENROLL arming (single process, in memory). */
export function createHub(opts: HubOptions = {}) {
  const clients = new Set<Client>();
  const singleMs = opts.enrollListenMs ?? ENROLL_LISTEN_MS;
  const bulkMs = opts.bulkEnrollListenMs ?? BULK_ENROLL_LISTEN_MS;
  const clock = opts.clock ?? systemClock;
  const isKnownKiosk = opts.isKnownKiosk ?? (async () => true);
  const armed = new Map<string, { client: Client; by: Principal; mode: "SINGLE" | "BULK"; targetUserId?: string; replace?: boolean; timer: NodeJS.Timeout }>();
  let modeListener: (kioskId: string, m: KioskMode) => void = () => {};

  const send = (c: Client, e: LiveEvent | CardTapped | EnrollmentBound) => {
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

  const arm = (c: Client, kioskId: string, cfg: ArmedEnroll) => {
    if (c.listening && c.listening !== kioskId) stopListening(c);
    const prev = armed.get(kioskId);
    if (prev) {
      clearTimeout(prev.timer);
      if (prev.client !== c) prev.client.listening = undefined;
    }
    const timeoutMs = cfg.mode === "BULK" ? bulkMs : singleMs;
    const untilMs = clock.now().getTime() + timeoutMs;
    armed.set(kioskId, {
      client: c,
      by: cfg.by,
      mode: cfg.mode,
      targetUserId: cfg.targetUserId,
      replace: cfg.replace,
      timer: setTimeout(() => disarm(kioskId), timeoutMs),
    });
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
    clientCount: () => clients.size,
    add(socket: WebSocket, principal: Principal) {
      const client: Client = { socket, principal, alive: true };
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
        if (client.principal.role !== "CUSTODIAN" || !Value.Check(ClientMessage, msg)) return; // anything else is ignored
        if (!msg.payload.enabled) return stopListening(client);
        const known = await isKnownKiosk(msg.payload.kiosk_id).catch(() => false);
        if (known && clients.has(client)) {
          arm(client, msg.payload.kiosk_id, {
            by: client.principal,
            mode: msg.payload.mode ?? "SINGLE",
            targetUserId: msg.payload.target_user_id,
            replace: msg.payload.replace,
          });
        }
      });
    },
    /** The MQTT adapter registers here to publish the kiosk's mode. */
    setModeListener(fn: (kioskId: string, m: KioskMode) => void) {
      modeListener = fn;
    },
    getArmed(kioskId: string): ArmedEnroll | undefined {
      const a = armed.get(kioskId);
      return a ? { by: a.by, mode: a.mode, targetUserId: a.targetUserId, replace: a.replace } : undefined;
    },
    /** Resets the inactivity timer for BULK mode and republishes `/mode` with the refreshed `until_ms`. */
    slideTimer(kioskId: string) {
      const a = armed.get(kioskId);
      if (!a || a.mode !== "BULK") return;
      clearTimeout(a.timer);
      const untilMs = clock.now().getTime() + bulkMs;
      a.timer = setTimeout(() => disarm(kioskId), bulkMs);
      modeListener(kioskId, { mode: "ENROLL", untilMs });
    },
    /** A card read by a kiosk in ENROLL mode (preview/conflict). Forwarded only to the socket that armed it. */
    enrollRead(kioskId: string, rawUid: string, recordedAtMs: number, boundTo: { id: string; full_name: string } | null): "UID_SENT" | "ALREADY_BOUND" | "NOT_LISTENING" {
      const a = armed.get(kioskId);
      if (!a) return "NOT_LISTENING";
      send(a.client, { event: "CARD_TAPPED", payload: { kiosk_id: kioskId, rfid_uid: rawUid, recorded_at_ms: recordedAtMs, bound_to: boundTo } });
      return boundTo ? "ALREADY_BOUND" : "UID_SENT";
    },
    /** Emits `CARD_TAPPED` directly to the armed socket (used for BULK conflict / replace confirmation). */
    sendCardTapped(kioskId: string, rawUid: string, recordedAtMs: number, boundTo: { id: string; full_name: string } | null) {
      const a = armed.get(kioskId);
      if (a) send(a.client, { event: "CARD_TAPPED", payload: { kiosk_id: kioskId, rfid_uid: rawUid, recorded_at_ms: recordedAtMs, bound_to: boundTo } });
    },
    /** Emits `ENROLLMENT_BOUND` only to the armed custodian socket (never carries raw UID). */
    notifyBound(kioskId: string, payload: { kiosk_id: string; user_id: string; full_name: string; student_name: string }) {
      const a = armed.get(kioskId);
      if (a) send(a.client, { event: "ENROLLMENT_BOUND", payload });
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
        if (principal.role !== "INSTRUCTOR" && principal.role !== "CUSTODIAN") return reply.code(403).send({ error: { code: "FORBIDDEN", message: "your role cannot do this" } });
        req.principal = principal;
      },
    },
    (socket, req) => hub.add(socket, req.principal),
  );

  const timer = setInterval(() => hub.heartbeat(), HEARTBEAT_MS);
  app.addHook("onClose", async () => {
    clearInterval(timer);
    hub.closeAll();
  });
};
