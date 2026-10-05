/** Minimal inline icon set (16px stroke icons) — no icon library dependency. */
import type { JSX } from "react";

interface IconProps {
  size?: number;
  className?: string;
}

function base(
  path: JSX.Element,
  { size = 16, className }: IconProps,
  viewBox = "0 0 24 24",
): JSX.Element {
  return (
    <svg
      width={size}
      height={size}
      viewBox={viewBox}
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden="true"
    >
      {path}
    </svg>
  );
}

export const IconPin = (p: IconProps) =>
  base(
    <>
      <path d="M20 10c0 6-8 12-8 12s-8-6-8-12a8 8 0 0 1 16 0Z" />
      <circle cx="12" cy="10" r="3" />
    </>,
    p,
  );

export const IconPolygon = (p: IconProps) =>
  base(
    <>
      <path d="M4 7 12 3l8 5-3 10H7L4 7Z" />
      <circle cx="4" cy="7" r="1.4" />
      <circle cx="12" cy="3" r="1.4" />
      <circle cx="20" cy="8" r="1.4" />
      <circle cx="17" cy="18" r="1.4" />
      <circle cx="7" cy="18" r="1.4" />
    </>,
    p,
  );

/** IconPolygon's square sibling — the polygon tool's "Draw a square", a ring
 *  with a handle on each corner like the one it hangs off. */
export const IconSquare = (p: IconProps) =>
  base(
    <>
      <rect x="5" y="5" width="14" height="14" />
      <circle cx="5" cy="5" r="1.4" />
      <circle cx="19" cy="5" r="1.4" />
      <circle cx="19" cy="19" r="1.4" />
      <circle cx="5" cy="19" r="1.4" />
    </>,
    p,
  );

/** An open line through three points — the counterpart to IconPolygon's closed
 *  ring, matching Google Earth's own Add Path / Add Polygon pairing. */
export const IconPath = (p: IconProps) =>
  base(
    <>
      <path d="M4 18c4.5 0 3.5-9 8-9s3.5 6.5 8 6.5" />
      <circle cx="4" cy="18" r="1.6" />
      <circle cx="12" cy="9" r="1.6" />
      <circle cx="20" cy="15.5" r="1.6" />
    </>,
    p,
  );

/** A movie camera — the app's stand-in for Google Earth's stock "movies" icon,
 *  which is what a camera marker actually draws with on the map and in the export. */
export const IconCamera = (p: IconProps) =>
  base(
    <>
      <rect x="2" y="11" width="14" height="9" rx="2" />
      <circle cx="6.5" cy="6.5" r="3.3" />
      <circle cx="13.5" cy="6.5" r="3.3" />
      <path d="M16 14.2 21 11.5v9L16 17.8Z" />
    </>,
    p,
  );

/** A sticker: the tool that stamps one of Google Earth's own icons onto the
 *  map. A star inside a rounded tile rather than another pin outline — the pin
 *  tool and the camera tool already take those shapes, and this one is about
 *  the picture being stamped, not the point underneath it. */
export const IconSticker = (p: IconProps) =>
  base(
    <>
      <rect x="3" y="3" width="18" height="18" rx="4" />
      <path d="M12 7.6l1.42 2.88 3.18.46-2.3 2.24.54 3.17L12 14.85l-2.84 1.5.54-3.17-2.3-2.24 3.18-.46Z" />
    </>,
    p,
  );

export const IconSearch = (p: IconProps) =>
  base(
    <>
      <circle cx="11" cy="11" r="7" />
      <path d="m21 21-4.3-4.3" />
    </>,
    p,
  );

export const IconUpload = (p: IconProps) =>
  base(
    <>
      <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
      <path d="m17 8-5-5-5 5" />
      <path d="M12 3v12" />
    </>,
    p,
  );

export const IconDownload = (p: IconProps) =>
  base(
    <>
      <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
      <path d="m7 10 5 5 5-5" />
      <path d="M12 15V3" />
    </>,
    p,
  );

export const IconTrash = (p: IconProps) =>
  base(
    <>
      <path d="M3 6h18" />
      <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6" />
      <path d="M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" />
      <path d="M10 11v6" />
      <path d="M14 11v6" />
    </>,
    p,
  );

export const IconX = (p: IconProps) =>
  base(
    <>
      <path d="M18 6 6 18" />
      <path d="m6 6 12 12" />
    </>,
    p,
  );

export const IconPlus = (p: IconProps) =>
  base(
    <>
      <path d="M12 5v14" />
      <path d="M5 12h14" />
    </>,
    p,
  );

