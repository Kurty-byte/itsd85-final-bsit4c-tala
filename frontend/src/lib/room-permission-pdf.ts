import { jsPDF } from 'jspdf';
import letterhead from '@/assets/cmu-letterhead.jpg?inline';
import type { SheetPaper } from '@/lib/attendance-sheet-pdf';
import type { Role, RoomUseRequest } from '@/types/api';

// shortcut: the lab time zone is fixed here (backend LAB_TZ is not sent to the client); move to config if labs span zones.
const TZ = 'Asia/Manila';
const LOCALE = 'en-PH';
const COLLEGE = 'COLLEGE OF INFORMATION SCIENCES AND COMPUTING';
const PAGE_H: Record<SheetPaper, number> = { long: 936, letter: 792 };
const NAVY: [number, number, number] = [0x0f, 0x2a, 0x4a];
const SHADE: [number, number, number] = [0xe7, 0xe6, 0xe6];
const ROLE: Record<Role, string> = { STUDENT: 'Student', INSTRUCTOR: 'Instructor', CUSTODIAN: 'Custodian', ADMIN: 'Admin' };

const fmtDateTime = (iso: string | null) =>
  iso
    ? new Date(iso).toLocaleString(LOCALE, { timeZone: TZ, month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' })
    : '—';
// request_date is a lab-local calendar date (YYYY-MM-DD); pin it to the lab's offset so no browser shifts the day.
const fmtDate = (ymd: string) =>
  new Date(`${ymd}T12:00:00+08:00`).toLocaleDateString(LOCALE, { timeZone: TZ, weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' });
const fmtTime = (hhmm: string) => {
  const [h, m] = hhmm.split(':').map(Number);
  return `${h % 12 || 12}:${String(m).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`;
};

/** Only an approved request is a valid permit; callers gate the buttons on this. */
export const canIssueSlip = (req: RoomUseRequest) => req.status === 'APPROVED';

export function slipFileName(req: RoomUseRequest): string {
  const safe = (s: string) => s.replace(/[^A-Za-z0-9_-]+/g, '-').replace(/^-|-$/g, '');
  return `Room-Permission-${safe(req.room_name)}-${req.request_date}-${safe(req.permission_code ?? req.id)}.pdf`;
}

export function buildRoomPermissionPdf(req: RoomUseRequest, paper: SheetPaper = 'long'): jsPDF {
  const H = PAGE_H[paper];
  const doc = new jsPDF({ orientation: 'portrait', unit: 'pt', format: [612, H] });
  const M = 48;
  const W = 612 - 2 * M;
  const FOOTER = 40; // reserved at the bottom of every page
  let y = M;

  /** Starts a new page when the next `h` points would run into the footer. */
  const ensure = (h: number) => {
    if (y + h <= H - M - FOOTER) return;
    doc.addPage();
    y = M;
  };
  const font = (size: number, bold = false, color: [number, number, number] = [0, 0, 0]) => {
    doc.setFont('helvetica', bold ? 'bold' : 'normal');
    doc.setFontSize(size);
    doc.setTextColor(...color);
  };

  // Header: letterhead (2247 x 309 px, rule included), college, title.
  const lhH = (W * 309) / 2247;
  doc.addImage(letterhead, 'JPEG', M, y, W, lhH);
  y += lhH + 14;
  font(10, true);
  doc.text(COLLEGE, 306, y, { align: 'center' });
  y += 22;
  font(15, true, NAVY);
  doc.text('ROOM USE PERMISSION SLIP', 306, y, { align: 'center' });
  y += 22;

  font(9);
  doc.text('Permission Code:', M, y);
  doc.setFont('courier', 'bold');
  doc.setFontSize(11);
  doc.text(req.permission_code ?? '—', M + 80, y);
  font(9);
  doc.text(`Issued: ${fmtDateTime(req.decided_at)}`, M + W, y, { align: 'right' });
  y += 12;

  // Details: shaded label column, wrapped value column.
  const LW = 150;
  const PAD = 6;
  const LINE = 12;
  doc.setDrawColor(0);
  doc.setLineWidth(0.5);
  const row = (label: string, value: string) => {
    font(9.5);
    const lines = doc.splitTextToSize(value, W - LW - PAD * 2) as string[];
    const h = Math.max(20, lines.length * LINE + 8);
    ensure(h);
    doc.setFillColor(...SHADE);
    doc.rect(M, y, LW, h, 'FD');
    doc.rect(M + LW, y, W - LW, h, 'S');
    font(9, true);
    doc.text(label, M + PAD, y + 13);
    font(9.5);
    doc.text(lines, M + LW + PAD, y + 13);
    y += h;
  };

  const requesterId = req.requester_student_id ? ` · ID ${req.requester_student_id}` : '';
  row('Laboratory', req.room_name);
  row('Date', fmtDate(req.request_date));
  row('Time Slot', `${fmtTime(req.start_time)} – ${fmtTime(req.end_time)}`);
  row('Requested By', `${req.requester_name} (${ROLE[req.requester_role]}${requesterId})`);
  row('Purpose', req.purpose);
  if (req.endorser_name) row('Endorsed By', `${req.endorser_name} · ${fmtDateTime(req.endorsed_at)}`);
  if (req.endorser_remark) row('Endorser Remark', req.endorser_remark);
  row('Approved By', req.custodian_name ?? '—');
  if (req.custodian_remark) row('Custodian Remark', req.custodian_remark);
  y += 22;

  // Approval stamp (right) beside the authorization note (left).
  const SW = 190;
  const SH = 92;
  ensure(SH + 10);
  const sx = M + W - SW;
  doc.setDrawColor(...NAVY);
  doc.setLineWidth(2);
  doc.rect(sx, y, SW, SH);
  doc.setLineWidth(0.75);
  doc.rect(sx + 4, y + 4, SW - 8, SH - 8);
  font(18, true, NAVY);
  doc.text('APPROVED', sx + SW / 2, y + 28, { align: 'center' });
  font(7.5, true, NAVY);
  doc.text('LABORATORY CUSTODIAN', sx + SW / 2, y + 41, { align: 'center' });
  font(8.5, false, NAVY);
  doc.text(doc.splitTextToSize(req.custodian_name ?? '—', SW - 20) as string[], sx + SW / 2, y + 55, { align: 'center' });
  doc.text(fmtDateTime(req.decided_at), sx + SW / 2, y + 68, { align: 'center' });
  doc.setFont('courier', 'bold');
  doc.text(req.permission_code ?? '', sx + SW / 2, y + 80, { align: 'center' });

  font(8.5, false, [60, 60, 60]);
  const note = [
    'This slip authorizes only the named requester to enter and use the laboratory during the date and time slot above.',
    'Present it with a valid school ID when asked. Kiosk entry and exit taps are recorded against this permission code.',
  ].flatMap((p) => doc.splitTextToSize(p, W - SW - 24) as string[]);
  doc.text(note, M, y + 12, { lineHeightFactor: 1.35 });
  y += SH + 44;

  // Signature lines: requester, endorser (student requests only), custodian.
  const signers: [string, string][] = [[req.requester_name, `Requester (${ROLE[req.requester_role]})`]];
  if (req.endorser_name) signers.push([req.endorser_name, 'Endorsing Instructor']);
  signers.push([req.custodian_name ?? '', 'Laboratory Custodian']);
  ensure(40);
  const GAP = 24;
  const colW = (W - GAP * (signers.length - 1)) / signers.length;
  signers.forEach(([name, role], i) => {
    const x = M + i * (colW + GAP);
    font(9, true);
    doc.text(doc.splitTextToSize(name.toUpperCase(), colW)[0] ?? '', x + colW / 2, y, { align: 'center' });
    doc.setDrawColor(0);
    doc.setLineWidth(0.5);
    doc.line(x, y + 4, x + colW, y + 4);
    font(8, false, [80, 80, 80]);
    doc.text(role, x + colW / 2, y + 15, { align: 'center', maxWidth: colW });
    doc.text('Signature over Printed Name', x + colW / 2, y + 25, { align: 'center', maxWidth: colW });
  });
  y += 54;

  // Kiosk usage record, kept apart from the permit itself.
  if (req.logs?.length) {
    ensure(40);
    font(10, true, NAVY);
    doc.text('Kiosk Usage Record', M, y);
    y += 8;
    const cols = [30, (W - 30) / 2, (W - 30) / 2];
    const head = ['#', 'Time In', 'Time Out'];
    const tableRow = (cells: string[], bold: boolean) => {
      ensure(18);
      let x = M;
      cells.forEach((c, i) => {
        if (bold) doc.setFillColor(...SHADE);
        doc.setDrawColor(0);
        doc.rect(x, y, cols[i], 18, bold ? 'FD' : 'S');
        font(8.5, bold);
        doc.text(c, x + 6, y + 12);
        x += cols[i];
      });
      y += 18;
    };
    tableRow(head, true);
    req.logs.forEach((l, i) => tableRow([String(i + 1), fmtDateTime(l.time_in), l.time_out ? fmtDateTime(l.time_out) : 'Still inside'], false));
  }

  // Footer on every page: privacy line, generated time, page count.
  const generated = fmtDateTime(new Date().toISOString());
  const pages = doc.getNumberOfPages();
  for (let p = 1; p <= pages; p++) {
    doc.setPage(p);
    const fy = H - M - FOOTER + 14;
    doc.setDrawColor(180);
    doc.setLineWidth(0.5);
    doc.line(M, fy, M + W, fy);
    font(7, false, [110, 110, 110]);
    doc.text(
      'Personal information on this slip is processed under the Data Privacy Act of 2012 (RA 10173) solely to authorize and log laboratory use.',
      M,
      fy + 11,
      { maxWidth: W },
    );
    doc.text(`Generated by Tala on ${generated}`, M, fy + 22);
    doc.text(`Page ${p} of ${pages}`, M + W, fy + 22, { align: 'right' });
  }
  return doc;
}

export function downloadRoomPermissionPdf(req: RoomUseRequest, paper: SheetPaper = 'long') {
  buildRoomPermissionPdf(req, paper).save(slipFileName(req));
}

/** Prints the same PDF as the download: opens it in a new tab with the print dialog armed. */
export function printRoomPermissionPdf(req: RoomUseRequest, paper: SheetPaper = 'long'): boolean {
  const doc = buildRoomPermissionPdf(req, paper);
  doc.autoPrint();
  const win = window.open(doc.output('bloburl'), '_blank');
  return win !== null; // null: a popup blocker stopped it
}
