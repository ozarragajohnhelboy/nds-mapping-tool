import type { JSX } from "react";
import {
  areaUnitLabel,
  AREA_UNITS,
  canSaveRuler,
  convertArea,
  convertLength,
  formatMeasure,
  lengthUnitLabel,
  LENGTH_UNITS,
  rulerReadings,
  rulerShapeInfo,
  rulerVertices,
  RULER_SHAPES,
  type ElevationProfile,
  type ElevationSample,
  type RulerShape,
} from "../ruler";
import type { LatLon } from "../types";
import { IconRuler, IconSpinner, IconX } from "./icons";

/** How the ground reading is getting on. */
export type GroundState = "idle" | "measuring" | "ready" | "unavailable";

interface Props {
  /** Which tab is showing — the thing being measured. */
  shape: RulerShape;
  onShapeChange: (shape: RulerShape) => void;
  /** The points clicked on the map so far. */
  points: LatLon[];
  /** Where the pointer is over the map, while the trace is still open. This is
   *  what makes the readings move with the mouse. */
  cursor: LatLon | null;
  /** The terrain-following length of what has been clicked, once the elevation
   *  service has answered — see GroundState for the rest of the story. */
  ground: number | null;
  groundState: GroundState;
  /** What the elevation service said when it refused, if anything — printed
   *  under the advice, because the advice only fits one of the reasons. */
  groundError?: string;
  /** What the ground did along the line, for the profile. */
  profile: ElevationProfile | null;
  /** The samples behind that profile, drawn as the profile's chart. */
  samples: ElevationSample[];
  showProfile: boolean;
  onShowProfileChange: (on: boolean) => void;
  lengthUnitId: string;
  onLengthUnitChange: (id: string) => void;
  areaUnitId: string;
  onAreaUnitChange: (id: string) => void;
  /** Whether dragging the map still pans it while the ruler is armed. */
  mouseNavigation: boolean;
  onMouseNavigationChange: (on: boolean) => void;
  /** Keep the measured shape as an area or a path in the project. */
  onSave: () => void;
  /** Throw the measurement away and start again on the same tab. */
  onClear: () => void;
  /** Put the ruler away altogether. */
  onClose: () => void;
}

/**
 * The ruler, in the map's left-hand rail under Layers.
 *
 * Google Earth Pro's ruler is a floating dialog with six tabs, and the shape of
 * it is worth keeping: the tabs are the six questions an analyst measures a map
 * to answer, and the readings sit where the eye lands after a click. What is
 * not worth keeping is Earth's chrome — a Windows dialog dropped on this map
 * would read as a foreign object, the way a grey system checkbox would in the
 * Layers panel — nor its floating, which puts a window over the very ground it
 * is measuring. So it is a card in the rail that already owns that edge: the
 * same surface, border and shadow Places, Layers and Directions wear, stacked
 * under them, and out of the middle of the map entirely.
 *
 * It holds nothing at all. Every reading is derived from the points the map
 * reports, so there is no state here that could drift out of step with the
 * shape on the ground — clear the measurement and the panel empties itself,
 * switch tabs and it is the new tab's reading of the same click.
 */
