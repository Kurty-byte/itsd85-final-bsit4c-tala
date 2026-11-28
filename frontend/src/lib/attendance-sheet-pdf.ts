import { jsPDF } from 'jspdf';
import letterhead from '@/assets/cmu-letterhead.jpg?inline';
import type { AttendanceSheet, SheetMark } from '@/types/api';

// Fixed text of the ISO form (CMU-F-1-ACA-002a). Constants on purpose: one institution, one form revision.
const FORM = {
  college: 'COLLEGE OF INFORMATION SCIENCES AND COMPUTING',
  department: 'Information Technology',
  title: 'CLASS ATTENDANCE SHEET',
  code: 'CMU-F-1-ACA-002a',
  date: '14 September 2020',
  rev: 'Rev.0',
  privacy: [
    'CMU is committed in complying the mandates of National Privacy Commission and implementing the Rules and Regulations of Data Privacy Act of 2012. Personal information being collected through this attendance sheet will be used to monitor attendance of the students for the following specified purpose/s:',
    '1. To help manage participation in class',
    '2. To monitor the consistency of record.',
    'For more information, visit privacy.cmu.edu.ph',
  ],
};
/** Long bond (8.5 x 13 in, the template's paper) or US Letter (8.5 x 11 in). Rows shrink to fit; layout is otherwise identical. */
export type SheetPaper = 'long' | 'letter';
const PAPER: Record<SheetPaper, { h: number; rows: number }> = { long: { h: 936, rows: 44 }, letter: { h: 792, rows: 32 } };
const DATES_PER_PAGE = 5; // template: 5 date pairs (signature + legend mark) per page
// Present prints nothing: the short cell carries only legend marks, the long cell is left for the signature.
const MARK: Record<SheetMark, string> = { P: '', L: 'L', A: 'A' };
const SHADE: [number, number, number] = [0xe7, 0xe6, 0xe6]; // template cell fill E7E6E6
const DAYS = ['Su', 'M', 'T', 'W', 'Th', 'F', 'Sa'];

export function sheetName(s: { f_name: string; m_name: string | null; l_name: string; suffix: string | null }): string {
  const surname = s.suffix ? `${s.l_name} ${s.suffix}` : s.l_name;
  const mi = s.m_name?.trim().charAt(0);
  return `${surname}, ${s.f_name}${mi ? ` ${mi}` : ''}`.toUpperCase();
}

const clock = (t: string) => {
  const [h, m] = t.split(':').map(Number);
  return `${h % 12 || 12}:${String(m).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`;
};

export function scheduleLabel(day: number, start: string, end: string): string {
  return `${DAYS[day]} ${clock(start)} - ${clock(end)}`;
}

const chunk = <T,>(xs: T[], n: number): T[][] => {
  const out: T[][] = [];
  for (let i = 0; i < xs.length; i += n) out.push(xs.slice(i, i + n));
  return out.length ? out : [[]];
};

/** One page per (5 dates x `rows` students) block, date chunk major; always at least one page. */
export function paginate<S>(students: S[], dates: string[], rows = PAPER.long.rows): { students: S[]; dates: string[]; firstNo: number }[] {
  const studentChunks = chunk(students, rows);
  return chunk(dates, DATES_PER_PAGE).flatMap((d) => studentChunks.map((s, i) => ({ students: s, dates: d, firstNo: i * rows + 1 })));
}

