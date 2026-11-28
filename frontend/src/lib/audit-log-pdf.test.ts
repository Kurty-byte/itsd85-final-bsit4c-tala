import { describe, expect, it } from 'vitest';
import { AUDIT_PDF_MAX_ROWS, auditLogPdfFileName, summarizeAuditDetails } from './audit-log-pdf';

describe('audit log pdf helpers', () => {
  it('caps PDF generation at 200 rows', () => {
    expect(AUDIT_PDF_MAX_ROWS).toBe(200);
  });

  it('formats details JSON into concise key-value summaries', () => {
    expect(summarizeAuditDetails(null)).toBe('—');
    expect(summarizeAuditDetails({})).toBe('—');
    expect(summarizeAuditDetails({ role: 'CUSTODIAN', count: 12 })).toBe('role: CUSTODIAN · count: 12');
    expect(summarizeAuditDetails({ ids: ['a', 'b'] })).toBe('ids: a, b');
    expect(summarizeAuditDetails({ ids: ['1', '2', '3', '4'] })).toBe('ids: 4 items');
    expect(summarizeAuditDetails({ nested: { from: 'A', to: 'B' } })).toBe('nested: from=A, to=B');
  });

  it('truncates long details cleanly with an ellipsis', () => {
    const long = summarizeAuditDetails({ note: 'x'.repeat(200) }, 30);
    expect(long.length).toBeLessThanOrEqual(30);
    expect(long.endsWith('…')).toBe(true);
  });

  it('builds a dated filename', () => {
    expect(auditLogPdfFileName(new Date('2026-11-28T08:00:00Z'))).toBe('tala-audit-log-2026-11-28.pdf');
  });
});
