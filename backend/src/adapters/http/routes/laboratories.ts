import type { FastifyPluginAsync } from "fastify";
import { Type, type Static } from "@sinclair/typebox";
import type { Services } from "../deps.js";
import { respond } from "../errors.js";
import { IdParams, Lat, Lng } from "../schemas.js";

const Fields = {
  room_name: Type.String({ minLength: 1, maxLength: 100 }),
  // Lands in an MQTT topic: no '/', '+', '#'. null leaves the lab without a kiosk.
  kiosk_id: Type.Union([Type.String({ minLength: 1, maxLength: 50, pattern: "^[A-Za-z0-9_-]+$" }), Type.Null()]),
  location_lat: Lat,
  location_lng: Lng,
  geofence_radius_m: Type.Number({ minimum: 30, maximum: 150 }),
  is_active: Type.Boolean(),
};
const PatchBody = Type.Partial(Type.Object(Fields));
const CreateBody = Type.Object({
  room_name: Fields.room_name,
  location_lat: Lat,
  location_lng: Lng,
  kiosk_id: Type.Optional(Fields.kiosk_id),
  geofence_radius_m: Type.Optional(Fields.geofence_radius_m),
  is_active: Type.Optional(Fields.is_active),
});

export const laboratoryRoutes: FastifyPluginAsync<{ services: Services }> = async (app, { services: { facilities } }) => {
  const custodian = { preHandler: app.requireRole("CUSTODIAN") };

  app.get("/api/v1/laboratories", custodian, () => facilities.laboratories.list());

  // Any signed-in user: the student PWA needs the fence for its distance pre-check before a claim.
  app.get("/api/v1/laboratories/geofence", { preHandler: app.authenticate }, () => facilities.laboratories.geofences());

  app.post<{ Body: Static<typeof CreateBody> }>("/api/v1/laboratories", { ...custodian, schema: { body: CreateBody } }, async (req, reply) =>
    respond(reply, await facilities.laboratories.create(req.body), 201),
  );

  app.patch<{ Params: Static<typeof IdParams>; Body: Static<typeof PatchBody> }>(
    "/api/v1/laboratories/:id",
    { ...custodian, schema: { params: IdParams, body: PatchBody } },
    async (req, reply) => respond(reply, await facilities.laboratories.update(req.params.id, req.body)),
  );

  app.delete<{ Params: Static<typeof IdParams> }>("/api/v1/laboratories/:id", { ...custodian, schema: { params: IdParams } }, async (req, reply) =>
    respond(reply, await facilities.laboratories.remove(req.params.id), 204),
  );
};
