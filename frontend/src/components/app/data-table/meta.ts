import type { RowData } from '@tanstack/react-table';

declare module '@tanstack/react-table' {
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  interface ColumnMeta<TData extends RowData, TValue> {
    /** Extra classes for the cells of this column. */
    className?: string;
    /** Name shown in the Columns menu when `header` is not a plain string. */
    label?: string;
    /** Right-align header and cells (action columns, numbers). */
    align?: 'right';
  }
}
