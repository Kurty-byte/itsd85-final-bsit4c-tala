export interface Scan {
  deviceId: string;
  uid: string; // uppercase hex, e.g. "04A1B2C3"
  receivedAt: string; // ISO timestamp set by the backend
}

export interface Logger {
  info(obj: object, msg: string): void;
  warn(obj: object, msg: string): void;
}