export function RulerPanel({
  shape,
  onShapeChange,
  points,
  cursor,
  ground,
  groundState,
  groundError = "",
  profile,
  samples,
  showProfile,
  onShowProfileChange,
  lengthUnitId,
  onLengthUnitChange,
  areaUnitId,
  onAreaUnitChange,
  mouseNavigation,
  onMouseNavigationChange,
  onSave,
  onClear,
  onClose,
}: Props): JSX.Element {
  const info = rulerShapeInfo(shape);
  const vertices = rulerVertices(shape, points, cursor);
  const readings = rulerReadings(shape, vertices, ground);
  const saveable = canSaveRuler(shape, points);
  const measured = points.length > 0;
  // The elevation profile is Earth's own control, and it belongs to the tab
  // Earth puts it on. The two terrain tabs need the same lookup to read at all,
  // so they get the chart without being asked — it is the whole of what makes
  // them different from their flat counterparts.
  const offersProfile = shape === "path";
  const chartOn = (offersProfile && showProfile) || info.needsElevation;

  // Which row carries the dropdown: the first of each kind. The rest print the
  // unit as words, so a reading is never a bare number with no unit near it.
  let lengthPicked = false;
  let areaPicked = false;

  return (
    <section className="ruler-panel" aria-label="Ruler">
      <div className="ruler-head">
        <IconRuler size={14} />
        <div className="ruler-title">Ruler</div>
        <button
          type="button"
          className="icon-btn ruler-close"
          title="Close the ruler"
          aria-label="Close the ruler"
          onClick={onClose}
        >
          <IconX size={13} />
        </button>
      </div>

      <div className="ruler-tabs" role="tablist" aria-label="What to measure">
        {RULER_SHAPES.map((entry) => (
          <button
            key={entry.id}
            type="button"
            role="tab"
            id={`ruler-tab-${entry.id}`}
            aria-selected={entry.id === shape}
            aria-controls="ruler-readings"
            className={`ruler-tab ${entry.id === shape ? "is-active" : ""}`}
            title={entry.description}
            onClick={() => onShapeChange(entry.id)}
          >
            {entry.label}
          </button>
        ))}
      </div>

      <div
        className="ruler-body"
        role="tabpanel"
        id="ruler-readings"
        aria-labelledby={`ruler-tab-${shape}`}
      >
        <p className="ruler-lede">{info.description}</p>

        <dl className="ruler-readings">
          {readings.map((reading) => {
            const isLength = reading.kind === "length";
            const isArea = reading.kind === "area";
            // The first row of each kind owns the dropdown for that kind.
            const picker = (isLength && !lengthPicked) || (isArea && !areaPicked);
            if (isLength) lengthPicked = true;
            if (isArea) areaPicked = true;
            const shown =
              reading.value === null
                ? null
                : isLength
                  ? convertLength(reading.value, lengthUnitId)
                  : isArea
                    ? convertArea(reading.value, areaUnitId)
                    : reading.value;
            const unitWords = isLength
              ? lengthUnitLabel(lengthUnitId)
              : isArea
                ? areaUnitLabel(areaUnitId)
                : "degrees";
            return (
              <div className="ruler-row" key={reading.label}>
                <dt>{reading.label}:</dt>
                <dd className="ruler-value">{formatMeasure(shown)}</dd>
                {picker ? (
                  <dd className="ruler-unit">
                    <select
                      aria-label={`${reading.label} units`}
                      value={isLength ? lengthUnitId : areaUnitId}
                      onChange={(event) =>
                        isLength
                          ? onLengthUnitChange(event.target.value)
                          : onAreaUnitChange(event.target.value)
                      }
                    >
                      {(isLength ? LENGTH_UNITS : AREA_UNITS).map((unit) => (
                        <option key={unit.id} value={unit.id}>
                          {unit.label}
                        </option>
                      ))}
                    </select>
                  </dd>
                ) : (
                  <dd className="ruler-unit is-static">{unitWords}</dd>
                )}
              </div>
            );
          })}
        </dl>

        {/* Why a terrain row is empty, said once rather than as an em-dash the
            reader has to guess at. Only ever on the tabs that ask the elevation
            service anything. */}
        {(info.needsElevation || shape === "line" || chartOn) && groundState !== "ready" && (
          <div className={`ruler-note ${groundState === "unavailable" ? "is-warn" : ""}`}>
            {groundState === "measuring" ? (
              <p>
                <IconSpinner size={12} /> Reading the ground under the line…
              </p>
            ) : groundState === "unavailable" ? (
              <>
                <p>
                  No elevation data came back. Switch the <strong>Elevation API</strong> on
                  for this key in the Google Cloud console — under APIs &amp; Services →
                  Library — and allow it under the key’s API restrictions.
                </p>
                {groundError && <code className="ruler-note-said">{groundError}</code>}
              </>
            ) : (
              <p>Ground readings arrive once the line has both its ends placed.</p>
            )}
          </div>
        )}

        {offersProfile && (
          <label className="ruler-check">
            <input
              type="checkbox"
              checked={showProfile}
              onChange={(event) => onShowProfileChange(event.target.checked)}
            />
            Show Elevation Profile
          </label>
        )}

        {chartOn && profile && samples.length > 1 && (
          <ElevationChart profile={profile} samples={samples} unitId={lengthUnitId} />
        )}
      </div>

      <div className="ruler-foot">
        <label className="ruler-check" title="Uncheck to stop a drag from moving the map while you measure">
          <input
            type="checkbox"
            checked={mouseNavigation}
            onChange={(event) => onMouseNavigationChange(event.target.checked)}
          />
          Mouse Navigation
        </label>
        <div className="ruler-actions">
          <button
            type="button"
            className="btn btn-sm"
            disabled={!saveable}
            title={
              saveable
                ? "Keep this measurement as a path or an area in the project"
                : "Measure something first"
            }
            onClick={onSave}
          >
            Save
          </button>
          <button
            type="button"
            className="btn btn-sm"
            disabled={!measured}
            title="Throw this measurement away"
            onClick={onClear}
          >
            Clear
          </button>
        </div>
      </div>
    </section>
  );
}

/**
 * The ground under the line, drawn.
 *
 * A number for the climb says how much; the shape says where — which is what an
 * analyst is actually asking when they wonder whether a route is as flat as its
 * mileage suggests. Plotted against distance along the line rather than against
 * the sample index, so a profile does not stretch the gentle half of a line to
 * the same width as the steep half.
 */
function ElevationChart({
  profile,
  samples,
  unitId,
}: {
  profile: ElevationProfile;
  samples: ElevationSample[];
  unitId: string;
}): JSX.Element {
  const width = 100;
  const height = 34;
  // A dead-flat line has no range to scale against, so it is drawn down the
  // middle rather than dividing by zero into a blank chart.
  const span = profile.high - profile.low || 1;
  const step = width / (samples.length - 1);
  const points = samples
    .map((sample, i) => {
      const y = height - ((sample.metres - profile.low) / span) * height;
      return `${(i * step).toFixed(2)},${y.toFixed(2)}`;
    })
    .join(" ");
  const feet = (metres: number) => Math.round(metres / 0.3048).toLocaleString("en-US");
  const rise = unitId === "meters" || unitId === "kilometers";
  const say = (metres: number) => (rise ? `${Math.round(metres)} m` : `${feet(metres)} ft`);

  return (
    <figure className="ruler-profile">
      <svg viewBox={`0 0 ${width} ${height}`} preserveAspectRatio="none" aria-hidden="true">
        <polygon points={`0,${height} ${points} ${width},${height}`} className="ruler-profile-fill" />
        <polyline points={points} className="ruler-profile-line" />
      </svg>
      <figcaption>
        <span>
          {say(profile.low)} – {say(profile.high)}
        </span>
        <span title="Everything climbed, and everything descended, along the line">
          ▲ {say(profile.gain)} ▼ {say(profile.loss)}
        </span>
      </figcaption>
    </figure>
  );
}