export const IconList = (p: IconProps) =>
  base(
    <>
      <path d="M8 6h13" />
      <path d="M8 12h13" />
      <path d="M8 18h13" />
      <path d="M3 6h.01" />
      <path d="M3 12h.01" />
      <path d="M3 18h.01" />
    </>,
    p,
  );

/** A drag handle: two columns of dots, the shape every reorderable row wears.
 *  Dots rather than the usual bars, so it reads as "pick this up" beside the
 *  stroked icons around it rather than as another line of text. */
export const IconGrip = (p: IconProps) =>
  base(
    <>
      <circle cx="9" cy="6" r="1.3" fill="currentColor" stroke="none" />
      <circle cx="15" cy="6" r="1.3" fill="currentColor" stroke="none" />
      <circle cx="9" cy="12" r="1.3" fill="currentColor" stroke="none" />
      <circle cx="15" cy="12" r="1.3" fill="currentColor" stroke="none" />
      <circle cx="9" cy="18" r="1.3" fill="currentColor" stroke="none" />
      <circle cx="15" cy="18" r="1.3" fill="currentColor" stroke="none" />
    </>,
    p,
  );

export const IconChevronLeft = (p: IconProps) =>
  base(<path d="m15 18-6-6 6-6" />, p);

export const IconChevronRight = (p: IconProps) =>
  base(<path d="m9 18 6-6-6-6" />, p);

export const IconChevronDown = (p: IconProps) =>
  base(<path d="m6 9 6 6 6-6" />, p);

/** The map-tools menu trigger — a crosshair reads as "act on the map". */
export const IconTarget = (p: IconProps) =>
  base(
    <>
      <circle cx="12" cy="12" r="8" />
      <circle cx="12" cy="12" r="2.5" />
      <path d="M12 2v3" />
      <path d="M12 19v3" />
      <path d="M2 12h3" />
      <path d="M19 12h3" />
    </>,
    p,
  );

export const IconLock = (p: IconProps) =>
  base(
    <>
      <rect width="18" height="11" x="3" y="11" rx="2" />
      <path d="M7 11V7a5 5 0 0 1 10 0v4" />
    </>,
    p,
  );

export const IconCheck = (p: IconProps) => base(<path d="M20 6 9 17l-5-5" />, p);

export const IconAlert = (p: IconProps) =>
  base(
    <>
      <path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3Z" />
      <path d="M12 9v4" />
      <path d="M12 17h.01" />
    </>,
    p,
  );

export const IconInfo = (p: IconProps) =>
  base(
    <>
      <circle cx="12" cy="12" r="10" />
      <path d="M12 16v-4" />
      <path d="M12 8h.01" />
    </>,
    p,
  );

export const IconRotateCcw = (p: IconProps) =>
  base(
    <>
      <path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8" />
      <path d="M3 3v5h5" />
    </>,
    p,
  );

export const IconRotateCw = (p: IconProps) =>
  base(
    <>
      <path d="M21 12a9 9 0 1 1-2.64-6.36L21 8" />
      <path d="M21 3v5h-5" />
    </>,
    p,
  );

export const IconLayers = (p: IconProps) =>
  base(
    <>
      <path d="m12 2 8.5 4.5-8.5 4.5L3.5 6.5 12 2Z" />
      <path d="m3.5 12 8.5 4.5 8.5-4.5" />
      <path d="m3.5 17 8.5 4.5 8.5-4.5" />
    </>,
    p,
  );

/** A folder — a group of layers in the layers panel, never a single layer. */
export const IconFolder = (p: IconProps) =>
  base(<path d="M3 7.5A1.5 1.5 0 0 1 4.5 6h4l2 2.5h7A1.5 1.5 0 0 1 19 10v7.5A1.5 1.5 0 0 1 17.5 19h-13A1.5 1.5 0 0 1 3 17.5v-10Z" />, p);

/** The folder above with a plus inside it — "make a folder here". */
export const IconFolderPlus = (p: IconProps) =>
  base(
    <>
      <path d="M3 7.5A1.5 1.5 0 0 1 4.5 6h4l2 2.5h7A1.5 1.5 0 0 1 19 10v7.5A1.5 1.5 0 0 1 17.5 19h-13A1.5 1.5 0 0 1 3 17.5v-10Z" />
      <path d="M11 12v5" />
      <path d="M8.5 14.5h5" />
    </>,
    p,
  );

/** A luggage tag — the name chips the map draws beside its markers. */
export const IconTag = (p: IconProps) =>
  base(
    <>
      <path d="M20.5 12.5 12 21 3 12V3h9l8.5 9.5Z" />
      <circle cx="7.5" cy="7.5" r="1.4" />
    </>,
    p,
  );

