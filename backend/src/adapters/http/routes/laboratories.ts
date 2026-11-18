import type { FastifyPluginAsync } from "fastify";
import { Type, type Static } from "@sinclair/typebox";
import type { Services } from "../deps.js";
import { respond } from "../errors.js";
import { IdParams, Lat, Lng } from "../schemas.js";

const PatchBody = Type.Partial(
  Type.Object({
    room_name: Type.String({ minLength: 1, maxLength: 100 }),
    kiosk_id: Type.String({ minLength: 1, maxLength: 50, pattern: "^[A-Za-z0-9_-]+$" }), // lands in an MQTT topic: no '/', '+', '#'
    location_lat: Lat,
    location_lng: Lng,
    geofence_radius_m: Type.Number({ minimum: 30, maximum: 50 }),
    is_active: Type.Boolean(),
  }),
);

export const laboratoryRoutes: FastifyPluginAsync<{ services: Services }> = async (app, { services: { facilities } }) => {
  const custodian = { preHandler: app.requireRole("CUSTODIAN") };

  app.get("/api/v1/laboratories", custodian, () => facilities.laboratories.list());

  // Any signed-in user: the student PWA needs the fence for its distance pre-check before a claim.
  app.get("/api/v1/laboratories/geofence", { preHandler: app.authenticate }, () => facilities.laboratories.geofences());

  app.patch<{ Params: Static<typeof IdParams>; Body: Static<typeof PatchBody> }>(
    "/api/v1/laboratories/:id",
    { ...custodian, schema: { params: IdParams, body: PatchBody } },
    async (req, reply) => respond(reply, await facilities.laboratories.update(req.params.id, req.body)),
  );
};
