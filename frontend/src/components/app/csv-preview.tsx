import React, { useMemo } from 'react';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { parseCsvPreview } from '@/lib/csv-preview';
import { AlertTriangle, FileSpreadsheet } from 'lucide-react';

const COLUMN_LABELS: Record<string, string> = {
  room_name: 'Room Name',
  location_lat: 'Latitude',
  location_lng: 'Longitude',
  f_name: 'First Name',
  l_name: 'Last Name',
  email: 'Email',
  student_id: 'Student ID',
  code: 'Code',
  title: 'Title',
  name: 'Section Name',
};

export const CsvPreview: React.FC<{ csv: string; requiredColumns: string[] }> = ({ csv, requiredColumns }) => {
  const preview = useMemo(() => (csv ? parseCsvPreview(csv, requiredColumns) : null), [csv, requiredColumns]);

  if (!preview || preview.headers.length === 0) return null;

  return (
    <div className="space-y-2 text-xs">
      <div className="flex items-center justify-between text-ink-secondary">
        <span className="inline-flex items-center gap-1.5 font-medium">
          <FileSpreadsheet className="w-3.5 h-3.5 text-action" />
          Detected {preview.totalRows} data row{preview.totalRows === 1 ? '' : 's'} · {preview.headers.length} column{preview.headers.length === 1 ? '' : 's'}
        </span>
        {preview.totalRows > 3 && <span className="text-ink-muted">Showing first 3 rows</span>}
      </div>

      {preview.missingRequired.length > 0 && (
        <Alert variant="destructive" role="alert" className="py-2 px-3">
          <AlertDescription className="text-xs flex items-start gap-1.5">
            <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
            <span>
              Missing required column{preview.missingRequired.length === 1 ? '' : 's'}:{' '}
              <strong>{preview.missingRequired.map((c) => COLUMN_LABELS[c] ?? c).join(', ')}</strong>
            </span>
          </AlertDescription>
        </Alert>
      )}

      {preview.rows.length > 0 && (
        <div className="overflow-x-auto rounded-lg border border-hairline bg-surface">
          <table className="w-full text-[11px] text-left">
            <thead className="bg-surface-low text-ink-secondary border-b border-hairline">
              <tr>
                {preview.headers.map((h, i) => (
                  <th key={`${h}-${i}`} className="px-2.5 py-1.5 font-semibold whitespace-nowrap">
                    {h || `Column ${i + 1}`}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-hairline">
              {preview.rows.map((row, rIdx) => (
                <tr key={rIdx} className="text-ink-muted">
                  {preview.headers.map((_, cIdx) => (
                    <td key={cIdx} className="px-2.5 py-1.5 font-mono whitespace-nowrap max-w-[180px] truncate">
                      {row[cIdx] ?? ''}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
};
