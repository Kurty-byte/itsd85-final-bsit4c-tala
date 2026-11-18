import fastifyJwt from "@fastify/jwt";
import type { FastifyReply, FastifyRequest, preHandlerAsyncHookHandler } from "fastify";
import fp from "fastify-plugin";
import { createHash, timingSafeEqual } from "node:crypto";
import type { LivePrincipal } from "../../identity/index.js";
import type { Role } from "../../shared/principal.js";
import { sendFailure } from "./errors.js";
import type { Services } from "./deps.js";

declare module "fastify" {
  interface FastifyRequest {
    principal: LivePrincipal;
  }
  interface FastifyInstance {
    /** Verifies the JWT, loads the user, enforces the forced password change. */
    authenticate: preHandlerAsyncHookHandler;
    requireRole(...roles: Role[]): preHandlerAsyncHookHandler;
    requireKiosk: preHandlerAsyncHookHandler;
  }
  interface FastifyContextConfig {
    /** Routes a user with must_change_password may still call. */
    allowPasswordChange?: boolean;
  }
}

export const TOKEN_TTL = "12h";

const digest = (s: string) => createHash("sha256").update(s).digest();

export const authPlugin = fp<{ services: Pick<Services, "config" | "identity"> }>(async (app, { services }) => {
  const { config, identity } = services;
  await app.register(fastifyJwt, { secret: config.jwtSecret, sign: { algorithm: "HS256", expiresIn: TOKEN_TTL }, verify: { algorithms: ["HS256"] } });
  app.decorateRequest("principal");

  /** Shared by REST and the WebSocket upgrade (which carries the token in the query string). */
  async function principalFromToken(token: string): Promise<LivePrincipal | null> {
    try {
      const { sub } = app.jwt.verify<{ sub: string }>(token);
      return await identity.getPrincipal(sub);
    } catch {
      return null;
    }
  }
  app.decorate("principalFromToken", principalFromToken);

  const authenticate: preHandlerAsyncHookHandler = async (req: FastifyRequest, reply: FastifyReply) => {
    const header = req.headers.authorization;
    const token = header?.startsWith("Bearer ") ? header.slice(7) : null;
    const principal = token ? await principalFromToken(token) : null;
    if (!principal) return sendFailure(reply, { code: "UNAUTHENTICATED", message: "missing, invalid or expired token" });
    if (principal.mustChangePassword && !req.routeOptions.config.allowPasswordChange) {
      return sendFailure(reply, { code: "PASSWORD_CHANGE_REQUIRED", message: "change your temporary password first" });
    }
    req.principal = principal;
  };
  app.decorate("authenticate", authenticate);

  app.decorate("requireRole", (...roles: Role[]): preHandlerAsyncHookHandler => async (req, reply) => {
    await authenticate.call(app, req, reply);
    if (reply.sent) return reply;
    if (!roles.includes(req.principal.role)) return sendFailure(reply, { code: "FORBIDDEN", message: "your role cannot do this" });
  });

  app.decorate("requireKiosk", (async (req, reply) => {
    const given = req.headers["x-kiosk-secret"];
    // Hash both sides so timingSafeEqual always compares equal-length buffers.
    if (typeof given !== "string" || !timingSafeEqual(digest(given), digest(config.kioskSecret))) {
      return sendFailure(reply, { code: "UNAUTHENTICATED", message: "bad kiosk secret" });
    }
  }) as preHandlerAsyncHookHandler);
});

declare module "fastify" {
  interface FastifyInstance {
    principalFromToken(token: string): Promise<LivePrincipal | null>;
  }
}