export function generateAttendanceSheetPdf(sheet: AttendanceSheet, paper: SheetPaper = 'long'): void {
  const { h: H, rows: ROWS_PER_PAGE } = PAPER[paper];
  const doc = new jsPDF({ orientation: 'portrait', unit: 'pt', format: [612, H] });
  const M = 36;
  const W = 612 - 2 * M;
  const pages = paginate(sheet.students, sheet.dates, ROWS_PER_PAGE);
  const s = sheet.schedule;

  /** Draws text shrunk until it fits `maxW` (never below 5 pt). */
  const fit = (text: string, x: number, y: number, maxW: number, size: number, opts: { align?: 'center' | 'right'; bold?: boolean } = {}) => {
    doc.setFont('helvetica', opts.bold ? 'bold' : 'normal');
    let sz = size;
    doc.setFontSize(sz);
    while (sz > 5 && doc.getTextWidth(text) > maxW) doc.setFontSize((sz -= 0.5));
    doc.text(text, x, y, { align: opts.align, baseline: 'middle' });
  };
  const cell = (x: number, y: number, w: number, h: number, shaded = false) => {
    if (shaded) doc.setFillColor(...SHADE);
    doc.rect(x, y, w, h, shaded ? 'FD' : 'S');
  };

  pages.forEach((page, pi) => {
    if (pi > 0) doc.addPage();
    doc.setLineWidth(0.5);
    doc.setDrawColor(0);
    let y = M;

    // Letterhead (2247 x 309 px image, line included).
    const lhH = (W * 309) / 2247;
    doc.addImage(letterhead, 'JPEG', M, y, W, lhH);
    y += lhH + 10;
    fit(FORM.college, M + W / 2, y, W, 10, { align: 'center', bold: true });
    y += 10;

    // Info block: label | value | label | value (template column ratios).
    const cw = [130, 139, 131, 140];
    const info: [string, string, string, string][] = [
      ['Subject (Course No.)', s.subject_code, 'Faculty', s.instructor_name],
      ['Subject Descriptive Title', s.subject_title, 'Department', FORM.department],
      ['Section Code', s.section_name, 'Semester/ School Year', s.semester_name],
      ['Schedule', scheduleLabel(s.day_of_week, s.start_time, s.end_time), 'Room', s.room_name],
    ];
    const ih = 15;
    for (const row of info) {
      let x = M;
      row.forEach((text, i) => {
        cell(x, y, cw[i], ih, i % 2 === 0);
        fit(text, x + 4, y + ih / 2, cw[i] - 8, 8, { bold: i % 2 === 0 });
        x += cw[i];
      });
      y += ih;
    }
    y += 14;
    fit(FORM.title, M + W / 2, y, W, 11, { align: 'center', bold: true });
    y += 10;

    // Table: No. | ID No. | NAME | 5 x (long signature cell + short legend cell). Widths from the template grid (twips / 20).
    const noW = 21.75;
    const idW = 58.85;
    const nameW = 135.15;
    const dateX = M + noW + idW + nameW;
    const dW = (W - noW - idW - nameW) / DATES_PER_PAGE;
    const markW = 9; // template short cell: 180 twips
    const hh = 12;
    cell(M, y, noW, hh * 2, true);
    cell(M + noW, y, idW, hh * 2, true);
    cell(M + noW + idW, y, nameW, hh * 2, true);
    fit('No.', M + noW / 2, y + hh, noW - 2, 7.5, { align: 'center', bold: true });
    fit('ID No.', M + noW + idW / 2, y + hh, idW - 4, 7.5, { align: 'center', bold: true });
    fit('NAME', M + noW + idW + nameW / 2, y + hh * 0.6, nameW - 4, 7.5, { align: 'center', bold: true });
    fit('(Surname, Given Name MI.)', M + noW + idW + nameW / 2, y + hh * 1.45, nameW - 4, 6.5, { align: 'center' });
    cell(dateX, y, dW * DATES_PER_PAGE, hh, true);
    fit('DATE AND SIGNATURE', dateX + (dW * DATES_PER_PAGE) / 2, y + hh / 2, dW * DATES_PER_PAGE - 4, 7.5, { align: 'center', bold: true });
    for (let d = 0; d < DATES_PER_PAGE; d++) {
      cell(dateX + d * dW, y + hh, dW, hh, true); // one merged date cell over each signature + mark pair
      const iso = page.dates[d];
      if (iso) fit(`${iso.slice(5, 7)}/${iso.slice(8, 10)}/${iso.slice(0, 4)}`, dateX + d * dW + dW / 2, y + hh * 1.5, dW - 4, 7, { align: 'center', bold: true });
    }
    y += hh * 2;

    const rh = 12;
    for (let r = 0; r < ROWS_PER_PAGE; r++) {
      const st = page.students[r];
      cell(M, y, noW, rh);
      cell(M + noW, y, idW, rh);
      cell(M + noW + idW, y, nameW, rh);
      fit(String(page.firstNo + r), M + noW / 2, y + rh / 2, noW - 2, 7.5, { align: 'center' });
      if (st) {
        fit(st.student_id ?? '', M + noW + 3, y + rh / 2, idW - 6, 7.5);
        fit(sheetName(st), M + noW + idW + 3, y + rh / 2, nameW - 6, 7.5);
      }
      for (let d = 0; d < DATES_PER_PAGE; d++) {
        const x = dateX + d * dW;
        cell(x, y, dW - markW, rh);
        cell(x + dW - markW, y, markW, rh);
        const iso = page.dates[d];
        const mark = st && iso ? MARK[st.marks[iso]] : '';
        if (mark) fit(mark, x + dW - markW / 2, y + rh / 2, markW - 1, 7, { align: 'center', bold: true });
      }
      y += rh;
    }

    // Faculty's signature row: one box per date.
    const sh = 18;
    cell(M, y, noW + idW + nameW, sh);
    fit('Faculty’s Signature', dateX - 6, y + sh / 2, noW + idW + nameW - 12, 8, { align: 'right', bold: true });
    for (let d = 0; d < DATES_PER_PAGE; d++) cell(dateX + d * dW, y, dW, sh);
    y += sh;

    // Legend: shaded row closing the table.
    const lgH = 13;
    cell(M, y, W, lgH, true);
    y += lgH / 2;
    doc.setFontSize(7.5);
    let lx = M + 4;
    const legend: [string, boolean][] = [['Legend:', true], ['L', true], ['Late', false], ['A', true], ['Absent', false], ['W', true], ['Withdraw', false], ['Others, pls specify ________', false]];
    for (const [t, bold] of legend) {
      doc.setFont('helvetica', bold ? 'bold' : 'normal');
      doc.text(t, lx, y, { baseline: 'middle' });
      lx += doc.getTextWidth(t) + (bold ? 4 : 14);
    }

    // Footer: privacy notice, then the form control row.
    const ctrlH = 13;
    const ctrlY = H - M - ctrlH;
    doc.setFontSize(6.5);
    doc.setFont('helvetica', 'normal');
    const body = FORM.privacy.flatMap((p) => doc.splitTextToSize(p, W - 8) as string[]);
    const lineH = 8;
    let py = ctrlY - 6 - body.length * lineH;
    cell(M, py - lineH + 2, W, ctrlY - (py - lineH + 2));
    doc.setFont('helvetica', 'bold');
    doc.text('PRIVACY NOTICE', M + W / 2, py, { align: 'center', baseline: 'middle' });
    doc.setFont('helvetica', 'normal');
    for (const line of body) doc.text(line, M + W / 2, (py += lineH), { align: 'center', baseline: 'middle' });
    // Form control line: plain text under the notice, no cell borders.
    const ctrl = [FORM.code, FORM.date, FORM.rev, `Page ${pi + 1} of ${pages.length}`];
    ctrl.forEach((t, i) => {
      fit(t, M + (i * W) / 4 + W / 8, ctrlY + ctrlH / 2, W / 4 - 4, 7, { align: 'center' });
    });
  });

  const safe = (t: string) => t.replace(/[^\w-]+/g, '-');
  doc.save(`attendance-${safe(s.subject_code)}-${safe(s.section_name)}-${paper}.pdf`);
}
