import { TABLE_CLASS, TH_CLASS } from "./Bits";

/**
 * Column headings for a governance record that is not stored yet, with a
 * plain empty state. Shows officers what the record will hold.
 */
export function StubTable({ columns, empty }: { columns: readonly string[]; empty: string }) {
  return (
    <div className="card overflow-x-auto">
      <table className={TABLE_CLASS}>
        <thead>
          <tr>
            {columns.map((c) => (
              <th key={c} className={TH_CLASS}>
                {c}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          <tr>
            <td colSpan={columns.length} className="px-3 py-6 text-[14px] text-[var(--ink-light)]">
              {empty}
            </td>
          </tr>
        </tbody>
      </table>
    </div>
  );
}
