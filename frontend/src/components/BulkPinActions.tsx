import { useState } from "react";
import type { AppConfig, PinType } from "../types";
import { IconTrash } from "./icons";

interface Props {
  config: AppConfig;
  /** How many pins are ticked in the list — what either action would change. */
  selectedCount: number;
  onBulkApply: (type: PinType, otherColorKey: string, otherLabel: string) => void;
  onDeleteSelected: () => void;
}

/**
 * What can be done to every ticked pin at once (DEV-376): set them all to one
 * study, or delete them. Sits directly above the Location details list, next
 * to the checkboxes that choose the pins — the study control used to be down
 * in Configure & Export, a sidebar away from the ticks it acted on.
 *
 * Only ticked pins take part. A pin open for editing, or picked on the map, is
 * not "selected" here unless its own box is ticked too, and with nothing
 * ticked both actions are greyed out rather than guessing at what was meant.
 * The count beside them says how many pins either would change.
 */
export function BulkPinActions({ config, selectedCount, onBulkApply, onDeleteSelected }: Props) {
  const [bulkType, setBulkType] = useState<"" | PinType>("");
  const [bulkColor, setBulkColor] = useState(config.defaultOtherKey);
  const [bulkLabel, setBulkLabel] = useState("");
  const none = selectedCount === 0;

  const applyBulk = () => {
    if (!bulkType) return;
    onBulkApply(bulkType, bulkColor, bulkLabel.trim());
    setBulkType("");
    setBulkLabel("");
    setBulkColor(config.defaultOtherKey);
  };

  return (
    <div className="pin-panel-bulk" role="group" aria-label="Bulk actions for selected pins">
      <div className="field-group">
        <label htmlFor="bulkTypeSelect">Set selected pins to one study</label>
        <div className="bulk-row">
          <select
            id="bulkTypeSelect"
            className="mini-select"
            value={bulkType}
            disabled={none}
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
            type="button"
            className="btn btn-primary btn-sm"
            disabled={none || !bulkType}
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
                  disabled={none}
                  onClick={() => setBulkColor(preset.key)}
                />
              ))}
            </div>
            <input
              type="text"
              className="mini-input"
              placeholder="Label (optional — defaults to OTHER)"
              aria-label="Bulk pin label"
              value={bulkLabel}
              disabled={none}
              onChange={(event) => setBulkLabel(event.target.value)}
            />
          </>
        )}
      </div>
      <div className="pin-panel-bulk-foot">
        <button
          type="button"
          className="btn btn-outline-danger btn-xs"
          disabled={none}
          onClick={onDeleteSelected}
        >
          <IconTrash size={12} /> Delete selected pins
        </button>
        <span className={`selected-count ${none ? "" : "has-selection"}`} aria-live="polite">
          {selectedCount} selected
        </span>
      </div>
    </div>
  );
}
