import type { Db } from "../../db/pool.js";
import type { Attendance } from "../../attendance/index.js";
import type { Audit } from "../../audit/index.js";
import type { Backups } from "../../backup/index.js";
import type { Config } from "../../config.js";
import type { Facilities } from "../../facilities/index.js";
import type { Identity } from "../../identity/index.js";
import type { Clock } from "../../shared/clock.js";
import type { SystemStatus } from "../../shared/system-status.js";

/** Everything the route plugins need, wired once in buildApp. */
export interface Services {
  config: Config;
  db: Db;
  clock: Clock;
  attendance: Attendance;
  identity: Identity;
  facilities: Facilities;
  audit: Audit;
  backups: Backups;
  status: SystemStatus;
  clientCount: () => number;
}
