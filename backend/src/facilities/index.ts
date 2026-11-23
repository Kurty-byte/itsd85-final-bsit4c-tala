import type { Db } from "../db/pool.js";
import type { Events } from "../shared/events.js";
import type { KioskPresence } from "../shared/kiosk-presence.js";
import { createSections, createSubjects } from "./catalog.js";
import { createKiosks } from "./kiosks.js";
import { createLaboratories } from "./laboratories.js";
import { createRosters } from "./rosters.js";
import { createSchedules } from "./schedules.js";
import { createSemesters } from "./semesters.js";
import { createWorkstations } from "./workstations.js";

export type * from "./types.js";
export type Facilities = ReturnType<typeof createFacilities>;

export function createFacilities(deps: { db: Db; events: Events; presence?: KioskPresence }) {
  return {
    kiosks: createKiosks(deps.db, deps.presence),
    laboratories: createLaboratories(deps.db, deps.presence),
    workstations: createWorkstations(deps),
    semesters: createSemesters(deps.db),
    schedules: createSchedules(deps.db),
    rosters: createRosters(deps.db),
    subjects: createSubjects(deps.db),
    sections: createSections(deps.db),
  };
}
