export type Role = "STUDENT" | "INSTRUCTOR" | "CUSTODIAN" | "ADMIN";

/** The authenticated caller, loaded from the database on every request. */
export interface Principal {
  id: string;
  role: Role;
}
