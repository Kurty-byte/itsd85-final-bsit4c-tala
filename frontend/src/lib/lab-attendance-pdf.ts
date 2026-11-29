import { jsPDF } from 'jspdf';
import { format } from 'date-fns';
import letterhead from '@/assets/cmu-letterhead.jpg?inline';
import type { LabAttendanceRow, SessionStatus } from '@/types/api';

/** Hard cap for client-side PDF generation (matches single-page API max of 200). */
export const LAB_ATTENDANCE_PDF_MAX_ROWS = 200;

const TZ = 'Asia/Manila';
const LOCALE = 'en-PH';
const COLLEGE = 'COLLEGE OF INFORMATION SCIENCES AND COMPUTING';
const NAVY: [number, number, number] = [0x0f, 0x2a, 0x4a];
const SHADE: [number, number, number] = [0xe7, 0xe6, 0xe6];
const ZEBRA: [number, number, number] = [0xf8, 0xfa, 0xfc];
const AMBER_BG: [number, number, number] = [0xfe, 0xf3, 0xc7];
const AMBER_BORDER: [number, number, number] = [0xd9, 0x77, 0x06];
const AMBER_TEXT: [number, number, number] = [0x92, 0x40, 0x0e];

const STATUS_LABEL: Record<SessionStatus, string> = {
  PENDING_SEAT: 'Pending Seat',
  OCCUPIED: 'Occupied',
  AWAITING_TIMEOUT: 'Awaiting Exit',
  COMPLETED: 'Completed',
  UNVERIFIED_EXIT: 'Unverified Exit',
  EXPIRED: 'Expired',
};

export interface LabAttendancePdfFilterSummary {
  laboratory: string;
  semester: string;
  dateRange: string;
  filters: string;
}

export interface LabAttendancePdfInput {
  rows: LabAttendanceRow[];
  total: number;
  filters: LabAttendancePdfFilterSummary;
  showRoomColumn?: boolean;
  generatedBy: string;
  generatedAt?: Date;
}

const fmtGeneratedAt = (d: Date) =>
  d.toLocaleString(LOCALE, {
    timeZone: TZ,
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });

const fmtLocalDate = (iso: string) =>
  new Date(iso).toLocaleDateString('en-CA', { timeZone: TZ }); // YYYY-MM-DD

const fmtLocalTime = (iso: string) =>
  new Date(iso).toLocaleTimeString(LOCALE, {
    timeZone: TZ,
    hour: '2-digit',
    minute: '2-digit',
    hour12: true,
  });

export function formatLabDuration(timeIn: string, timeOut: string | null): string {
  if (!timeOut) return '—';
  const mins = Math.max(0, Math.round((new Date(timeOut).getTime() - new Date(timeIn).getTime()) / 60_000));
  if (mins < 60) return `${mins}m`;
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  return m === 0 ? `${h}h` : `${h}h ${m}m`;
}

export function slugifyRoomLabel(roomLabel: string): string {
  const slug = roomLabel
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return slug || 'all-labs';
}

export function labAttendancePdfFileName(roomLabel: string, now = new Date()): string {
  return `tala-lab-attendance-${slugifyRoomLabel(roomLabel)}-${format(now, 'yyyy-MM-dd')}.pdf`;
}

