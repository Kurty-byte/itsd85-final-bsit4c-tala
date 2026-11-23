import type { Db } from "../../db/pool.js";
import type { Attendance } from "../../attendance/index.js";
import type { Config } from "../../config.js";
import type { Facilities } from "../../facilities/index.js";
import type { Identity } from "../../identity/index.js";

/** Everything the route plugins need, wired once in buildApp. */
export interface Services {
  config: Config;
  db: Db;
  attendance: Attendance;
  identity: Identity;
  facilities: Facilities;
}