/** A dashed boundary — the basemap's administrative borders. */
export const IconBorder = (p: IconProps) =>
  base(<path d="M4 20V9l5-5 5 4 6-2v10l-6 2-5-4-5 6Z" strokeDasharray="3.5 2.5" />, p);

/** A road running into the distance, centre line and all. */
export const IconRoad = (p: IconProps) =>
  base(
    <>
      <path d="M8.5 3 5 21" />
      <path d="M15.5 3 19 21" />
      <path d="M12 4v3" />
      <path d="M12 10.5v3" />
      <path d="M12 17v3" />
    </>,
    p,
  );

/** Two peaks — the shaded-relief basemap. */
export const IconTerrain = (p: IconProps) =>
  base(<path d="M2 19h20L14.5 7l-4 6-2.5-3L2 19Z" />, p);

/** A ruler laid on the diagonal — the mileage a pin has been measured at. */
export const IconRuler = (p: IconProps) =>
  base(
    <>
      <path d="M15.5 2.5 21.5 8.5 8.5 21.5 2.5 15.5 15.5 2.5Z" />
      <path d="m6 12 2 2" />
      <path d="m9 9 2 2" />
      <path d="m12 6 2 2" />
    </>,
    p,
  );

export const IconSpinner = (p: IconProps) =>
  base(<path d="M21 12a9 9 0 1 1-6.22-8.56" />, {
    ...p,
    className: `spin ${p.className ?? ""}`,
  });

export const IconSun = (p: IconProps) =>
  base(
    <>
      <circle cx="12" cy="12" r="4" />
      <path d="M12 2v2" />
      <path d="M12 20v2" />
      <path d="m4.93 4.93 1.41 1.41" />
      <path d="m17.66 17.66 1.41 1.41" />
      <path d="M2 12h2" />
      <path d="M20 12h2" />
      <path d="m6.34 17.66-1.41 1.41" />
      <path d="m19.07 4.93-1.41 1.41" />
    </>,
    p,
  );

export const IconMoon = (p: IconProps) =>
  base(<path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79Z" />, p);

export const IconUser = (p: IconProps) =>
  base(
    <>
      <circle cx="12" cy="8" r="4" />
      <path d="M4 21c0-4 3.6-6.5 8-6.5s8 2.5 8 6.5" />
    </>,
    p,
  );

/**
 * How far round a straight-ahead arrow is turned to point the way a maneuver
 * goes, in degrees clockwise.
 *
 * One arrow turned, rather than nine drawn. A junction icon set normally draws
 * each turn as its own glyph — a hooked stem for a sharp left, a kinked one for
 * a slight left — and at 14px in a list that detail is the first thing to go,
 * leaving nine shapes that differ mostly in where a stroke ends. An arrow that
 * simply points where you are about to go survives the size, and the sentence
 * beside it carries every distinction the shape would have been making.
 */
const TURN_ANGLE: Record<string, number> = {
  straight: 0,
  "slight-right": 45,
  right: 90,
  "sharp-right": 135,
  "sharp-left": -135,
  left: -90,
  "slight-left": -45,
};

/**
 * The arrow beside one turn-by-turn step.
 *
 * Three maneuvers are not turns and so are not arrows: leaving is a dot on the
 * spot you start from, arriving is the pin the whole route is aimed at, and a
 * roundabout is the one junction whose shape *is* the instruction. Everything
 * else is the straight-ahead arrow, turned.
 */
export const IconManeuver = ({ turn, ...p }: IconProps & { turn: string }) => {
  if (turn === "depart") {
    return base(
      <>
        <circle cx="12" cy="12" r="3.5" />
        <circle cx="12" cy="12" r="8" strokeOpacity="0.35" />
      </>,
      p,
    );
  }
  if (turn === "arrive") {
    return base(
      <>
        <path d="M18 10c0 4.5-6 10-6 10s-6-5.5-6-10a6 6 0 0 1 12 0Z" />
        <circle cx="12" cy="10" r="2" />
      </>,
      p,
    );
  }
  if (turn === "uturn") {
    return base(
      <>
        <path d="M8 20v-8a4 4 0 0 1 8 0v5" />
        <path d="m13 14 3 3 3-3" />
      </>,
      p,
    );
  }
  if (turn === "roundabout") {
    return base(
      <>
        <circle cx="11" cy="10" r="4" />
        <path d="M11 20v-6" />
        <path d="M15 10h5" />
        <path d="m18 7 3 3-3 3" />
      </>,
      p,
    );
  }
  return base(
    <g transform={`rotate(${TURN_ANGLE[turn] ?? 0} 12 12)`}>
      <path d="M12 21V6" />
      <path d="m6 12 6-6 6 6" />
    </g>,
    p,
  );
};
