import type { JSX } from "react";
import type { PricingIcons, PricingItem } from "../pricingMap";
import { IconFolder, IconPin } from "./icons";

/**
 * `#rrggbb` at an opacity, as CSS. The pricing map's colours arrive as a hex
 * and an opacity apiece (see reference_layer._kml_color), and a glyph wants
 * the two together.
 */
function rgba(hex: string | undefined, alpha: number): string | null {
  const match = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hex ?? "");
  if (!match) return null;
  const [red, green, blue] = match.slice(1).map((pair) => parseInt(pair, 16));
  return `rgba(${red}, ${green}, ${blue}, ${Math.min(Math.max(alpha, 0), 1)})`;
}

/**
 * A thin dark edge under every glyph, so a tier drawn in white or pale yellow
 * — plenty of them are — still reads against the panel in either theme.
 */
const CASING = "rgba(0, 0, 0, 0.38)";

/** An open line through three points in the line's own colour, on a casing:
 *  IconPath's shape, filled in. */
function LineGlyph({ color }: { color: string }): JSX.Element {
  const d = "M4 18c4.5 0 3.5-9 8-9s3.5 6.5 8 6.5";
  return (
    <svg width={14} height={14} viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path d={d} stroke={CASING} strokeWidth={5.5} strokeLinecap="round" strokeLinejoin="round" />
      <path d={d} stroke={color} strokeWidth={3} strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

/** A small ring in the area's own fill and outline: IconPolygon's shape,
 *  painted the way the tier is. Hollow for a tier drawn as a hoop. */
function AreaGlyph({ fill, stroke }: { fill: string; stroke: string }): JSX.Element {
  const d = "M4 7 12 3l8 5-3 10H7L4 7Z";
  return (
    <svg width={14} height={14} viewBox="0 0 24 24" aria-hidden="true">
      <path d={d} fill={fill} stroke={CASING} strokeWidth={4.5} strokeLinejoin="round" />
      <path d={d} fill="none" stroke={stroke} strokeWidth={2.4} strokeLinejoin="round" />
    </svg>
  );
}

/**
 * What an item of the pricing map is drawn with in the tree: what it looks
 * like on the map, the way Google Earth's own Places tree shows a placemark.
 *
 * A point wears its own icon — the very paddle or pushpin the map draws — so
 * the Knoxville hub in the tree is recognisably the Knoxville hub on the map.
 * A line and an area wear a glyph in their own colours, which is what tells a
 * tier's polygon from the outline drawn round it when the file gives both the
 * same name.
 */
function PricingItemIcon({ item }: { item: PricingItem }): JSX.Element {
  const style = item.style ?? {};
  if (item.shape === "point") {
    return style.icon ? (
      // Decorative: the row's name says what it is. No alt text, so a broken
      // link draws nothing rather than a torn-picture glyph.
      <img className="layer-icon-image" src={style.icon} alt="" width={14} height={14} draggable={false} />
    ) : (
      <IconPin size={13} />
    );
  }
  // The map falls back the same way when a shape has no stroke of its own.
  const strokeHex = style.strokeColor ?? style.fillColor;
  const stroke = rgba(strokeHex, style.strokeOpacity ?? 1) ?? "currentColor";
  if (item.shape === "line") return <LineGlyph color={stroke} />;
  // Stronger than the map's damped wash (see MapCanvas's REFERENCE_FILL_DAMPING),
  // since a swatch this small has to say which colour it is at a glance.
  const fillOpacity = style.fillOpacity ?? 0.25;
  const fill =
    fillOpacity === 0
      ? "none"
      : rgba(style.fillColor ?? strokeHex, Math.max(fillOpacity, 0.45)) ?? "none";
  return <AreaGlyph fill={fill} stroke={stroke} />;
}

/** The pricing map's rows, as the Layers panel draws them. */
export const PRICING_TREE_ICONS: PricingIcons = {
  folder: () => <IconFolder size={13} />,
  item: (item) => <PricingItemIcon item={item} />,
};
