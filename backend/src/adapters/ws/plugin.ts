import fastifyWebsocket from "@fastify/websocket";
import { Type } from "@sinclair/typebox";
import { Value } from "@sinclair/typebox/value";
import type { FastifyPluginAsync } from "fastify";
import type { WebSocket } from "ws";
import type { Events, LiveEvent } from "../../shared/events.js";
import type { Role } from "../../shared/principal.js";

const HEARTBEAT_MS = 30_000;
export const ENROLL_LISTEN_MS = 60_000;

const ClientMessage = Type.Object({
  event: Type.Literal("ENROLL_LISTEN"),
  payload: Type.Object({ kiosk_id: Type.String({ maxLength: 50 }), enabled: Type.Boolean() }),
});

interface Client {
  socket: WebSocket;
  role: Role;
  alive: boolean;
  /** Custodian sockets only: the kiosk whose raw taps this socket asked to see. */
  listening?: { kioskId: string; timer: NodeJS.Timeout };
}

/** Client registry plus the `Events` port the modules emit into. */
export function createHub(opts: { enrollListenMs?: number } = {}) {
  const clients = new Set<Client>();
  const listenMs = opts.enrollListenMs ?? ENROLL_LISTEN_MS;

  const send = (c: Client, e: LiveEvent) => {
    if (c.socket.readyState === c.socket.OPEN) c.socket.send(JSON.stringify(e));
  };
  const stopListening = (c: Client) => {
    if (c.listening) clearTimeout(c.listening.timer);
    c.listening = undefined;
  };

  const events: Events = {
    emit(e) {
      for (const c of clients) {
        // A raw UID goes only to a custodian socket that armed listening for this kiosk; never broadcast.
        if (e.event === "CARD_TAPPED") {
          if (c.listening?.kioskId === e.payload.kiosk_id) send(c, e);
        } else send(c, e);
      }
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
      socket.on("message", (raw) => {
        let msg: unknown;
        try {
          msg = JSON.parse(raw.toString());
        } catch {
          return;
        }
        if (client.role !== "CUSTODIAN" || !Value.Check(ClientMessage, msg)) return; // anything else is ignored
        stopListening(client);
        if (msg.payload.enabled) {
          const timer = setTimeout(() => stopListening(client), listenMs);
          client.listening = { kioskId: msg.payload.kiosk_id, timer };
        }
      });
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
