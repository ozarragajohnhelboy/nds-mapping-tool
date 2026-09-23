import { useState } from "react";
import type { AppConfig, ExportFormat, PinType } from "../types";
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
  selectedCount: number;
  generating: boolean;
  /** What the export is doing while it runs, when there is more to say than
   *  "Generating…" — a CSV's lookups counting through the pins. */
  progress?: string;
  successMessage: string;
  onRegionChange: (key: string) => void;
  onFileNameChange: (value: string) => void;
  onResetFileName: () => void;
  onBulkApply: (type: PinType, otherColorKey: string, otherLabel: string) => void;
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
  selectedCount,
  generating,
  progress = "",
  successMessage,
  onRegionChange,
  onFileNameChange,
  onResetFileName,
  onBulkApply,
  onGenerate,
  scopes,
  scopeId,
  onScopeChange,
  exportFormat,
  onExportFormatChange,
}: Props) {
  const [bulkType, setBulkType] = useState<"" | PinType>("");
  const [bulkColor, setBulkColor] = useState(config.defaultOtherKey);
  const [bulkLabel, setBulkLabel] = useState("");

  const applyBulk = () => {
    if (!bulkType) return;
    onBulkApply(bulkType, bulkColor, bulkLabel.trim());
    setBulkType("");
    setBulkLabel("");
    setBulkColor(config.defaultOtherKey);
  };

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

      <div className="field-group">
        <label htmlFor="bulkTypeSelect">Set selected pins to one study</label>
        <div className="bulk-row">
          <select
            id="bulkTypeSelect"
            value={bulkType}
            disabled={locked}
            onChange={(event) => setBulkType(event.target.value as "" | PinType)}
          >
            <option value="">— choose —</option>
            <option value="TMC">TMC</option>
            <option value="ATR">ATR</option>
            <option value="DWY">DWY</option>
            <option value="OTHER">OTHER</option>
            {/* The way back out of a bulk change applied to the wrong pins:
                unassigned restores the names they were uploaded with. */}
            <option value="SOURCE">— unassigned —</option>
          </select>
          <button
            className="btn btn-primary"
            disabled={locked || !bulkType || selectedCount === 0}
            onClick={applyBulk}
          >
            Apply
          </button>
        </div>
        {bulkType === "OTHER" && (
          <>
            <div className="swatch-row" role="radiogroup" aria-label="Bulk pin color">
              {config.otherPinPresets.map((preset) => (
                <button
                  key={preset.key}
                  type="button"
                  role="radio"
                  aria-checked={bulkColor === preset.key}
                  className={`swatch ${bulkColor === preset.key ? "selected" : ""}`}
                  style={{ background: preset.hex }}
                  title={preset.label}
                  onClick={() => setBulkColor(preset.key)}
                />
              ))}
            </div>
            <input
              type="text"
              className="mini-input"
              placeholder="Label (optional — defaults to OTHER)"
              value={bulkLabel}
              onChange={(event) => setBulkLabel(event.target.value)}
            />
          </>
        )}
        <p className="hint">
          {selectedCount > 0
            ? `Applies to the ${selectedCount} selected pin${
                selectedCount !== 1 ? "s" : ""
              }. Tick pins in the list (or use “Select all”) to change the selection. You can still change individual pins afterward.`
            : "Tick pins in the Location details list (or use “Select all”) to choose which pins this applies to."}
        </p>
      </div>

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
