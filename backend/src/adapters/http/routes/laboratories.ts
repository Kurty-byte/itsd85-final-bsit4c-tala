import type { FastifyPluginAsync } from "fastify";
import { Type, type Static } from "@sinclair/typebox";
import type { Services } from "../deps.js";
import { respond, respondCreated, sendFailure } from "../errors.js";
import { IdParams, Lat, Lng } from "../schemas.js";

const Fields = {
  room_name: Type.String({ minLength: 1, maxLength: 100 }),
  // Lands in an MQTT topic: no '/', '+', '#'. null leaves the lab without a kiosk.
  kiosk_id: Type.Union([Type.String({ minLength: 1, maxLength: 50, pattern: "^[A-Za-z0-9_-]+$" }), Type.Null()]),
  kiosk_name: Type.String({ minLength: 1, maxLength: 100 }),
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
  kiosk_name: Type.Optional(Fields.kiosk_name),
  geofence_radius_m: Type.Optional(Fields.geofence_radius_m),
  is_active: Type.Optional(Fields.is_active),
});

export const laboratoryRoutes: FastifyPluginAsync<{ services: Services }> = async (app, { services: { facilities } }) => {
  const custodian = { preHandler: app.requireRole("CUSTODIAN") };

  app.addContentTypeParser("text/csv", { parseAs: "string", bodyLimit: 1_048_576 }, (_req, body, done) => done(null, body));

  app.get("/api/v1/laboratories", custodian, () => facilities.laboratories.list());

  // Student, instructor, and custodian: the student PWA needs the fence for its distance pre-check before a claim.
  app.get("/api/v1/laboratories/geofence", { preHandler: app.requireRole("STUDENT", "INSTRUCTOR", "CUSTODIAN") }, () => facilities.laboratories.geofences());

  app.get<{ Params: Static<typeof IdParams> }>("/api/v1/laboratories/:id", { ...custodian, schema: { params: IdParams } }, async (req, reply) =>
    respond(reply, await facilities.laboratories.getById(req.params.id)),
  );

  app.post<{ Body: Static<typeof CreateBody> }>("/api/v1/laboratories", { ...custodian, schema: { body: CreateBody } }, async (req, reply) =>
    respondCreated(reply, await facilities.laboratories.create(req.principal, req.body), (v) => `/api/v1/laboratories/${v.id}`),
  );

  app.post<{ Body: string | { csv?: string } }>("/api/v1/laboratories/import", custodian, async (req, reply) => {
    const csv = typeof req.body === "string" ? req.body : req.body?.csv;
    if (typeof csv !== "string" || !csv.trim()) return sendFailure(reply, { code: "BAD_REQUEST", message: "send the CSV as text/csv or JSON { csv }" });
    const r = await facilities.laboratories.importCsv(req.principal, csv);
    if (r.ok) return reply.code(201).header("location", "/api/v1/laboratories").send({ created: r.created });
    return sendFailure(reply, { code: "IMPORT_INVALID", message: "import rejected, nothing was created", details: { errors: r.errors } });
  });

  app.patch<{ Params: Static<typeof IdParams>; Body: Static<typeof PatchBody> }>(
    "/api/v1/laboratories/:id",
    { ...custodian, schema: { params: IdParams, body: PatchBody } },
    async (req, reply) => respond(reply, await facilities.laboratories.update(req.principal, req.params.id, req.body)),
  );

  app.delete<{ Params: Static<typeof IdParams> }>("/api/v1/laboratories/:id", { ...custodian, schema: { params: IdParams } }, async (req, reply) =>
    respond(reply, await facilities.laboratories.remove(req.principal, req.params.id), 204),
  );
};