export function buildLabAttendancePdf({
  rows,
  total,
  filters,
  showRoomColumn = false,
  generatedBy,
  generatedAt = new Date(),
}: LabAttendancePdfInput): jsPDF {
  // Landscape US Letter (11 × 8.5 in = 792 × 612 pt)
  const W_PAGE = 792;
  const H_PAGE = 612;
  const M = 36;
  const W = W_PAGE - 2 * M; // 720 pt
  const FOOTER = 36;

  const doc = new jsPDF({ orientation: 'landscape', unit: 'pt', format: [W_PAGE, H_PAGE] });
  const capped = rows.slice(0, LAB_ATTENDANCE_PDF_MAX_ROWS);
  const isTruncated = total > capped.length;

  let y = M;

  const font = (size: number, bold = false, color: [number, number, number] = [0, 0, 0]) => {
    doc.setFont('helvetica', bold ? 'bold' : 'normal');
    doc.setFontSize(size);
    doc.setTextColor(...color);
  };

  /** Wraps text to at most `maxLines` lines, adding an ellipsis if truncated. */
  const clampLines = (text: string, maxW: number, maxLines: number): string[] => {
    const lines = doc.splitTextToSize(text, maxW) as string[];
    if (lines.length <= maxLines) return lines;
    const kept = lines.slice(0, maxLines);
    let last = kept[maxLines - 1] ?? '';
    while (last.length > 1 && doc.getTextWidth(`${last}…`) > maxW) {
      last = last.slice(0, -1);
    }
    kept[maxLines - 1] = `${last.trimEnd()}…`;
    return kept;
  };

  // Header: CMU letterhead (2247 × 309 px), centered cleanly for landscape
  const lhW = 500;
  const lhH = (lhW * 309) / 2247;
  doc.addImage(letterhead, 'JPEG', M + (W - lhW) / 2, y, lhW, lhH);
  y += lhH + 10;

  font(9.5, true);
  doc.text(COLLEGE, W_PAGE / 2, y, { align: 'center' });
  y += 16;

  font(13.5, true, NAVY);
  doc.text('LABORATORY ATTENDANCE LOG', W_PAGE / 2, y, { align: 'center' });
  y += 14;

  // Filter & Report Summary Grid (2 label/value pairs per row)
  const metaWidths = [95, 265, 95, 265];
  const recordCountLabel = isTruncated
    ? `${capped.length} of ${total.toLocaleString()} (latest ${LAB_ATTENDANCE_PDF_MAX_ROWS})`
    : `${capped.length.toLocaleString()} record${capped.length === 1 ? '' : 's'}`;

  const metaRows: [string, string, string, string][] = [
    ['Laboratory', filters.laboratory, 'Semester', filters.semester],
    ['Date Range', filters.dateRange, 'Filters', filters.filters],
    ['Records Included', recordCountLabel, 'Generated', `${fmtGeneratedAt(generatedAt)} · ${generatedBy}`],
  ];

  const metaRowH = 15;
  doc.setDrawColor(140);
  doc.setLineWidth(0.4);
  for (const r of metaRows) {
    let x = M;
    r.forEach((val, idx) => {
      const isLabel = idx % 2 === 0;
      if (isLabel) doc.setFillColor(...SHADE);
      doc.rect(x, y, metaWidths[idx], metaRowH, isLabel ? 'FD' : 'S');
      font(7.5, isLabel, isLabel ? [30, 30, 30] : [20, 20, 20]);
      const [line] = clampLines(val, metaWidths[idx] - 8, 1);
      doc.text(line ?? '', x + 4, y + metaRowH / 2, { baseline: 'middle' });
      x += metaWidths[idx];
    });
    y += metaRowH;
  }
  y += 8;

  // Truncation Notice Banner (when total > capped.length)
  if (isTruncated) {
    const notice = `Notice: Showing the latest ${capped.length} of ${total.toLocaleString()} matching records (PDF export is capped at ${LAB_ATTENDANCE_PDF_MAX_ROWS} entries). Narrow your filters or use CSV export for the complete laboratory log.`;
    font(7.5, true, AMBER_TEXT);
    const lines = doc.splitTextToSize(notice, W - 16) as string[];
    const boxH = lines.length * 10 + 10;
    doc.setFillColor(...AMBER_BG);
    doc.setDrawColor(...AMBER_BORDER);
    doc.setLineWidth(0.6);
    doc.rect(M, y, W, boxH, 'FD');
    doc.text(lines, M + 8, y + 11, { lineHeightFactor: 1.3 });
    y += boxH + 8;
  }

  // Table definition (8 columns totaling 720 pt)
  const cols = [
    { label: 'Date', w: 68 },
    { label: 'Student', w: 148 },
    { label: 'Time In', w: 62 },
    { label: 'Time Out', w: 62 },
    { label: 'Duration', w: 52 },
    { label: 'Workstation', w: 66 },
    { label: showRoomColumn ? 'Room & Class' : 'Class', w: 162 },
    { label: 'Status', w: 100 },
  ];
  const HEAD_H = 18;
  const LINE_H = 9.5;
  const PAD_X = 4;
  const PAD_Y = 4;

  const drawTableHeader = () => {
    doc.setDrawColor(100);
    doc.setLineWidth(0.5);
    let x = M;
    for (const col of cols) {
      doc.setFillColor(...NAVY);
      doc.rect(x, y, col.w, HEAD_H, 'FD');
      font(7.5, true, [255, 255, 255]);
      doc.text(col.label, x + PAD_X, y + HEAD_H / 2, { baseline: 'middle' });
      x += col.w;
    }
    y += HEAD_H;
  };

  const ensureTableSpace = (h: number) => {
    if (y + h <= H_PAGE - M - FOOTER) return;
    doc.addPage();
    y = M;
    drawTableHeader();
  };

  drawTableHeader();

  if (capped.length === 0) {
    doc.setDrawColor(160);
    doc.setLineWidth(0.4);
    doc.rect(M, y, W, 24, 'S');
    font(8, false, [100, 100, 100]);
    doc.text('No laboratory attendance records match the selected filters.', M + W / 2, y + 12, {
      align: 'center',
      baseline: 'middle',
    });
    y += 24;
  } else {
    capped.forEach((row, idx) => {
      const dateText = fmtLocalDate(row.time_in);
      const studentText = row.student_id ? `${row.full_name} (${row.student_id})` : row.full_name;
      const inText = fmtLocalTime(row.time_in);
      const outText = row.time_out ? fmtLocalTime(row.time_out) : '—';
      const durText = formatLabDuration(row.time_in, row.time_out);
      const pcText = row.pc_number ? `PC-${row.pc_number.toString().padStart(2, '0')}` : 'Unseated';
      const classText = showRoomColumn
        ? `${row.room_name} · ${row.subject_code} (${row.section})`
        : `${row.subject_code} · ${row.section} (${row.instructor_name})`;
      const statusText = STATUS_LABEL[row.status] ?? row.status;

      const values = [dateText, studentText, inText, outText, durText, pcText, classText, statusText];
      font(7.2, false);
      const wrapped = values.map((val, ci) => clampLines(val, cols[ci].w - PAD_X * 2, 2));
      const maxLines = Math.max(1, ...wrapped.map((l) => l.length));
      const rowH = Math.max(16, maxLines * LINE_H + PAD_Y * 2);

      ensureTableSpace(rowH);

      const shaded = idx % 2 === 1;
      doc.setDrawColor(195);
      doc.setLineWidth(0.35);

      let x = M;
      wrapped.forEach((lines, ci) => {
        if (shaded) doc.setFillColor(...ZEBRA);
        doc.rect(x, y, cols[ci].w, rowH, shaded ? 'FD' : 'S');
        if (ci === 0 || ci === 2 || ci === 3 || ci === 4) {
          doc.setFont('courier', 'normal');
          doc.setFontSize(6.8);
          doc.setTextColor(60, 60, 60);
        } else if (ci === 7) {
          const isWarn = row.status === 'UNVERIFIED_EXIT' || row.status === 'EXPIRED';
          font(7.2, true, isWarn ? [153, 27, 27] : [20, 20, 20]);
        } else {
          font(7.2, false, [30, 30, 30]);
        }
        doc.text(lines, x + PAD_X, y + PAD_Y + 6.5, { lineHeightFactor: 1.25 });
        x += cols[ci].w;
      });
      y += rowH;
    });
  }

  // Sign-off Block (kept together at the end of the report)
  const SIGN_H = 62;
  if (y + 18 + SIGN_H > H_PAGE - M - FOOTER) {
    doc.addPage();
    y = M;
  } else {
    y += 20;
  }

  const signers: [string, string, string][] = [
    ['Prepared by:', generatedBy, 'Laboratory Custodian / Technician'],
    ['Noted by:', '', 'Department Chair / Laboratory Head'],
  ];
  const signGap = 80;
  const signW = (W - signGap) / 2;

  signers.forEach(([heading, name, role], i) => {
    const sx = M + i * (signW + signGap);
    font(7.5, false, [90, 90, 90]);
    doc.text(heading, sx, y);
    if (name) {
      font(8.5, true, [20, 20, 20]);
      doc.text(name.toUpperCase(), sx + signW / 2, y + 26, { align: 'center' });
    }
    doc.setDrawColor(60);
    doc.setLineWidth(0.5);
    doc.line(sx, y + 31, sx + signW, y + 31);
    font(7.5, false, [80, 80, 80]);
    doc.text(role, sx + signW / 2, y + 42, { align: 'center' });
    doc.text('Signature over Printed Name', sx + signW / 2, y + 52, { align: 'center' });
  });

  // Footer on every page
  const generated = fmtGeneratedAt(generatedAt);
  const pages = doc.getNumberOfPages();
  for (let p = 1; p <= pages; p++) {
    doc.setPage(p);
    const fy = H_PAGE - M - FOOTER + 12;
    doc.setDrawColor(180);
    doc.setLineWidth(0.45);
    doc.line(M, fy, M + W, fy);
    font(6.8, false, [110, 110, 110]);
    doc.text(
      'Data Privacy Notice (RA 10173): Laboratory attendance records are for official facility record keeping and authorized personnel only.',
      M,
      fy + 10,
      { maxWidth: W },
    );
    doc.text(`Generated by Tala on ${generated}`, M, fy + 20);
    doc.text(`Page ${p} of ${pages}`, M + W, fy + 20, { align: 'right' });
  }

  return doc;
}

export function downloadLabAttendancePdf(input: LabAttendancePdfInput): void {
  buildLabAttendancePdf(input).save(labAttendancePdfFileName(input.filters.laboratory, input.generatedAt));
}
