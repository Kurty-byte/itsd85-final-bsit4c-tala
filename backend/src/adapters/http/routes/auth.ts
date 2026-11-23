import type { FastifyPluginAsync } from "fastify";
import { Type, type Static } from "@sinclair/typebox";
import { MIN_PASSWORD_LENGTH } from "../../../identity/index.js";
import type { Services } from "../deps.js";
import { respond, sendFailure } from "../errors.js";

const Login = Type.Object({ email: Type.String({ minLength: 3, maxLength: 255 }), password: Type.String({ minLength: 1, maxLength: 200 }) });
const ChangePassword = Type.Object({
  current_password: Type.String({ minLength: 1, maxLength: 200 }),
  new_password: Type.String({ minLength: MIN_PASSWORD_LENGTH, maxLength: 200 }),
});

export const authRoutes: FastifyPluginAsync<{ services: Services }> = async (app, { services: { identity } }) => {
  app.post<{ Body: Static<typeof Login> }>(
    "/api/v1/auth/login",
    { schema: { body: Login }, config: { rateLimit: { max: 10, timeWindow: "1 minute" } } },
    async (req, reply) => {
      const r = await identity.login(req.body.email, req.body.password);
      if (!r.ok) return sendFailure(reply, r.error);
      return { token: app.jwt.sign({ sub: r.value.id }), user: r.value };
    },
  );

  // Restores the session after a page reload; allowed while a password change is pending so the app can route to it.
  app.get("/api/v1/auth/me", { preHandler: app.authenticate, config: { allowPasswordChange: true } }, (req) => identity.users.getUser(req.principal.id));

  app.post<{ Body: Static<typeof ChangePassword> }>(
    "/api/v1/auth/change-password",
    { schema: { body: ChangePassword }, preHandler: app.authenticate, config: { allowPasswordChange: true } },
    async (req, reply) => respond(reply, await identity.changePassword(req.principal.id, req.body.current_password, req.body.new_password), 204),
  );
};
