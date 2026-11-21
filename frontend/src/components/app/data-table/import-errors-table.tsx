import type { ColumnDef } from '@tanstack/react-table';
import type { ImportRowError } from '@/lib/queries';
import { DataTable } from './data-table';

const columns: ColumnDef<ImportRowError>[] = [
  { id: 'row', accessorKey: 'row', header: 'Line', enableSorting: false, enableHiding: false, meta: { className: 'font-mono' } },
  { id: 'field', accessorKey: 'field', header: 'Field', enableSorting: false, enableHiding: false, meta: { className: 'font-mono' } },
  { id: 'message', accessorKey: 'message', header: 'Problem', enableSorting: false, enableHiding: false },
];

/** Line / Field / Problem rows of a rejected CSV import, shared by every import dialog. */
export function ImportErrorsTable({ errors }: { errors: ImportRowError[] }) {
  return <DataTable tableId="import-errors" columns={columns} data={errors} getRowId={(e) => `${e.row}-${e.field}-${e.message}`} pageSize={5} />;
}
