import type { AppConfig, ExportFormat } from "../types";
import type { ExportScope } from "../places";
import {
  IconCheck,
  IconDownload,
  IconLayers,
  IconRotateCcw,
  IconSpinner,
} from "./icons";

interface Props {
  config: AppConfig;
  region: string;
  fileName: string;
  /** Nothing on the map yet — every control here is greyed out until there is. */
  locked: boolean;
  generating: boolean;
  /** What the export is doing while it runs, when there is more to say than
   *  "Generating…" — a CSV's lookups counting through the pins. */
  progress?: string;
  successMessage: string;
  onRegionChange: (key: string) => void;
  onFileNameChange: (value: string) => void;
  onResetFileName: () => void;
  onGenerate: () => void;
  /** What can be exported — see places.exportScopes. */
  scopes: ExportScope[];
  /** Which of them is chosen, and the picker that changes it. */
  scopeId: string;
  onScopeChange: (id: string) => void;
  /** Which form that export is written in, and the toggle that changes it. */
  exportFormat: ExportFormat;
  onExportFormatChange: (format: ExportFormat) => void;
}

export function SettingsPanel({
  config,
  region,
  fileName,
  locked,
  generating,
  progress = "",
  successMessage,
  onRegionChange,
  onFileNameChange,
  onResetFileName,
  onGenerate,
  scopes,
  scopeId,
  onScopeChange,
  exportFormat,
  onExportFormatChange,
}: Props) {
  return (
    <section className={`side-panel ${locked ? "locked" : ""}`} aria-disabled={locked}>
      <h3 className="side-panel-title">
        <IconLayers size={13} /> Project settings
      </h3>

      <div className="field-group">
        <label htmlFor="regionSelect">Region</label>
        <select
          id="regionSelect"
          value={region}
          disabled={locked}
          onChange={(event) => onRegionChange(event.target.value)}
        >
          <option value="">— choose —</option>
          {config.regions.map((r) => (
            <option key={r.key} value={r.key}>
              {r.label}
            </option>
          ))}
        </select>
      </div>

      {/* "Set selected pins to one study" used to sit here. It is over the
          Location details list now (DEV-376), beside the ticks that choose its
          pins — see BulkPinActions. */}

      {/* Google Earth's "Save Place As" writes the node selected in the Places
          panel and everything beneath it — one file, one heading, or the whole
          of My Places. This is that choice, made here rather than by clicking a
          row: a row's label already belongs to its checkbox, and one that meant
          two things depending on where you clicked would be worse than a
          control that says plainly what it is about to write. */}
      <div className="field-group">
        <label htmlFor="exportScope">What to export</label>
        <select
          id="exportScope"
          value={scopeId}
          disabled={locked || scopes.length === 0}
          onChange={(event) => onScopeChange(event.target.value)}
        >
          {scopes.map((scope) => (
            <option key={scope.id} value={scope.id}>
              {scope.label} — {scope.summary}
            </option>
          ))}
        </select>
      </div>

      {/* One template, whatever the region: MAP_(Firm)_(Client Name)_
          (City/State)_(Dates)_v#. Type over the placeholders — reset puts the
          template back, and it is the same template to come back to
          everywhere, so an analyst who moves between regions never has to
          learn a second convention (DEV-354). */}
      <div className="field-group">
        <label htmlFor="outFileName">Output filename</label>
        <div className="filename-row">
          <input
            id="outFileName"
            type="text"
            value={fileName}
            disabled={locked}
            onChange={(event) => onFileNameChange(event.target.value)}
          />
          <button
            className="icon-btn"
            title="Reset to the standard template"
            aria-label="Reset filename to the standard template"
            disabled={locked}
            onClick={onResetFileName}
          >
            <IconRotateCcw size={14} />
          </button>
        </div>
        <p className="hint">
          Type this job’s own details over the placeholders — firm, client, city
          and state, date or dates — and end with the version: v1, v2, and so
          on. The {exportFormat.toUpperCase()} is saved under this name.
        </p>
      </div>

      {/* Keep every format visible and the selection aligned with config order. */}
      <div className="field-group">
        <span className="field-label" id="exportFormatLabel">
          Export format
        </span>
        <div
          className="format-toggle"
          role="group"
          aria-labelledby="exportFormatLabel"
          aria-describedby="exportFormatHint"
        >
          <span
            className="format-toggle-selection"
            aria-hidden="true"
            style={{
              width: `calc((100% - 8px) / ${config.exportFormats.length})`,
              transform: `translateX(${Math.max(0, config.exportFormats.indexOf(exportFormat)) * 100}%)`,
            }}
          />
          {config.exportFormats.map((format) => {
            const chosen = exportFormat === format;
            return (
              <button
                key={format}
                type="button"
                className={chosen ? "is-active" : ""}
                aria-pressed={chosen}
                disabled={locked}
                onClick={() => onExportFormatChange(format)}
              >
                <span className="format-toggle-check" aria-hidden="true">
                  <IconCheck size={13} />
                </span>
                {format.toUpperCase()}
              </button>
            );
          })}
        </div>
        <p className="hint" id="exportFormatHint">
          {exportFormat === "csv"
            ? "A table with one row per pin: its name, Custom ID, coordinates, city, county, state, streets, notes and counts. Whatever a pin's import left out is looked up from its coordinates."
            : "Same map either way — .kmz is zipped, .kml is the plain XML."}
        </p>
      </div>

      <button
        className="btn btn-gold btn-generate"
        disabled={locked || generating || !region}
        onClick={onGenerate}
      >
        {generating ? <IconSpinner size={15} /> : <IconDownload size={15} />}
        {generating
          ? progress || "Generating…"
          : `Generate & Download ${exportFormat.toUpperCase()}`}
      </button>

      {!locked && !region && (
        <p className="hint">Choose a region above to enable export.</p>
      )}

      {successMessage && (
        <div className="success-message export-success" role="status">
          <span className="success-check" aria-hidden="true"><IconCheck size={14} /></span>
          <span>{successMessage.replace(/^✓\s*/, "")}</span>
        </div>
      )}
    </section>
  );
}
