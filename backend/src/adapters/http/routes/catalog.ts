import type { FastifyPluginAsync } from "fastify";
import { Type, type TSchema } from "@sinclair/typebox";
import type { Services } from "../deps.js";
import { respond, respondCreated, sendFailure } from "../errors.js";
import { BulkIds, IdParams, Order, Page, resolvePagination, resolveSort, sortKeys, Uuid, withPageMeta } from "../schemas.js";

import type { Principal } from "../../../shared/principal.js";
import type { Failure, Result } from "../../../shared/result.js";

interface Catalog {
  getById(id: string): Promise<Result<unknown, Failure>>;
  list(f: { q?: string; sort?: string; order?: "asc" | "desc"; limit: number; offset: number }): Promise<unknown>;
  create(who: Principal, input: Record<string, string>): Promise<Result<unknown, Failure>>;
  update(who: Principal, id: string, patch: Record<string, string | undefined>): Promise<Result<unknown, Failure>>;
  remove(who: Principal, id: string): Promise<Result<null, Failure>>;
  bulkRemove(who: Principal, ids: string[]): Promise<Result<unknown[], Failure>>;
  import(who: Principal, csv: string): Promise<{ ok: true; created: unknown[] } | { ok: false; errors: unknown[] }>;
}

const BulkBody = Type.Object({ action: Type.Literal("delete"), ids: BulkIds });

export const catalogRoutes: FastifyPluginAsync<{ services: Services }> = async (app, { services: { facilities } }) => {
  const custodian = { preHandler: app.requireRole("CUSTODIAN") };

  // Same CSV transport as /users/import; this plugin is its own Fastify scope, so the parser is not a duplicate.
  app.addContentTypeParser("text/csv", { parseAs: "string", bodyLimit: 1_048_576 }, (_req, body, done) => done(null, body));

  // The service types are loose records on purpose: the TypeBox body schema is what validates the fields.
  const mount = (path: string, svc: Catalog, fields: Record<string, TSchema>) => {
    const Body = Type.Object(fields);
    const Patch = Type.Partial(Body);
    const ListQuery = Type.Object({ ...Page, q: Type.Optional(Type.String({ maxLength: 100 })), sort: sortKeys(...Object.keys(fields), "schedule_count"), order: Order });
    app.get(path, { ...custodian, schema: { querystring: ListQuery } }, async (req) => {
      const q = req.query as { page?: number; limit: number; offset: number; q?: string; sort?: string; order?: "asc" | "desc" };
      const { limit, offset } = resolvePagination(q);
      const { sort, order } = resolveSort(q.sort, q.order);
      const res = (await svc.list({ q: q.q, sort, order, limit, offset })) as { items: unknown[]; total: number };
      return withPageMeta(res, limit, offset);
    });
    app.get(`${path}/:id`, { ...custodian, schema: { params: IdParams } }, async (req, reply) =>
      respond(reply, await svc.getById((req.params as { id: string }).id)),
    );
    app.post(`${path}/bulk`, { ...custodian, schema: { body: BulkBody } }, async (req, reply) => {
      const r = await svc.bulkRemove(req.principal, (req.body as { ids: string[] }).ids);
      return r.ok ? reply.send({ count: r.value.length }) : sendFailure(reply, r.error);
    });
    app.post(path, { ...custodian, schema: { body: Body } }, async (req, reply) =>
      respondCreated(reply, await svc.create(req.principal, req.body as Record<string, string>), (v) => `${path}/${(v as { id: string }).id}`),
    );
    app.patch(`${path}/:id`, { ...custodian, schema: { params: IdParams, body: Patch } }, async (req, reply) =>
      respond(reply, await svc.update(req.principal, (req.params as { id: string }).id, req.body as Record<string, string>)),
    );
    app.delete(`${path}/:id`, { ...custodian, schema: { params: IdParams } }, async (req, reply) => respond(reply, await svc.remove(req.principal, (req.params as { id: string }).id), 204));
    app.post(`${path}/import`, custodian, async (req, reply) => {
      const body = req.body as string | { csv?: string } | undefined;
      const csv = typeof body === "string" ? body : body?.csv;
      if (typeof csv !== "string" || !csv.trim()) return sendFailure(reply, { code: "BAD_REQUEST", message: "send the CSV as text/csv or JSON { csv }" });
      const r = await svc.import(req.principal, csv);
      if (r.ok) return reply.code(201).header("location", path).send({ created: r.created });
      return sendFailure(reply, { code: "IMPORT_INVALID", message: "import rejected, nothing was created", details: { errors: r.errors } });
    });
  };

  mount("/api/v1/subjects", facilities.subjects, { code: Type.String({ minLength: 1, maxLength: 50 }), title: Type.String({ minLength: 1, maxLength: 150 }) });
  mount("/api/v1/sections", facilities.sections, { name: Type.String({ minLength: 1, maxLength: 50 }) });

  const SectionStudentsBody = Type.Object({ user_ids: Type.Array(Uuid, { maxItems: 500 }) });
  app.get<{ Params: { id: string } }>(
    "/api/v1/sections/:id/students",
    { ...custodian, schema: { params: IdParams } },
    async (req, reply) => respond(reply, await facilities.sections.listStudents(req.params.id)),
  );
  app.put<{ Params: { id: string }; Body: { user_ids: string[] } }>(
    "/api/v1/sections/:id/students",
    { ...custodian, schema: { params: IdParams, body: SectionStudentsBody } },
    async (req, reply) => respond(reply, await facilities.sections.replaceStudents(req.principal, req.params.id, req.body.user_ids)),
  );
};
