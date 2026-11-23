import { Type } from "@sinclair/typebox";

export const Uuid = Type.String({ format: "uuid" });
export const IdParams = Type.Object({ id: Uuid });

export const Page = {
  limit: Type.Integer({ minimum: 1, maximum: 200, default: 50 }),
  offset: Type.Integer({ minimum: 0, default: 0 }),
};

/** Sort direction; each list route adds its own `sort` literal union. */
export const Order = Type.Optional(Type.Union([Type.Literal("asc"), Type.Literal("desc")]));
/** String restricted to a fixed list, typed as the union of its values. */
export const OneOf = <const T extends string[]>(...values: T) => Type.Unsafe<T[number]>({ type: "string", enum: values });
/** Optional sort key from a fixed list. */
export const sortKeys = <const T extends string[]>(...keys: T) => Type.Optional(OneOf(...keys));

/** Ids for a bulk action: 1 to 100, unique. */
export const BulkIds = Type.Array(Uuid, { minItems: 1, maxItems: 100, uniqueItems: true });

export const Time = Type.String({ pattern: "^([01]\\d|2[0-3]):[0-5]\\d(:[0-5]\\d)?$" });
export const IsoDate = Type.String({ format: "date" });
export const Lat = Type.Number({ minimum: -90, maximum: 90 });
export const Lng = Type.Number({ minimum: -180, maximum: 180 });
