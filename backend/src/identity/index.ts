import type { Db } from "../db/pool.js";
import type { Principal } from "../shared/principal.js";
import { createAuth } from "./auth.js";
import { importInstructors, importStudents } from "./csv-import.js";
import { createEnrollmentBatches } from "./enrollment-batches.js";
import { createUsers } from "./users.js";

export type { LivePrincipal } from "./auth.js";
export type {
  EnrollmentBatchCreateResult,
  EnrollmentBatchDetail,
  EnrollmentBatchItem,
  EnrollmentBatchStatus,
  EnrollmentBatchSummary,
  EnrollSchedulesResult,
  ImportError,
  PublicUser,
  ResolveStudentsResult,
  SectionRef,
  StudentDirectoryEntry,
  UserInput,
  UserPatch,
} from "./types.js";
export { MIN_PASSWORD_LENGTH } from "./passwords.js";

export type Identity = ReturnType<typeof createIdentity>;

export function createIdentity(deps: { db: Db; rfidSecret: string }) {
  return {
    ...createAuth(deps.db),
    users: createUsers(deps),
    importStudents: (who: Principal, csv: string) => importStudents(who, deps.db, deps.rfidSecret, csv),
    importInstructors: (who: Principal, csv: string) => importInstructors(who, deps.db, csv),
    enrollmentBatches: createEnrollmentBatches(deps),
  };
}
