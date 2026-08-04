import { useState } from "react";
import type { AppConfig, PinType } from "../types";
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
  successMessage: string;
  onRegionChange: (key: string) => void;
  onFileNameChange: (value: string) => void;
  onResetFileName: () => void;
  onBulkApply: (type: PinType, otherColorKey: string, otherLabel: string) => void;
  onGenerate: () => void;
}

export function SettingsPanel({
  config,
  region,
  fileName,
  locked,
  selectedCount,
  generating,
  successMessage,
  onRegionChange,
  onFileNameChange,
  onResetFileName,
  onBulkApply,
  onGenerate,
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
            title="Reset to the region's template"
            aria-label="Reset filename to the region's template"
            disabled={locked || !region}
            onClick={onResetFileName}
          >
            <IconRotateCcw size={14} />
          </button>
        </div>
      </div>

      <button
        className="btn btn-gold btn-generate"
        disabled={locked || generating || !region}
        onClick={onGenerate}
      >
        {generating ? <IconSpinner size={15} /> : <IconDownload size={15} />}
        {generating ? "Generating…" : "Generate & Download KMZ"}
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
