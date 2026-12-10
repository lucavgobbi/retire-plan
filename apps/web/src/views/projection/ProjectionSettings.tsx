import { useEffect, useRef } from "react";
import type { ReactNode } from "react";
import { IconSummary } from "../../components/IconButton";
import { useWorkspace } from "../../store/api";
import { PROJECTION_CHARTS } from "./DashboardSection";
import { columns, sanitizeHiddenColumns } from "./ProjectionTable";
import { sanitizeHiddenIds } from "./hiddenIds";

export function ProjectionChartsSection({ children }: { children: ReactNode }) {
  const { workspace, dispatch } = useWorkspace();
  const hiddenCharts = sanitizeHiddenIds(
    workspace.hiddenProjectionCharts,
    PROJECTION_CHARTS.map(({ id }) => id),
  );
  const toggleChart = (id: string) => {
    const current = hiddenCharts ?? [];
    const next = current.includes(id) ? current.filter((item) => item !== id) : [...current, id];
    dispatch({ type: "projection/setHiddenCharts", hiddenChartIds: next });
  };

  return (
    <section className="panel">
      <header className="section-heading projection-panel-toolbar">
        <div>
          <h2>Charts</h2>
          <p>Review trends in net worth, income, spending, and taxes over time.</p>
        </div>
        <details className="projection-settings projection-chart-settings no-print">
          <IconSummary icon="gear" label="Chart settings" />
          <div className="projection-settings-menu">
            <p className="settings-heading">Dashboard charts</p>
            {PROJECTION_CHARTS.map((chart) => (
              <label key={chart.id}>
                <input
                  type="checkbox"
                  checked={!(hiddenCharts ?? []).includes(chart.id)}
                  onChange={() => toggleChart(chart.id)}
                />{" "}
                {chart.title}
              </label>
            ))}
          </div>
        </details>
      </header>
      {children}
    </section>
  );
}

export function ProjectionTableSection({ children }: { children: (hiddenIds?: Set<string>) => ReactNode }) {
  const { workspace, dispatch } = useWorkspace();
  const allColumns = columns();
  const selectableIds = allColumns.slice(1).map((col) => col.id);
  const hiddenList = sanitizeHiddenColumns(workspace.hiddenProjectionColumns, selectableIds);
  const hiddenIds = hiddenList === null ? undefined : new Set(hiddenList);
  // Bulk column checkbox: DOM `indeterminate` is the native accessible "mixed"
  // state — set whenever a partial (non-empty, non-full) set of columns is
  // hidden. Recomputed every render (no dependency array) so it tracks the
  // workspace state without extra effects dependencies.
  const bulkColumnsRef = useRef<HTMLInputElement | null>(null);
  useEffect(() => {
    if (bulkColumnsRef.current) {
      const hiddenCount = (hiddenList ?? []).length;
      bulkColumnsRef.current.indeterminate = hiddenCount > 0 && hiddenCount < selectableIds.length;
    }
  });
  const columnPickerGroups: { group: string; items: { id: string; label: string }[] }[] = [];
  const pickerByName = new Map<string, { group: string; items: { id: string; label: string }[] }>();
  for (const col of allColumns.slice(1)) {
    const name = col.group ?? "Other";
    let entry = pickerByName.get(name);
    if (!entry) {
      entry = { group: name, items: [] };
      pickerByName.set(name, entry);
      columnPickerGroups.push(entry);
    }
    entry.items.push({ id: col.id, label: col.label });
  }
  const toggleColumn = (id: string) => {
    const current = hiddenList ?? [];
    const next = current.includes(id) ? current.filter((item) => item !== id) : [...current, id];
    dispatch({ type: "projection/setHiddenColumns", hiddenColumnIds: next });
  };
  return (
    <section className="panel">
      <header className="section-heading projection-panel-toolbar">
        <div>
          <h2>Year-by-year results</h2>
          <p>Expand a decade to see individual years. Use table settings to choose the columns.</p>
        </div>
        <details className="projection-settings projection-table-settings no-print">
          <IconSummary icon="gear" label="Table settings" />
          <div className="projection-settings-menu">
            <p className="settings-heading">Table columns</p>
            {/* ONE bulk action for TABLE columns only (charts unaffected): a native
                  checkbox — checked when every selectable column is visible, unchecked
                  when none is, DOM-`indeterminate` (announced as "mixed") in any
                  partial state. Clicking in a partial or none state selects all;
                  clicking while checked unselects all. Pinned Age/calendar-year and
                  Audit columns are never selectable, so they always remain. */}
            <div className="bulk-columns">
              <label>
                <input
                  ref={bulkColumnsRef}
                  type="checkbox"
                  aria-label="Select all columns"
                  checked={(hiddenList ?? []).length === 0}
                  onChange={() => {
                    const allVisible = (hiddenList ?? []).length === 0;
                    dispatch({
                      type: "projection/setHiddenColumns",
                      hiddenColumnIds: allVisible ? selectableIds : null,
                    });
                  }}
                />{" "}
                Select all columns
              </label>{" "}
              <span className="bulk-columns-count">
                ({selectableIds.length - (hiddenList ?? []).length} of {selectableIds.length} shown)
              </span>
            </div>
            {columnPickerGroups.map(({ group, items }) => (
              <fieldset key={group} className="settings-group">
                <legend className="settings-group-name">{group}</legend>
                {items.map((col) => (
                  <label key={col.id}>
                    <input type="checkbox" checked={!hiddenIds?.has(col.id)} onChange={() => toggleColumn(col.id)} />{" "}
                    {col.label}
                  </label>
                ))}
              </fieldset>
            ))}
          </div>
        </details>
      </header>
      {children(hiddenIds)}
    </section>
  );
}
