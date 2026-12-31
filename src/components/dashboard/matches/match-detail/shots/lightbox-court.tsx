"use client";

import {
  memo,
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type PointerEvent,
  type ReactNode,
} from "react";
import { useDismissOnNextPress } from "@/hooks/use-long-press";
import { cn } from "@/lib/utils";
import {
  ZONES,
  ZONE_NAME,
  type ZoneKey,
  type ZoneStats,
} from "@/lib/data/serve-zones";
import {
  CHART_READOUT_CLASS,
  ChartReadoutBody,
} from "@/components/dashboard/matches/match-detail/chart-readout";
import {
  DARK_READOUT_CLASS,
  DARK_READOUT_STYLE,
} from "@/components/dashboard/matches/match-detail/chart-tooltip";
import { SectionZoneLayer } from "./court-section-zones";
import { ZoneDivider } from "./zone-parts";
import { ACE_STAR_FILL, ACE_STAR_RADIUS_RATIO } from "./court-art";
import {
  approachLaneText,
  approachLeftLaneSide,
  courtSectionsFor,
  sectionRect,
  sectionStatRow,
  type CourtSection,
  type SectionRect,
} from "./court-sections";
import {
  APRON_FILL,
  COURT_FILL,
  LINE_COLOR,
  MARKER_INK,
  outcomeColor,
  WORD_INK,
  zoneFill,
  ZONE_WASH,
} from "./court-colors";
import {
  VIEWER_APPROACH_FRAME,
  VIEWER_COURT,
  VIEWER_NEAR_FRAME,
  projectViewerDot,
  starPoints,
  trianglePointsFor,
  viewerArtPoint,
  viewerBandEdges,
  zoneCellX,
  zoneShade,
  type FrameCut,
} from "./court-geometry";
import type { PanZoom, Size } from "./pan-zoom";
import {
  BAND_WASH_TRANSITION,
  bandSpan,
  COURT_LABEL_OPACITY,
  COURT_LABEL_SIZE,
  COURT_LABEL_TRACKING,
  COURT_SIDE_LABEL_OPACITY,
  BandNameShapes,
  VizBandsOverlay,
  type VizBandsOverlayProps,
} from "./viz-bands-overlay";
import {
  buildMarkReadout,
  buildReadout,
  buildZoneReadout,
  statRowTooltip,
  ZONE_READOUT_H,
  ZONE_READOUT_W,
  HIT_FROM_LABEL,
  LANDED_LABEL,
  NO_VIDEO_LABEL,
  placeApronReadout,
  placeReadout,
  WATCH_POINT_LABEL,
  type MarkReadout,
  type PairPart,
} from "./viz-readout";
import type { DistanceUnit } from "@/lib/format/distance";
import { heatCourtSpot, rowTotals, spotReadout } from "./court-spot";
import { HeatLayer } from "./heat-layer";
import { buildHeatField, spotAt } from "./heat-field";
import { nextMarkIndex } from "./viz-mark-roving";
import { bandKindFor, isPlacementCut } from "./cut-kinds";
import type { Hand } from "../match-filters/shot-geometry";
import type { ApproachLane, ApproachWing } from "../match-filters/approach";
import {
  CONTACT_GROUP_KEY,
  defaultCourtEnds,
  type Chart,
  type CourtEnds,
  type Cut,
  type VizDot,
  type VizFilters,
} from "./viz-model";

/**
 * The lightbox's court (once the fullscreen viewer's, Phase 2A) — one
 * upright, full-length court drawn from `VIEWER_COURT`, inside a pan/zoom
 * layer the lightbox (`viz-lightbox.tsx`) drives through `use-pan-zoom.ts`.
 *
 * It is NOT `court-art.tsx`: that component draws the two in-shell frames
 * (the cropped serve half, the rotated landscape return frame), each with its
 * own group transforms, sized to fit a card. The viewer needs a single stable
 * frame that survives a cut change so pan/zoom has something continuous to
 * operate on. What the two DO share is what they count: one heat map
 * (`heat-field.ts`) and one zone shade (`zoneShade`), so a card and the court it
 * opens cannot disagree.
 *
 * ── How the zoom is applied (fix round 1) ───────────────────────────────────
 *
 * Round 1 put `transform: translate() scale(z)` on the wrapping HTML div. That
 * rasterises the SVG once at 595x948 and then stretches the bitmap, so the art
 * goes soft at 320% and `vector-effect="non-scaling-stroke"` — which the
 * handoff calls out explicitly — is inert, because from the SVG's point of
 * view nothing ever scaled.
 *
 * So: the wrapper is TRANSLATED only, and the zoom is the `<svg>` element's
 * own width/height (`artPx * z`) with the `viewBox` held fixed. The browser
 * re-renders the vectors at the real device size — crisp at any zoom — and
 * `non-scaling-stroke` now has a CTM to opt out of, so lines and mark outlines
 * keep a constant device thickness instead of fattening.
 *
 * Two consequences the rest of this file honours:
 * - anything positioned in ART-pixel space alongside the svg multiplies by
 *   `z` itself, and needs no counter-scale — it lives outside the scaled svg
 *   and renders at its natural CSS size;
 * - the readout is a sibling of the translated layer, in STAGE pixels, so it
 *   paints above the viewer's chrome slabs and is clamped to the stage itself;
 * - the marks' own coordinates are viewBox units and do NOT depend on `z` or
 *   on the pan, which is what lets `MarkLayer` be `memo`'d away from both.
 */

/** A Statistics row's place on the court: a serve zone, a band, or one of
 *  the Approaches cut's three lanes (the far court's thirds). */
export type CourtOutline =
  | { kind: "zone"; key: ZoneKey }
  | {
      kind: "band";
      band: "depth" | "contact";
      dividersFt: number[];
      index: number;
    }
  /** `deep`: only that side of the service line. */
  | { kind: "lane"; lane: ApproachLane; deep?: boolean };

/**
 * A Statistics row the court has pinned (plan §8): a depth or contact band's
 * row in the `depth` group, or an approach lane's in `approach-to`.
 */
export interface CourtPinnedRow {
  group: string;
  row: string;
}

/** Where a court click landed, so the host can tell a click from a drag. */
export interface CourtClick {
  clientX: number;
  clientY: number;
}

/** What a click on the court pinned: a band (by its `BandRow.key`) or an
 *  approach lane. Never a filter — it outlines, and nothing else. */
type CourtPin =
  | { kind: "band"; band: "depth" | "contact"; key: string }
  | { kind: "lane"; lane: ApproachLane; deep?: boolean };

/**
 * The opponent's wing a lane faces, by which way the apron names its thirds
 * (`approachLaneText`): `true` puts their forehand on the hitter's left. A
 * court whose thirds read "Left · Right" (`null`, several hands) has no one
 * wing for an outer lane — its "Approach to" rows each mix both thirds.
 */
function laneWing(
  lane: ApproachLane,
  leftIsForehand: boolean | null,
): ApproachWing | null {
  if (lane === "middle") return "middle";
  if (leftIsForehand === null) return null;
  return (lane === "left") === leftIsForehand ? "forehand" : "backhand";
}

/* ── Type inside the art ─────────────────────────────────────────────────── */
// Every word on this court is set in one style — `COURT_LABEL_*`
// (`viz-bands-overlay.tsx`): mono caps at one size with an even
// tracking, at 78–90% ink. They are SVG attributes in viewBox units, so
// they scale with the art (and are not the type scale
// `scripts/check-design-drift.mjs` polices).

// Fix round 1: derived from `VIEWER_COURT` rather than transcribed from the
// frame's absolute coordinates, so moving the court moves its labels with it.
// The gaps are the handoff's own spacing, measured off its numbers:
// 112 = farServiceY - 4.5, 5 = farBaselineY - 9.
const ZONE_LABEL_Y = VIEWER_COURT.farServiceY - 4.5;
const COURT_SIDE_LABEL_Y = VIEWER_COURT.farBaselineY - 9;
// The two service boxes' own centres — the frame's hand-entered 213 / 307.
const DEUCE_LABEL_X = (VIEWER_COURT.singlesLeft + VIEWER_COURT.centreX) / 2;
const AD_LABEL_X = (VIEWER_COURT.centreX + VIEWER_COURT.singlesRight) / 2;

// The court's side words: Approaches' wing names just past the far baseline
// and Both's "Placement" / "Contact" — always beside the court, never on
// it. Like every court word they are in court units at one size
// (`COURT_LABEL_SIZE`), so they are part of the court: the same size on it in
// every view, smaller as it zooms out. A line's box runs about an ascent above
// its baseline and a descent below it (`--font-mono`'s metrics, rounded up).
const APRON_FONT_ASCENT = 1.05;
const APRON_FONT_DESCENT = 0.3;

/** The wing names' baseline: held off the far baseline by the serve chart's
 *  own gap, so "Their FH" and "Deuce court" sit at one height. */
const APPROACH_LANE_Y = COURT_SIDE_LABEL_Y;
/** How far a lane's hit area runs past the top of its wing name. */
const LANE_HIT_PAD = 2.4;

/**
 * Both's two words, centred on the court: "Placement" at the top of the
 * frame and "Contact" at its bottom, with Approaches' wing names between
 * "Placement" and the far baseline. In the band names' type and size.
 */
const END_WORD_INSET = 5.5;
/** How far the marks are cut back round a word, in court units, so a word set
 *  over a crowd of marks still reads. */
const END_WORD_HALO = 5;
const NEAR_FRAME_BOTTOM = VIEWER_NEAR_FRAME.minY + VIEWER_NEAR_FRAME.h;
const BOTH_FRAME_BOTTOM = VIEWER_APPROACH_FRAME.minY + VIEWER_APPROACH_FRAME.h;

const PLACEMENT_WORD_Y =
  VIEWER_APPROACH_FRAME.minY +
  END_WORD_INSET +
  APRON_FONT_ASCENT * COURT_LABEL_SIZE;
const CONTACT_WORD_Y =
  BOTH_FRAME_BOTTOM - END_WORD_INSET - APRON_FONT_DESCENT * COURT_LABEL_SIZE;

/** Centre of each hitter's-view third of the singles court (`laneOf`). */
const APPROACH_LANE_X = (() => {
  const third = (VIEWER_COURT.singlesRight - VIEWER_COURT.singlesLeft) / 3;
  return {
    left: VIEWER_COURT.singlesLeft + third / 2,
    middle: VIEWER_COURT.centreX,
    right: VIEWER_COURT.singlesRight - third / 2,
  } as const;
})();

/** P2m: while the band editor is open the marks (and heat) sit back at 35%
 *  so the dividers and their labels read first. */
const EDITING_ART_OPACITY = 0.35;

/** The lightbox draws its court lines 1.3× the viewer's, in viewBox units,
 *  so they scale with the drawn court rather than staying a fixed px. */
const LINE_SCALE = 1.3;
/** The selection ring: the shipped active treatment — the mark at its own
 *  size, a dark ring at its radius + 3, in court units like the mark. */
const SELECTED_RING_R = VIEWER_COURT.markRadius + 3;
const SELECTED_RING_W = 0.9;
/** An active (hovered, focused or selected) mark's glyph scale — the same
 *  `scale(1.4)` as globals.css `[data-viz-mark][data-active]
 *  [data-viz-mark-glyph]`; change both together. */
const ACTIVE_GLYPH_SCALE = 1.4;
/** The siblings of a selected mark sit back at 40% — and, on a court that
 *  draws both ends of each shot, of a hovered one: every other mark. */
const UNSELECTED_OPACITY = 0.4;

/* ── The two ends of a shot ──────────────────────────────────────────────
 * A landing and a contact are the same mark: solid in the outcome's colour,
 * with the same hairline edge. The half of the court says which is which —
 * a contact is struck in the near half, a landing is in the far one — and
 * the pair's dashed line joins the two. */
/** The line joining a hovered or selected shot's two ends: dashed,
 *  1.5px however far the court is zoomed (non-scaling, dash included). */
const PAIR_LINK_STROKE = {
  fill: "none",
  stroke: MARKER_INK,
  strokeWidth: 1.5,
  strokeDasharray: "4 3",
  vectorEffect: "non-scaling-stroke",
} as const;
/** The selected mark's pinned card (board Readout-C): 236px wide. */
const MARK_CARD_W = 236;
/** A serve zone's card clears the zone names under it by this much. */
const ZONE_READOUT_GAP = 6;
/** The heat map's label clears its hover circle by this much. */
const HEAT_READOUT_GAP = 12;
/** The keyboard-only ring, outside the hover halo. */
const FOCUS_RING_R = 7.6;
/** A mark's hit area: its own radius and a little more for the hand, so the
 *  readout only answers on the point itself. */
const MARK_HIT_R = VIEWER_COURT.markRadius + 1.6;
/** The hit area's screen-space margin (a non-scaling stroke, half of it
 *  outside the radius): a few pixels however far the court is zoomed out. */
const MARK_HIT_FLOOR_PX = 6;

/** A pair's readout, hung off its mark on the side `placeApronReadout`
 *  chose: the near edge at the anchor, centred on its height — or, above or
 *  below, centred under/over it as every other readout. */
const APRON_READOUT_TRANSFORM: Record<
  "left" | "right" | "above" | "below",
  string
> = {
  left: "translate(-100%, -50%)",
  right: "translate(0, -50%)",
  above: "translate(-50%, -100%)",
  below: "translate(-50%, 0)",
};

/** The handoff's own highlighted-box alpha (P2b's `fill-opacity="0.09"`). */
const ZONE_HIGHLIGHT_OPACITY = 0.12;

/**
 * The ends `cut`'s court draws under the view `ends` (`courtEndsFor`): the
 * view itself on a placement cut — Returns, Rally shots, Errors, Approaches —
 * with the cut's default where none is passed. The contact courts
 * (`returnContact`, which is Returns in Contact, and `rallyPosition`) draw
 * contact marks whatever the view says, and Serves landings alone.
 */
export function courtEndsDrawn(
  cut: Cut,
  ends: CourtEnds | null | undefined,
): CourtEnds {
  if (cut === "serve") return "placement";
  if (!isPlacementCut(cut)) return "contact";
  return ends ?? defaultCourtEnds(cut) ?? "placement";
}

type CourtPoint = { x: number; y: number };

/**
 * Where a mark's two ends are drawn on this frame, `null` for an end the
 * view leaves out or the shot never had measured.
 *
 * `VIEWER_COURT` is already the upright full court with the subject at the
 * bottom, so a contact goes where every contact cut draws its marks — the
 * near half, `nearBaselineY + depthM` — and the placement (the dot's own
 * position) where every landing cut does: the same two halves, and the same
 * lateral sense.
 *
 * A shot with no recorded contact (`VizDot.pair` absent) has a placement
 * only: in Both it draws that landing alone, in Contact it draws nothing.
 */
export function markEnds(
  cut: Cut,
  ends: CourtEnds | null | undefined,
  dot: VizDot,
): { placement: CourtPoint | null; contact: CourtPoint | null } {
  const drawn = courtEndsDrawn(cut, ends);
  if (!isPlacementCut(cut)) {
    const own = projectViewerDot(cut, dot);
    return cut === "serve"
      ? { placement: own, contact: null }
      : { placement: null, contact: own };
  }
  return {
    placement: drawn === "contact" ? null : projectViewerDot(cut, dot),
    contact:
      drawn === "placement" || !dot.pair
        ? null
        : projectViewerDot("returnContact", {
            lateralM: dot.pair.lateralM,
            depthM: dot.pair.depthM,
            atNet: false,
          }),
  };
}

/**
 * The one place a mark is AT — what the readout hangs from, a click's stack
 * is measured at and a selection glides to: its landing where one is drawn,
 * else its contact. `null` when the view draws neither (Contact, on a shot
 * whose contact was never recorded).
 */
export function markAnchor(
  cut: Cut,
  ends: CourtEnds | null | undefined,
  dot: VizDot,
): CourtPoint | null {
  const { placement, contact } = markEnds(cut, ends, dot);
  return placement ?? contact;
}

/** `dots` without the marks `ends` draws nothing of — see `markAnchor`. The
 *  same array when every mark is drawn. */
export function marksDrawn(
  cut: Cut,
  ends: CourtEnds | null | undefined,
  dots: VizDot[],
): VizDot[] {
  if (!isPlacementCut(cut) || courtEndsDrawn(cut, ends) !== "contact")
    return dots;
  return dots.filter((dot) => dot.pair !== undefined);
}

/**
 * The contact mark of a PAIR — a shot drawn at both its ends — or `null`
 * for a mark drawn in one place: a view of one end, a shot with no recorded
 * contact, a cut with a single end. Approaches draws pairs by default; every
 * other placement cut does in Both.
 */
export function pairContactPoint(
  cut: Cut,
  dot: VizDot,
  ends?: CourtEnds | null,
): CourtPoint | null {
  const { placement, contact } = markEnds(cut, ends, dot);
  return placement !== null ? contact : null;
}

/**
 * The cut whose opening frame (`viewerInitialTransform`) a court is seen
 * on — one rule for every placement chart, Approaches included: Placement
 * opens on the landing half, Contact on the near half (`VIEWER_NEAR_FRAME`),
 * and Both on the whole length, since it needs both halves. Returns in Contact
 * is drawn as its own cut, and opens on the near half with the rest.
 */
export function framingCut(
  cut: Cut,
  ends: CourtEnds | null | undefined,
): FrameCut {
  if (cut === "returnContact") return "nearHalf";
  if (!isPlacementCut(cut)) return cut;
  const drawn = courtEndsDrawn(cut, ends);
  if (drawn === "both") return "approaches";
  return drawn === "contact" ? "nearHalf" : "returnPlacement";
}

function fillFor(dot: VizDot): string {
  if (dot.shape === "star") return ACE_STAR_FILL;
  return outcomeColor(dot.outcome);
}

/**
 * The service-box cells the active Zone filter (narrowed by the Court filter,
 * when one is set) picks out — the handoff's single highlighted box
 * generalised to "whatever the filters actually select", so the highlight can
 * never claim a zone the dots aren't filtered to. No zone filter ⇒ no
 * highlight at all.
 */
function highlightedZoneKeys(filters: VizFilters): Set<ZoneKey> {
  const keys = new Set<ZoneKey>();
  // The Zone and Court pills only: they filter by the MEASURED landing these
  // cells stand for. The advanced Serve › Zone and Court read the tracker's
  // label and the score's court, so a cell they named could hold none of
  // the dots they let through.
  const zones: readonly string[] = filters.zone;
  const courts: readonly string[] = filters.court;
  if (zones.length === 0) return keys;
  for (const zone of ZONES) {
    const family = zone.label.toLowerCase(); // "wide" | "body" | "t"
    const side = zone.key.startsWith("ad-") ? "ad" : "deuce";
    if (!zones.includes(family)) continue;
    if (courts.length > 0 && !courts.includes(side)) continue;
    keys.add(zone.key);
  }
  return keys;
}

export function LightboxCourt({
  cut,
  chart,
  ends = null,
  dots,
  zoneStats,
  filters,
  subjectName,
  playerLabel = subjectName,
  bands,
  nearBands = null,
  frame = framingCut(cut, ends),
  transform,
  stage,
  panning,
  activeId,
  focusedId,
  selectedId,
  rovingId,
  onActivate,
  onDeactivate,
  onRove,
  onSelect,
  whereFor,
  matchFor,
  canWatchMark,
  unit = "ft",
  focusIds = null,
  opponentHand,
  outline = null,
  onPinRow,
  onPickRow,
  pickedRow = null,
  onReadoutEnter,
  onReadoutLeave,
  editing = false,
  editorLayer = null,
}: {
  cut: Cut;
  chart: Chart;
  /**
   * Which ends of each shot the court draws — the chart's Placement ·
   * Contact · Both view (`courtEndsFor`). Omitted or `null`: the cut's
   * default (Both on Approaches, landings elsewhere). Read through
   * `courtEndsDrawn`; a contact court and Serves ignore it.
   */
  ends?: CourtEnds | null;
  dots: VizDot[];
  zoneStats: Record<ZoneKey, ZoneStats> | null;
  filters: VizFilters;
  subjectName: string;
  /** The player switch's word for the subject ("You", a surname), as the
   *  Statistics rows name them. Omitted: `subjectName`. */
  playerLabel?: string;
  /**
   * The depth/contact band overlay's data (Phase 2B), or `null` on a cut
   * with no bands (Serve) or with the shading turned off. Passed as ONE
   * already-memoised object from the shell rather than assembled here: the
   * overlay is `memo`'d away from the pan, and rebuilding its props on every
   * pan frame would defeat that.
   */
  bands: VizBandsOverlayProps | null;
  /** Both's second set: the contact bands, beside the landing ones. */
  nearBands?: VizBandsOverlayProps | null;
  /** The frame the court opened on (`framingCut`, the default, or
   *  the band editor's). */
  frame?: FrameCut;
  transform: PanZoom;
  /** The stage the art is panned within — the readout flips inside it. */
  stage: Size;
  /** Suppresses the readout mid-drag (P2c: "the readout waits"). */
  panning: boolean;
  /**
   * Which mark the readout belongs to. Owned by the SHELL, not here: the
   * pan/zoom hook lives up there and has to be able to drop the active mark
   * the moment a press becomes a drag (fix round 1 #4), and a callback
   * reaching back up into this component's own state would have to be
   * threaded through the hook anyway. `onActivate`/`onDeactivate` must be
   * referentially stable — `MarkLayer`'s `memo` keys on them.
   */
  activeId: string | null;
  focusedId: string | null;
  selectedId: string | null;
  /** The marks' single tab stop — see `viz-mark-roving.ts`. */
  rovingId: string | null;
  onActivate: (id: string, keyboard: boolean) => void;
  onDeactivate: (id: string) => void;
  onRove: (id: string) => void;
  onSelect: (id: string) => void;
  /** "Set 2 · Game 5 · You serving" for a point id — the readout's last
   *  line, read off the point by the lightbox. */
  whereFor?: (pointId: string) => string | null;
  /** "vs Lee · Nov 3" — which match a mark is from, on a court drawn over
   *  several (the season's); omitted on one match's court. */
  matchFor?: (dot: VizDot) => string | null;
  /** Whether this mark's point can be watched — the pill's play badge and
   *  the card's "Watch point", else "No video for this point". Omitted:
   *  never. */
  canWatchMark?: (dot: VizDot) => boolean;
  /** The card's distances ("3 ft behind the baseline"): the viewer's unit. */
  unit?: DistanceUnit;
  /** A hovered Statistics row's marks: the rest sit back at 40%. */
  focusIds?: ReadonlySet<string> | null;
  /**
   * Approaches: the hand of whoever is NOT the court's subject, which sides
   * the apron's "Their FH" / "Their BH". `null` is a known-unknown hand, read
   * as right-handed like the rest of the cut. Omitted (a court over several
   * opponents, the season's), it is read off the dots
   * (`approachLeftLaneSide`): one known hand names their wings, anything
   * else the hitter's "Left · Middle · Right".
   */
  opponentHand?: Hand | null;
  /** The hovered or chosen Statistics row's zone or band, outlined dashed. */
  outline?: CourtOutline | null;
  /**
   * Plan §8: a click on a depth/contact band or an approach lane pins it —
   * the same dashed outline a Statistics row's hover draws, held until the
   * next press anywhere, as a serve zone pins. Told the row it stands for
   * (or `null` as it lets go) so the Statistics panel can light that row.
   * Pass a stable function. Pinning never filters.
   */
  onPinRow?: (row: CourtPinnedRow | null) => void;
  /**
   * A click on a band, serve zone or lane picks its Statistics row, as a
   * click on that row does: the court filters to its shots. Returns whether
   * the host took the click (a pick, a toggle off, or the end of a drag it
   * ignores); `false` — the section has no row, or the row has no shots —
   * pins the section instead. A serve zone's row is looked up by its key
   * alone (`group: "serve"`); the host finds its court side.
   */
  onPickRow?: (row: CourtPinnedRow, at: CourtClick) => boolean;
  /** The Statistics row picked now, so a lane can outline itself: the
   *  host outlines a picked band or zone itself (`outline`). */
  pickedRow?: CourtPinnedRow | null;
  onReadoutEnter?: () => void;
  onReadoutLeave?: () => void;
  /**
   * Phase 2B, Task 4: the band editor is open. The marks and heat dim to 35%
   * and stop being interactive (no hover, no focus, no readout) — a hover
   * card popping up under a divider being dragged would sit on the very line
   * the coach is placing.
   */
  editing?: boolean;
  /**
   * The editor's handle layer (`VizBandsEditorHandles`), drawn in THIS
   * wrapper's px space so it rides the same translate as the art. `null`
   * outside edit mode.
   */
  editorLayer?: ReactNode;
}) {
  const heat = chart === "heat";
  const showMarks = chart === "scatter";
  const onZones = chart === "zones";
  const vb = VIEWER_COURT.viewBox;
  const z = transform.z;
  const endsDrawn = courtEndsDrawn(cut, ends);
  // Both names its two ends; a court of one end is not named: its framing
  // (and its bands, where its chart has any) says which it is. Heat and Zones
  // draw no contact marks, so only Approaches, whose whole-length frame they
  // keep, names its ends there.
  const endWordsShown =
    endsDrawn === "both" && (showMarks || cut === "approaches");
  const endWordsMaskId = useId();
  const bandNamesMaskId = useId();
  const labelBottom =
    frame === "approaches"
      ? BOTH_FRAME_BOTTOM
      : frame === "nearHalf"
        ? NEAR_FRAME_BOTTOM
        : undefined;

  const highlighted = cut === "serve" ? highlightedZoneKeys(filters) : null;
  // The Zones chart IS its six cells — the same wash, darker for more serves
  // and scaled to the busiest zone, that a card's court draws (`zoneShade`).
  const zoneCells =
    chart === "zones" && cut === "serve" && zoneStats !== null
      ? zoneStats
      : null;
  const maxZonePct = zoneCells
    ? Math.max(...ZONES.map((z) => zoneCells[z.key].pct))
    : 0;

  // Marks are drawn only on Scatter: one pinned there is not active on Zones,
  // where it would hold the readout for a mark nobody can see.
  const active =
    panning || editing || !showMarks
      ? null
      : (dots.find((d) => d.id === activeId) ?? null);
  const activeMeta = active?.meta ?? null;

  // A pair is ONE mark with two places on court: the readout
  // names the one last pointed at ("Contact" / "Placement") and hangs from
  // it. Placement is the default — a keyboard focus, or a selection never
  // pointed at.
  const [pairPart, setPairPart] = useState<{
    id: string;
    part: PairPart;
  } | null>(null);
  const pointPart = useCallback(
    (id: string, part: PairPart) => setPairPart({ id, part }),
    [],
  );
  const activeContact =
    active !== null ? pairContactPoint(cut, active, ends) : null;
  const activePart: PairPart | null =
    activeContact === null
      ? null
      : pairPart !== null && active !== null && pairPart.id === active.id
        ? pairPart.part
        : "placement";

  // The selected mark's readout is the pinned card; any other (a hover, a
  // keyboard focus) is the one-line pill.
  const activeIsCard = active !== null && active.id === selectedId;
  const markReadout =
    active !== null && activeMeta
      ? buildMarkReadout(
          activeMeta,
          active.outcome,
          cut,
          activeMeta.pointId ? (whereFor?.(activeMeta.pointId) ?? null) : null,
          {
            match: matchFor?.(active) ?? null,
            watch: canWatchMark?.(active) ?? false,
            unit,
            // The card's rows read the shot's two recorded ends, whichever
            // the view draws: on a placement chart the landing is the dot's
            // own place, and the contact its pair when one was recorded.
            ends: {
              landing: isPlacementCut(cut)
                ? {
                    lateralM: active.lateralM,
                    depthM: active.depthM,
                    atNet: active.atNet,
                  }
                : null,
              contactDepthM: active.pair?.depthM ?? null,
            },
            part: activePart,
            // The view draws contact, and this shot never had one recorded.
            contactMissing:
              isPlacementCut(cut) &&
              courtEndsDrawn(cut, ends) !== "placement" &&
              active.pair === undefined,
          },
        )
      : null;

  // A serve zone answers hover and a tap the way a mark does: the tap pins it
  // until the next press anywhere.
  const [hoveredZone, setHoveredZoneNow] = useState<ZoneKey | null>(null);
  const [hoveredPin, setHoveredPinNow] = useState<CourtPin | null>(null);
  // Leaving a section clears its hover a frame later, and entering the next
  // one cancels that: the pointer leaves one section and enters its
  // neighbour as two events, and clearing in between dropped the lines for a
  // frame — a flash on every step from Wide to Body.
  const hoverClear = useRef<number | null>(null);
  const cancelHoverClear = () => {
    if (hoverClear.current !== null) cancelAnimationFrame(hoverClear.current);
    hoverClear.current = null;
  };
  const hoverSection = (pin: CourtPin | null, zone: ZoneKey | null) => {
    cancelHoverClear();
    if (pin === null && zone === null) {
      hoverClear.current = requestAnimationFrame(() => {
        hoverClear.current = null;
        setHoveredPinNow(null);
        setHoveredZoneNow(null);
      });
      return;
    }
    setHoveredPinNow(pin);
    setHoveredZoneNow(zone);
  };
  useEffect(() => cancelHoverClear, []);
  const setHoveredZone = (zone: ZoneKey | null) => hoverSection(null, zone);
  const setHoveredPin = (pin: CourtPin | null) => hoverSection(pin, null);
  const [pinnedZone, setPinnedZone] = useState<ZoneKey | null>(null);
  const unpinZone = useCallback(() => setPinnedZone(null), []);
  useDismissOnNextPress(pinnedZone !== null, unpinZone);
  // A click picks the zone's Statistics row when it has one with shots in
  // it; otherwise it pins the readout as before.
  const clickZone = (zone: ZoneKey, at: CourtClick) => {
    if (onPickRow?.({ group: "serve", row: zone }, at)) return;
    setPinnedZone(zone);
  };
  // On Heat the map answers the pointer, so a zone under one says nothing
  // of its own.
  const activeZone =
    panning || editing || heat || active !== null || zoneStats === null
      ? null
      : (hoveredZone ?? pinnedZone);
  const activeZoneStats = activeZone !== null ? zoneStats?.[activeZone] : null;
  const shownZone = activeZoneStats?.count ? activeZone : null;
  const zoneReadout =
    shownZone !== null && zoneStats !== null
      ? buildZoneReadout(
          shownZone,
          zoneStats,
          pickedRow?.row === shownZone,
          playerLabel,
        )
      : null;

  // A band or an approach lane picks its Statistics row on a click, as the
  // row itself does: the court filters to its shots (the host outlines it
  // and lights the row). One with no row to pick — a placement chart's
  // contact bands, a lane whose wing is unknown, an empty row — pins
  // instead (plan §8): its outline held until the next press anywhere.
  const leftIsForehand =
    cut === "approaches"
      ? opponentHand !== undefined
        ? opponentHand !== "left"
        : approachLeftLaneSide(dots)
      : null;
  const sections = useMemo(
    () => (onZones ? courtSectionsFor(cut, dots, leftIsForehand) : null),
    [onZones, cut, dots, leftIsForehand],
  );
  const [pinned, setPinned] = useState<CourtPin | null>(null);
  const unpin = useCallback(() => {
    setPinned(null);
    onPinRow?.(null);
  }, [onPinRow]);
  useDismissOnNextPress(pinned !== null, unpin);
  const pinBand = (band: "depth" | "contact", key: string, at: CourtClick) => {
    // The chart's own bands are its Depth rows; a placement chart's contact
    // bands (Contact and Both) are its Contact rows.
    const row = courtBandRow(cut, band, key);
    if (row !== null && onPickRow?.(row, at)) return;
    setPinned({ kind: "band", band, key });
    onPinRow?.(row);
  };
  const pinLane = (lane: ApproachLane, at: CourtClick) => {
    const wing = laneWing(lane, leftIsForehand);
    const row = wing !== null ? { group: "approach-to", row: wing } : null;
    if (row !== null && onPickRow?.(row, at)) return;
    setPinned({ kind: "lane", lane });
    onPinRow?.(row);
  };
  // A picked approach-to row outlines its lane (the host cannot: which third
  // is a forehand depends on the hand, read here).
  const pickedLane =
    cut === "approaches" &&
    endsDrawn !== "contact" &&
    pickedRow?.group === "approach-to"
      ? ((["left", "middle", "right"] as const).find(
          (lane) => laneWing(lane, leftIsForehand) === pickedRow.row,
        ) ?? null)
      : null;
  // Read against the bands drawn NOW: a pin whose band has gone (the bands
  // changed, or the editor's draft is up) outlines nothing.
  const bandLayers = [bands, nearBands].filter((b) => b !== null);
  const hitLayers = editing ? [] : bandLayers.filter((b) => !b.editing);
  // A band's or lane's outline, read against the bands drawn now.
  const outlineOf = (pin: CourtPin | null): CourtOutline | null => {
    if (pin === null || editing) return null;
    if (pin.kind === "lane")
      return cut === "approaches"
        ? { kind: "lane", lane: pin.lane, deep: pin.deep }
        : null;
    const layer = hitLayers.find((b) => b.kind === pin.band) ?? null;
    const index = layer?.rows.findIndex((r) => r.key === pin.key) ?? -1;
    return layer !== null && index >= 0
      ? {
          kind: "band",
          band: layer.kind,
          dividersFt: layer.dividersFt,
          index,
        }
      : null;
  };
  const pinnedOutline = outlineOf(pinned);
  // The section under the pointer outlines itself, as its Statistics row's
  // hover outlines it, and a click keeps it (a pick, or the pin). Not while
  // the court pans or a mark is active: the mark's readout is the answer.
  const hoverOutline: CourtOutline | null =
    panning || active !== null
      ? null
      : (outlineOf(hoveredPin) ??
        // A zone with no serves has nothing to pick: no lines on hover.
        (hoveredZone !== null &&
        zoneStats !== null &&
        zoneStats[hoveredZone].count > 0 &&
        !editing
          ? { kind: "zone", key: hoveredZone }
          : null));
  // What the pointer is on outranks what is kept: a section hovered on the
  // court, then a hovered (or picked) Statistics row, then a pin or a
  // picked lane.
  const drawnOutline =
    hoverOutline ??
    outline ??
    pinnedOutline ??
    (pickedLane !== null && !editing
      ? { kind: "lane" as const, lane: pickedLane }
      : null);

  // Every other zone says on Zones what its Statistics row says, as a serve
  // zone does.
  const hoveredBand =
    onZones && !panning && !editing && hoveredPin?.kind === "band"
      ? hoveredPin
      : null;
  const bandLayer =
    hoveredBand !== null
      ? (hitLayers.find((b) => b.kind === hoveredBand.band) ?? null)
      : null;
  const bandStat =
    bandLayer?.statRows?.find((row) => row.key === hoveredBand?.key) ?? null;
  const bandReadout =
    bandLayer?.statRows && bandStat !== null && bandStat.count > 0
      ? statRowTooltip(
          bandStat,
          cut,
          { label: null, ...rowTotals(bandLayer.statRows) },
          pickedRow?.row === bandStat.key,
          playerLabel,
        )
      : null;

  const hoveredLane =
    !panning && !editing && hoveredPin?.kind === "lane" ? hoveredPin : null;
  const shownSection =
    sections?.find((s) => s.key === hoveredLane?.lane) ?? null;
  const shownPart =
    shownSection !== null && hoveredLane?.deep !== undefined
      ? sectionStatRow(shownSection, hoveredLane.deep)
      : null;
  const sectionZoneReadout =
    sections !== null && shownSection !== null && shownPart?.count
      ? sectionTooltip(
          statRowTooltip(
            shownPart,
            cut,
            { label: null, ...rowTotals(sections) },
            pickedRow?.row === laneWing(shownSection.key, leftIsForehand),
            playerLabel,
          ),
          shownSection.count,
          shownPart.count,
          laneWing(shownSection.key, leftIsForehand) !== null,
        )
      : null;

  const heatField = useMemo(
    () =>
      heat ? buildHeatField(cut, dots, "viewer", VIEWER_PROJECTORS[cut]) : null,
    [heat, cut, dots],
  );
  // Where the pointer is on the heat map. Found by position, not by the map
  // taking the pointer: a click must still reach the zone or band underneath,
  // which picks its row.
  const [heatPoint, setHeatPoint] = useState<{ x: number; y: number } | null>(
    null,
  );
  // A finger has no hover: the spot it tapped keeps its label until the next
  // press anywhere. In the capture phase, so a press on another spot clears
  // this one before it is found.
  const heatPointed = heatPoint !== null;
  useEffect(() => {
    if (!heatPointed) return;
    const clear = () => setHeatPoint(null);
    window.addEventListener("pointerdown", clear, true);
    return () => window.removeEventListener("pointerdown", clear, true);
  }, [heatPointed]);
  const heatSpot =
    heatField !== null && heatPoint !== null && !panning && !editing
      ? spotAt(heatField, heatPoint.x, heatPoint.y)
      : null;
  const heatReadout =
    heatField !== null && heatSpot !== null
      ? spotReadout(heatCourtSpot(heatField, heatSpot, unit), cut, playerLabel)
      : null;
  function trackHeat(event: PointerEvent<SVGSVGElement>): void {
    const box = event.currentTarget.getBoundingClientRect();
    setHeatPoint({
      x: vb.minX + ((event.clientX - box.left) / box.width) * vb.w,
      y: vb.minY + ((event.clientY - box.top) / box.height) * vb.h,
    });
  }

  const sectionReadout = zoneReadout ?? bandReadout ?? sectionZoneReadout;
  const courtReadout = sectionReadout ?? heatReadout;
  const shownReadout = markReadout ?? courtReadout;
  let readoutStyle: React.CSSProperties | null = null;
  let readoutSide: string | undefined;
  if (shownReadout !== null) {
    // Viewbox -> art px -> layer px (the svg is `artPx * z`) -> stage px (the
    // wrapper is translated by px/py). A zone's card sits over the far court,
    // above the zone names, so it never covers the zones being compared.
    let art: { x: number; y: number } | null = null;
    if (active !== null && markReadout !== null) {
      const p =
        activePart === "contact" && activeContact !== null
          ? activeContact
          : markAnchor(cut, ends, active);
      if (p !== null) art = viewerArtPoint(p.x, p.y);
    } else if (shownZone !== null) {
      const cell = zoneCellX(ZONES.findIndex((z) => z.key === shownZone));
      art = viewerArtPoint(
        (cell.x1 + cell.x2) / 2,
        ZONE_LABEL_Y - COURT_LABEL_SIZE,
      );
    } else if (shownSection !== null && sectionZoneReadout !== null) {
      const box = viewerRect(sectionRect(shownSection.key));
      art = viewerArtPoint(box.x + box.width / 2, box.y);
    } else if (hoveredBand !== null && bandLayer !== null) {
      const index = bandLayer.rows.findIndex((r) => r.key === hoveredBand.key);
      art = viewerArtPoint(
        VIEWER_COURT.centreX,
        viewerBandEdges(bandLayer.kind, bandLayer.dividersFt)[index],
      );
    } else if (heatField !== null && heatSpot !== null) {
      art = viewerArtPoint(heatSpot.x, heatSpot.y - heatField.radius);
    }
    if (art !== null) {
      // A mark's card clears its selection ring by 8px; the ring's radius is
      // in viewBox units, scaled to stage px through the art.
      const ringPx =
        (SELECTED_RING_R * VIEWER_COURT.artPx.w * z) / VIEWER_COURT.viewBox.w;
      const anchor = {
        x: transform.px + art.x * z,
        y: transform.py + art.y * z,
      };
      if (activeContact !== null) {
        // A pair's card opens outward into the apron beside the court, so it
        // never lies over the other half's marks (`placeApronReadout`).
        const centre =
          transform.px + viewerArtPoint(VIEWER_COURT.centreX, 0).x * z;
        const place = placeApronReadout(
          anchor,
          stage,
          centre,
          ringPx + 8,
          activeIsCard ? MARK_CARD_W : undefined,
        );
        readoutSide = place.side;
        readoutStyle = {
          ...DARK_READOUT_STYLE,
          left: place.left,
          top: place.top,
          ...(activeIsCard ? { width: place.width } : {}),
          maxWidth: place.width,
          transform: APRON_READOUT_TRANSFORM[place.side],
        };
      } else if (markReadout === null) {
        const heatShown = sectionReadout === null && heatSpot !== null;
        const placeAt = (y: number) =>
          placeReadout(
            { x: anchor.x, y },
            stage,
            heatShown ? HEAT_READOUT_GAP : ZONE_READOUT_GAP,
            ZONE_READOUT_W,
            ZONE_READOUT_H,
          );
        let place = placeAt(anchor.y);
        // No room over the names (a short stage, or panned up): it hangs from
        // the net instead, as low as the zone goes.
        if (place.below && zoneReadout !== null)
          place = placeAt(
            transform.py + viewerArtPoint(0, VIEWER_COURT.netY).y * z,
          );
        // Under the hover circle, never over it.
        const circlePx =
          heatShown && place.below && heatField !== null
            ? (2 * heatField.radius * VIEWER_COURT.artPx.w * z) /
              VIEWER_COURT.viewBox.w
            : 0;
        readoutStyle = {
          ...DARK_READOUT_STYLE,
          left: place.left,
          top: place.top + circlePx,
          transform: `translate(-50%, ${place.below ? "0" : "-100%"})`,
        };
      } else {
        const place = placeReadout(
          anchor,
          stage,
          ringPx + 8,
          activeIsCard ? MARK_CARD_W : undefined,
        );
        readoutStyle = {
          ...DARK_READOUT_STYLE,
          left: place.left,
          top: place.top,
          ...(activeIsCard ? { width: place.width } : {}),
          maxWidth: place.width,
          transform: `translate(-50%, ${place.below ? "0" : "-100%"})`,
        };
      }
    }
  }

  return (
    <>
      <div
        data-court=""
        className="absolute top-0 left-0"
        style={{
          width: VIEWER_COURT.artPx.w * z,
          height: VIEWER_COURT.artPx.h * z,
          transformOrigin: "0 0",
          // TRANSLATE ONLY — see the file docstring. `will-change: transform` is
          // deliberately absent: it promotes the layer to its own texture, which
          // is exactly what blurs the art here.
          transform: `translate(${transform.px}px, ${transform.py}px)`,
        }}
      >
        <svg
          width={VIEWER_COURT.artPx.w * z}
          height={VIEWER_COURT.artPx.h * z}
          viewBox={`${vb.minX} ${vb.minY} ${vb.w} ${vb.h}`}
          preserveAspectRatio="xMidYMid meet"
          // The depth and contact bands run past the art to the stage's own
          // edges (`viz-bands-overlay.tsx`, `BAND_BLEED`); the stage's
          // `overflow-hidden` is what clips.
          overflow="visible"
          role="group"
          aria-label={`${subjectName} — full court, ${dots.length} mark${dots.length === 1 ? "" : "s"}`}
          className="absolute top-0 left-0 block"
          onPointerMove={heat ? trackHeat : undefined}
          onPointerDown={heat ? trackHeat : undefined}
          onPointerLeave={
            heat
              ? (event) => {
                  if (event.pointerType !== "touch") setHeatPoint(null);
                }
              : undefined
          }
        >
          <rect
            x={vb.minX}
            y={vb.minY}
            width={vb.w}
            height={vb.h}
            fill={APRON_FILL}
          />
          <rect
            x={VIEWER_COURT.doubles.x}
            y={VIEWER_COURT.doubles.y}
            width={VIEWER_COURT.doubles.w}
            height={VIEWER_COURT.doubles.h}
            fill={COURT_FILL}
          />
          <rect
            x={VIEWER_COURT.singlesLeft}
            y={VIEWER_COURT.doubles.y}
            width={VIEWER_COURT.singlesRight - VIEWER_COURT.singlesLeft}
            height={VIEWER_COURT.doubles.h}
            fill={COURT_FILL}
          />

          {zoneCells !== null &&
            ZONES.map((zone, index) => {
              const cell = zoneCellX(index);
              return (
                <g key={`cell-${zone.key}`}>
                  <rect
                    data-serve-zone-cell={zone.key}
                    x={cell.x1}
                    y={VIEWER_COURT.farServiceY}
                    width={cell.x2 - cell.x1}
                    height={VIEWER_COURT.netY - VIEWER_COURT.farServiceY}
                    fill={ZONE_WASH}
                    fillOpacity={zoneShade(zoneCells[zone.key].pct, maxZonePct)}
                    onMouseEnter={() => setHoveredZone(zone.key)}
                    onMouseLeave={() => setHoveredZone(null)}
                    onClick={(event) => clickZone(zone.key, event)}
                  />
                  {index % 3 !== 0 && (
                    <ZoneDivider
                      x1={cell.x1}
                      x2={cell.x1}
                      y1={VIEWER_COURT.farServiceY}
                      y2={VIEWER_COURT.netY}
                    />
                  )}
                </g>
              );
            })}

          {highlighted !== null &&
            zoneCells === null &&
            ZONES.map((zone, index) => {
              if (!highlighted.has(zone.key)) return null;
              const cell = zoneCellX(index);
              return (
                <rect
                  key={zone.key}
                  x={cell.x1}
                  y={VIEWER_COURT.farServiceY}
                  width={cell.x2 - cell.x1}
                  height={VIEWER_COURT.netY - VIEWER_COURT.farServiceY}
                  fill={ZONE_WASH}
                  fillOpacity={ZONE_HIGHLIGHT_OPACITY}
                />
              );
            })}

          {/* Under the court lines and the marks: the bands are the ground
            the landings sit on, and a wash drawn over a hairline would
            make the baseline itself look dimmed. Outside `MarkLayer` and
            memo'd on its own props, so a pan frame never re-renders it. */}
          {bandLayers.map((layer) => (
            <VizBandsOverlay
              key={layer.kind}
              {...layer}
              zones={onZones}
              labelBottom={labelBottom}
            />
          ))}

          {/* Its thirds answer through their lane, below. */}
          {sections !== null && <SectionZones sections={sections} />}

          <CourtLines
            bare={
              sections !== null
                ? "centre"
                : onZones && bands?.kind === "depth"
                  ? "both"
                  : undefined
            }
          />
          {/* One element for as long as any section is marked: its lines fade
            in when they first appear (globals.css `[data-viz-outline]`) and
            then move from section to section with the pointer, without
            fading again. */}
          {/* The heat map's circle already says where the pointer is. */}
          {drawnOutline !== null &&
            !(heatSpot !== null && drawnOutline === hoverOutline) && (
              <OutlineRect outline={drawnOutline} painted={onZones} />
            )}
          {chart === "zones" &&
            cut !== "serve" &&
            sections === null &&
            bands === null && (
              <text
                x={VIEWER_COURT.centreX}
                y={VIEWER_COURT.farServiceY}
                textAnchor="middle"
                fill={WORD_INK}
                fontFamily="var(--font-sans)"
                fontSize={8}
              >
                {isPlacementCut(cut)
                  ? "No depth bands selected"
                  : "No contact bands selected"}
              </text>
            )}

          {/* Approaches' wing names, wherever its landings are drawn. Under
            the marks, as the band names are. */}
          {cut === "approaches" && endsDrawn !== "contact" && (
            <ApproachLaneLabels lanes={approachLaneText(leftIsForehand)} />
          )}

          {cut === "serve" && (
            <ServeBoxLabels
              zoneStats={zoneStats}
              subjectName={subjectName}
              cellsDrawn={zoneCells !== null}
              onZoneHover={setHoveredZone}
              onZonePin={clickZone}
            />
          )}

          {/* Plan §8: the bands' and lanes' hit areas — over the court lines
            and the words, UNDER the marks (as a serve zone's is), so a mark
            keeps its hover and click. None while the band editor is open:
            its handles own the pointer then. A lane is drawn after the bands
            so, on an Approaches court that draws both, the singles thirds
            pin their lane and the alleys and apron beside them their band. */}
          {hitLayers.map((layer) => (
            <BandHitAreas
              key={layer.kind}
              kind={layer.kind}
              dividersFt={layer.dividersFt}
              rows={layer.rows}
              painted={onZones}
              pinnedKey={
                pinned?.kind === "band" && pinned.band === layer.kind
                  ? pinned.key
                  : pickedRow !== null &&
                      courtBandRow(cut, layer.kind, pickedRow.row)?.group ===
                        pickedRow.group
                    ? pickedRow.row
                    : null
              }
              onPin={(key, at) => pinBand(layer.kind, key, at)}
              onHover={(key) =>
                setHoveredPin(
                  key === null ? null : { kind: "band", band: layer.kind, key },
                )
              }
            />
          ))}
          {cut === "approaches" && endsDrawn !== "contact" && !editing && (
            <LaneHitAreas
              pinned={pinned?.kind === "lane" ? pinned.lane : pickedLane}
              onPin={pinLane}
              split={sections !== null}
              onHover={(lane, deep) =>
                setHoveredPin(
                  lane === null ? null : { kind: "lane", lane, deep },
                )
              }
            />
          )}

          {endWordsShown && !editing && (
            <defs>
              <CourtEndWordsKnockout id={endWordsMaskId} />
            </defs>
          )}
          <g
            opacity={editing ? EDITING_ART_OPACITY : undefined}
            style={editing ? { pointerEvents: "none" } : undefined}
            aria-hidden={editing || undefined}
            mask={
              endWordsShown && !editing ? `url(#${endWordsMaskId})` : undefined
            }
          >
            {heatField !== null && (
              <>
                <defs>
                  <WordKnockout id={bandNamesMaskId}>
                    {bandLayers.map((layer) => (
                      <BandNameShapes
                        key={layer.kind}
                        kind={layer.kind}
                        dividersFt={layer.dividersFt}
                        rows={layer.rows}
                        labelBottom={labelBottom}
                      />
                    ))}
                  </WordKnockout>
                </defs>
                {/* The bands' names are on the court under the map. */}
                <g mask={`url(#${bandNamesMaskId})`}>
                  <HeatLayer field={heatField} spot={heatSpot} />
                </g>
              </>
            )}
            {heatField !== null && (
              <g opacity={0.55} pointerEvents="none">
                <CourtLines />
              </g>
            )}

            {showMarks && (
              <MarkLayer
                cut={cut}
                ends={ends}
                dots={dots}
                subjectName={subjectName}
                activeId={activeId}
                focusedId={focusedId}
                selectedId={selectedId}
                rovingId={rovingId}
                focusIds={focusIds}
                interactive={!editing}
                onActivate={onActivate}
                onDeactivate={onDeactivate}
                onRove={onRove}
                onSelect={onSelect}
                onPointPart={pointPart}
              />
            )}
          </g>

          {/* Over the marks: the words are centred where the long landings
            and the deep contacts gather. The marks are cut away under each
            word (`CourtEndWordsKnockout`), so a word reads over a crowd of
            marks yet sits straight on whatever is beneath: the apron, or a
            lighter band. */}
          {endWordsShown && !editing && <CourtEndWords />}
        </svg>

        {editorLayer}
      </div>

      {markReadout !== null &&
        readoutStyle !== null &&
        active !== null &&
        (activeIsCard ? (
          <MarkCard
            readout={markReadout}
            dot={active}
            side={readoutSide}
            style={readoutStyle}
            onWatch={() => onSelect(active.id)}
            onEnter={onReadoutEnter}
          />
        ) : (
          <MarkPill
            readout={markReadout}
            side={readoutSide}
            style={readoutStyle}
          />
        ))}
      {markReadout === null &&
        courtReadout !== null &&
        readoutStyle !== null && (
          <div
            data-viz-readout=""
            aria-hidden="true"
            className={cn(
              "pointer-events-none absolute z-[2] flex flex-col whitespace-nowrap",
              DARK_READOUT_CLASS,
              CHART_READOUT_CLASS,
            )}
            style={readoutStyle}
          >
            <ChartReadoutBody
              title={courtReadout.title}
              aside={courtReadout.aside}
              rows={courtReadout.rows}
              // Only where the click does it: not while a view is being edited.
              footer={
                onPickRow && sectionReadout?.hint
                  ? { kind: "action", text: sectionReadout.hint }
                  : undefined
              }
            />
          </div>
        )}
    </>
  );
}

/** The words of Both, at their places, in the court's one label type. */
function CourtEndWordTexts({ withOpacity }: { withOpacity: boolean }) {
  return (["placement", "contact"] as const).map((word) => (
    <text
      key={word}
      data-court-end-label={withOpacity ? word : undefined}
      x={VIEWER_COURT.centreX}
      y={word === "placement" ? PLACEMENT_WORD_Y : CONTACT_WORD_Y}
      textAnchor="middle"
      fontSize={COURT_LABEL_SIZE}
      fillOpacity={withOpacity ? COURT_LABEL_OPACITY : undefined}
    >
      {word === "placement" ? "Placement" : "Contact"}
    </text>
  ));
}

const END_WORD_TYPE = {
  fontFamily: "var(--font-mono)",
  letterSpacing: COURT_LABEL_TRACKING,
  style: { textTransform: "uppercase" },
} as const;

/**
 * The words that name a court's two ends in Both — "Placement" and "Contact",
 * one layout for every chart — in the court's one label type. No edge of
 * their own: an edge in the apron's colour showed as a dark box on a lighter
 * band. Deaf to the pointer, so no word takes a mark's hover or click.
 */
function CourtEndWords() {
  return (
    <g
      data-court-end-labels=""
      aria-hidden="true"
      fill={WORD_INK}
      {...END_WORD_TYPE}
      style={{ ...END_WORD_TYPE.style, pointerEvents: "none" }}
    >
      <CourtEndWordTexts withOpacity />
    </g>
  );
}

/**
 * The mask on the marks while Both's words show: everything, less each word
 * grown by `END_WORD_HALO`, so no mark runs through a letter and what shows
 * round the letters is the court's own apron or band. A mask does not take
 * part in hit-testing, so a mark half under a word keeps its hover.
 */
function CourtEndWordsKnockout({ id }: { id: string }) {
  return (
    <WordKnockout id={id}>
      <g {...END_WORD_TYPE}>
        <CourtEndWordTexts withOpacity={false} />
      </g>
    </WordKnockout>
  );
}

/** A mask of everything less the words in it, each grown by `END_WORD_HALO`. */
function WordKnockout({ id, children }: { id: string; children: ReactNode }) {
  const far = 1e4;
  return (
    <mask
      id={id}
      maskUnits="userSpaceOnUse"
      x={-far}
      y={-far}
      width={2 * far}
      height={2 * far}
    >
      <rect x={-far} y={-far} width={2 * far} height={2 * far} fill="white" />
      <g
        fill="black"
        stroke="black"
        strokeWidth={END_WORD_HALO}
        strokeLinejoin="round"
      >
        {children}
      </g>
    </mask>
  );
}

/**
 * Approaches' wing names: the opponent's wing over each third just past the
 * far baseline (the hitter's "Left · Middle · Right" where no one hand sides
 * it, `approachLaneText`). Under the marks and deaf to the pointer.
 */
function ApproachLaneLabels({
  lanes,
}: {
  lanes: ReturnType<typeof approachLaneText>;
}) {
  return (
    <g
      data-approach-labels=""
      aria-hidden="true"
      fill={WORD_INK}
      fontFamily="var(--font-mono)"
      letterSpacing={COURT_LABEL_TRACKING}
      textAnchor="middle"
      style={{ textTransform: "uppercase", pointerEvents: "none" }}
    >
      {(["left", "middle", "right"] as const).map((key) => (
        <text
          key={key}
          data-approach-lane={key}
          x={APPROACH_LANE_X[key]}
          y={APPROACH_LANE_Y}
          fontSize={COURT_LABEL_SIZE}
          fillOpacity={COURT_LABEL_OPACITY}
        >
          {lanes[key]}
        </text>
      ))}
    </g>
  );
}

function viewerRect({ left, right, near, far }: SectionRect) {
  const a = projectViewerDot("errors", {
    lateralM: left,
    depthM: far,
    atNet: false,
  });
  const b = projectViewerDot("errors", {
    lateralM: right,
    depthM: near,
    atNet: false,
  });
  return { x: a.x, y: a.y, width: b.x - a.x, height: b.y - a.y };
}

const DEEP_LEFT = viewerRect(sectionRect("left", true));
/** The service line, where Approaches' zones part deep from short. */
const SECTION_SPLIT_Y = DEEP_LEFT.y + DEEP_LEFT.height;

/** A part's tooltip. Its click keeps the whole third, so the hint says how
 *  many that is where the other part holds some too, and nothing where the
 *  third has no Statistics row to keep (`laneWing`). */
function sectionTooltip<T extends { hint: string }>(
  tooltip: T,
  inThird: number,
  inPart: number,
  keeps: boolean,
): T {
  if (!keeps) return { ...tooltip, hint: "" };
  if (inThird === inPart || !tooltip.hint.startsWith("Click to keep"))
    return tooltip;
  return {
    ...tooltip,
    hint: `Click to keep all ${inThird}, deep and short`,
  };
}

/** The zones of Approaches: the card's own (`CourtSectionZones`) on this
 *  court. */
function SectionZones({ sections }: { sections: readonly CourtSection[] }) {
  return (
    <SectionZoneLayer sections={sections} box={viewerRect}>
      {(["middle", "right"] as const).map((lane) => {
        const { x1 } = laneX(lane);
        return (
          <ZoneDivider
            key={lane}
            x1={x1}
            x2={x1}
            y1={VIEWER_COURT.farBaselineY}
            y2={VIEWER_COURT.netY}
          />
        );
      })}
    </SectionZoneLayer>
  );
}

/**
 * One transparent hit area per drawn band (plan §8): the band's full depth,
 * as wide as its wash (`BAND_BLEED` past the art on both sides). A click
 * pins the band. The overlay itself stays inert (`viz-bands-overlay.tsx`) —
 * this layer sits above the court lines, under the marks.
 */
function BandHitAreas({
  kind,
  dividersFt,
  rows,
  pinnedKey,
  onPin,
  onHover,
  painted,
}: {
  /** Zones: the painted zone answers, not the ground beside it. */
  painted: boolean;
  kind: "depth" | "contact";
  dividersFt: number[];
  rows: VizBandsOverlayProps["rows"];
  pinnedKey: string | null;
  onPin: (key: string, at: CourtClick) => void;
  onHover: (key: string | null) => void;
}) {
  const edges = viewerBandEdges(kind, dividersFt);
  if (rows.length !== edges.length - 1) return null;
  const { left, width } = bandSpan(painted);
  return (
    <g data-viz-band-hits={kind} aria-hidden="true">
      {rows.map((row, index) => {
        const top = edges[index];
        const height = edges[index + 1] - top;
        if (height <= 0) return null;
        return (
          <rect
            key={row.key}
            data-viz-band-hit={row.key}
            data-pinned={row.key === pinnedKey ? "" : undefined}
            x={left}
            y={top}
            width={width}
            height={height}
            fill="transparent"
            onClick={(event) => onPin(row.key, event)}
            onMouseEnter={() => onHover(row.key)}
            onMouseLeave={() => onHover(null)}
          />
        );
      })}
    </g>
  );
}

/**
 * The Approaches court's three lanes as hit areas (plan §8): each third of
 * the singles court's far half, from its wing name on the apron down to the
 * net. A click pins the lane. `split` (Zones) parts each at the service
 * line, so its deep and short zones answer apart; a click still takes both.
 */
function LaneHitAreas({
  pinned,
  split,
  onPin,
  onHover,
}: {
  pinned: ApproachLane | null;
  split: boolean;
  onPin: (lane: ApproachLane, at: CourtClick) => void;
  onHover: (lane: ApproachLane | null, deep?: boolean) => void;
}) {
  const top =
    APPROACH_LANE_Y - APRON_FONT_ASCENT * COURT_LABEL_SIZE - LANE_HIT_PAD;
  const parts: { deep?: boolean; y1: number; y2: number }[] = split
    ? [
        { deep: true, y1: top, y2: SECTION_SPLIT_Y },
        { deep: false, y1: SECTION_SPLIT_Y, y2: VIEWER_COURT.netY },
      ]
    : [{ y1: top, y2: VIEWER_COURT.netY }];
  return (
    <g data-approach-lane-hits="" aria-hidden="true">
      {(["left", "middle", "right"] as const).flatMap((lane) => {
        const x = laneX(lane);
        return parts.map(({ deep, y1, y2 }) => (
          <rect
            key={`${lane}-${deep ?? "all"}`}
            data-approach-lane-hit={lane}
            data-pinned={lane === pinned ? "" : undefined}
            x={x.x1}
            y={y1}
            width={x.x2 - x.x1}
            height={y2 - y1}
            fill="transparent"
            onClick={(event) => onPin(lane, event)}
            onMouseEnter={() => onHover(lane, deep)}
            onMouseLeave={() => onHover(null)}
          />
        ));
      })}
    </g>
  );
}

/** The Statistics row a band on `cut`'s court stands for: the chart's own
 *  bands are its Depth rows, a placement chart's contact bands its Contact
 *  rows (`CONTACT_GROUP_KEY`). */
function courtBandRow(
  cut: Cut,
  band: "depth" | "contact",
  key: string,
): CourtPinnedRow | null {
  if (band === bandKindFor(cut)) return { group: "depth", row: key };
  if (band === "contact" && bandKindFor(cut) === "depth")
    return { group: CONTACT_GROUP_KEY, row: key };
  return null;
}

/** A lane's third of the singles court, left to right (`laneOf`). */
function laneX(lane: ApproachLane): { x1: number; x2: number } {
  const third = (VIEWER_COURT.singlesRight - VIEWER_COURT.singlesLeft) / 3;
  const i = lane === "left" ? 0 : lane === "middle" ? 1 : 2;
  const x1 = VIEWER_COURT.singlesLeft + i * third;
  return { x1, x2: x1 + third };
}

/** The outline's stroke: dashed, so it reads as a
 *  marker laid over the court and never as one of its painted lines. */
const OUTLINE_STROKE = {
  fill: "none",
  stroke: MARKER_INK,
  strokeWidth: 1.5,
  strokeDasharray: "4 3",
  vectorEffect: "non-scaling-stroke",
} as const;

/**
 * A hovered, picked or pinned section's place on the court, marked by the
 * dashed line or two that part it from its neighbours — never a box. The
 * court's own lines already draw a section's outer edges (a zone's service
 * line, net and sideline, Deep's baseline), so only the edges it shares with
 * another section are drawn, where they really are: Deuce wide gets the line
 * between it and Body, Body the lines either side, Deep the one above Mid.
 *
 * - **Serve zone:** the edges shared with a zone of the same service box,
 *   from the service line to the net.
 * - **Lane:** the edges shared with another third, from the far baseline to
 *   the net.
 * - **Depth band:** the edges shared with another band, across the singles
 *   court.
 * - **Contact band:** the same edges, but ruled across the whole stage. A
 *   contact band is how far behind the baseline the ball was met, a depth
 *   with no sides, and its marks run past the singles lines
 *   (`viz-bands-overlay.tsx`, `BAND_BLEED`).
 */
function OutlineRect({
  outline,
  painted,
}: {
  outline: CourtOutline;
  /** Zones: a contact zone is painted inside the singles lines, so its
   *  outline stops there too. */
  painted: boolean;
}) {
  const lines: { x1: number; y1: number; x2: number; y2: number }[] = [];
  if (outline.kind === "zone") {
    const index = ZONES.findIndex((z) => z.key === outline.key);
    const cell = zoneCellX(index);
    const y1 = VIEWER_COURT.farServiceY;
    const y2 = VIEWER_COURT.netY;
    // Three zones to a box: 0–2 deuce, 3–5 ad.
    if (index % 3 !== 0) lines.push({ x1: cell.x1, x2: cell.x1, y1, y2 });
    if (index % 3 !== 2) lines.push({ x1: cell.x2, x2: cell.x2, y1, y2 });
  } else if (outline.kind === "lane") {
    const lane = laneX(outline.lane);
    const y1 =
      outline.deep === false ? SECTION_SPLIT_Y : VIEWER_COURT.farBaselineY;
    const y2 = outline.deep === true ? SECTION_SPLIT_Y : VIEWER_COURT.netY;
    if (outline.lane !== "left")
      lines.push({ x1: lane.x1, x2: lane.x1, y1, y2 });
    if (outline.lane !== "right")
      lines.push({ x1: lane.x2, x2: lane.x2, y1, y2 });
  } else {
    const edges = viewerBandEdges(outline.band, outline.dividersFt);
    const { left, width } = bandSpan(outline.band === "depth" || painted);
    const x1 = left;
    const x2 = left + width;
    const last = edges.length - 2;
    if (outline.index > 0) {
      const y = edges[outline.index];
      lines.push({ x1, x2, y1: y, y2: y });
    }
    if (outline.index < last) {
      const y = edges[outline.index + 1];
      lines.push({ x1, x2, y1: y, y2: y });
    }
  }
  return (
    <g
      data-viz-outline={
        outline.kind === "band" && outline.band === "contact"
          ? "contact"
          : outline.kind
      }
      pointerEvents="none"
    >
      {lines.map((line, index) => (
        <line key={index} {...line} {...OUTLINE_STROKE} />
      ))}
    </g>
  );
}

/** The pill's and the card's play glyph: a solid triangle in `fill`. */
function PlayGlyph({ size, fill }: { size: number; fill: string }) {
  return (
    <svg
      aria-hidden="true"
      width={size}
      height={size}
      viewBox="0 0 10 10"
      className="shrink-0"
    >
      <path d="M2.5 1.2 L8.8 5 L2.5 8.8 Z" fill={fill} />
    </svg>
  );
}

/** Which mark of a pair the pointer is on — for screen readers only; the
 *  card's rows say both ends. */
function ReadoutPart({ readout }: { readout: MarkReadout }) {
  if (readout.part === undefined) return null;
  return (
    <span data-viz-readout-part="" className="sr-only">
      {readout.part}
    </span>
  );
}

/**
 * The hover (or keyboard focus) readout, board Readout-C: a one-line dark
 * pill beside the mark — the shot and its call, the score, and a white play
 * badge when the point can be watched. A label, not a control: the pointer
 * passes through it, and the mark's own `aria-label` already says it.
 */
function MarkPill({
  readout,
  side,
  style,
}: {
  readout: MarkReadout;
  side: string | undefined;
  style: React.CSSProperties;
}) {
  return (
    <div
      data-viz-readout=""
      data-viz-readout-pill=""
      data-viz-readout-side={side}
      aria-hidden="true"
      className={cn(
        "pointer-events-none absolute z-[2] flex items-center gap-2 rounded-full whitespace-nowrap",
        readout.watch ? "py-[5px] pr-[5px] pl-[11px]" : "px-[11px] py-1.5",
      )}
      style={style}
    >
      <ReadoutPart readout={readout} />
      <span
        data-viz-readout-title=""
        className="min-w-0 truncate text-[12px] leading-[1.35] font-medium text-white"
      >
        {readout.title}
      </span>
      {readout.score !== null && (
        <span className="shrink-0 text-[11px] leading-[1.35] text-[var(--on-dark)] tabular-nums">
          {readout.score}
        </span>
      )}
      {readout.watch && (
        <span
          data-viz-readout-play=""
          className="flex size-[18px] shrink-0 items-center justify-center rounded-full bg-white"
        >
          <PlayGlyph size={8} fill="var(--ink-900)" />
        </span>
      )}
    </div>
  );
}

/** A card row's 9px glyph: the mark's own solid dot. */
function EndGlyph({ fill }: { fill: string }) {
  return (
    <svg
      aria-hidden="true"
      width={9}
      height={9}
      viewBox="0 0 9 9"
      className="shrink-0"
    >
      <circle cx={4.5} cy={4.5} r={4.5} fill={fill} />
    </svg>
  );
}

/**
 * The selected mark's pinned card, board Readout-C: the title and score,
 * where in the match (and, on a season court, which match), the "Hit from" /
 * "Landed" rows when the shot has both ends recorded (in any view), and —
 * under a hairline — "Watch point", a real button that watches the point (as
 * a second click on the mark does), or "No video for this point".
 *
 * Unlike the pill it takes the pointer: `data-chrome` keeps a press on it
 * from panning the court, and `data-viz-readout` from deselecting.
 */
function MarkCard({
  readout,
  dot,
  side,
  style,
  onWatch,
  onEnter,
}: {
  readout: MarkReadout;
  dot: VizDot;
  side: string | undefined;
  style: React.CSSProperties;
  onWatch: () => void;
  onEnter?: () => void;
}) {
  const fill = fillFor(dot);
  const rows: { kind: "hit" | "landed"; label: string; value: string }[] =
    readout.hitFrom !== null && readout.landed !== null
      ? [
          { kind: "hit", label: HIT_FROM_LABEL, value: readout.hitFrom },
          { kind: "landed", label: LANDED_LABEL, value: readout.landed },
        ]
      : [];
  return (
    <div
      data-viz-readout=""
      data-viz-readout-card=""
      data-viz-readout-side={side}
      data-chrome=""
      className={`absolute z-[2] flex cursor-default flex-col gap-0.5 p-3 ${DARK_READOUT_CLASS}`}
      style={style}
      onPointerEnter={onEnter}
    >
      <ReadoutPart readout={readout} />
      <span className="flex items-baseline gap-3">
        <span
          data-viz-readout-title=""
          className="min-w-0 text-[12px] leading-[1.35] font-medium text-white"
        >
          {readout.title}
        </span>
        {readout.score !== null && (
          <span className="ml-auto shrink-0 text-[11px] leading-[1.35] text-[var(--on-dark)] tabular-nums">
            {readout.score}
          </span>
        )}
      </span>
      {readout.where !== null && (
        <span
          data-viz-readout-where=""
          className="text-[11px] leading-[1.45] text-[var(--on-dark)]"
        >
          {readout.where}
        </span>
      )}
      {readout.match !== null && (
        <span
          data-viz-readout-match=""
          className="text-[11px] leading-[1.45] text-[var(--on-dark)]"
        >
          {readout.match}
        </span>
      )}
      {rows.length > 0 && (
        <span className="mt-1.5 flex flex-col gap-1">
          {rows.map((row) => (
            <span
              key={row.kind}
              data-viz-readout-row={row.kind}
              className="flex items-center gap-2 text-[11px] leading-[1.45]"
            >
              <EndGlyph fill={fill} />
              <span className="w-[60px] shrink-0 text-[var(--on-dark)]">
                {row.label}
              </span>
              <span
                // T9's "Contact not recorded", folded into the Hit from row.
                {...(row.kind === "hit" && readout.contact !== undefined
                  ? { "data-viz-readout-contact": "" }
                  : {})}
                className="min-w-0 text-white"
              >
                {row.value}
              </span>
            </span>
          ))}
        </span>
      )}
      <span
        data-viz-readout-action=""
        className="focus-on-dark mt-2 border-t border-[rgba(255,255,255,0.12)] pt-2"
      >
        {readout.watch ? (
          <button
            type="button"
            data-viz-readout-watch=""
            onClick={onWatch}
            className="-mx-1 flex items-center gap-1.5 rounded-[var(--radius-button)] px-1 text-[12px] leading-[1.35] font-medium text-white hover:text-[var(--on-dark-strong)]"
          >
            <PlayGlyph size={9} fill="#fff" />
            {WATCH_POINT_LABEL}
          </button>
        ) : (
          <span
            data-viz-readout-no-video=""
            className="text-[11px] leading-[1.45] text-[var(--on-dark)]"
          >
            {NO_VIDEO_LABEL}
          </span>
        )}
      </span>
    </div>
  );
}

/* ── The court itself ───────────────────────────────────────────────────── */

/**
 * Static geometry, so it never re-renders with the zoom or the pan. Every
 * line carries `vector-effect="non-scaling-stroke"`, which is only meaningful
 * now that the `<svg>` itself is the thing being scaled (see the file
 * docstring) — the court keeps hairlines at 320% instead of fattening them.
 */
const CourtLines = memo(function CourtLines({
  bare,
}: {
  /** The far half's lines that would cut through its zones, left out: both
   *  the service line and the centre one, or the centre one alone. */
  bare?: "both" | "centre";
}) {
  const left = VIEWER_COURT.doubles.x;
  const right = VIEWER_COURT.doubles.x + VIEWER_COURT.doubles.w;
  const top = VIEWER_COURT.farBaselineY;
  const bottom = VIEWER_COURT.nearBaselineY;
  const centreMark = 8;
  // The baselines come first and alone get square caps: with butt caps each
  // corner stroke stops at the other's centreline, leaving a missing
  // quarter-square at all four corners that shows plainly when zoomed in. A
  // square cap runs the baseline on by half a line width, just over the
  // sideline's outer edge. Every other line ends inside a crossing line, where
  // a butt end is already hidden.
  const baselines: [number, number, number, number][] = [
    [left, top, right, top],
    [left, bottom, right, bottom],
  ];
  const segments: [number, number, number, number][] = [
    [left, top, left, bottom],
    [right, top, right, bottom],
    [VIEWER_COURT.singlesLeft, top, VIEWER_COURT.singlesLeft, bottom],
    [VIEWER_COURT.singlesRight, top, VIEWER_COURT.singlesRight, bottom],
    [
      VIEWER_COURT.singlesLeft,
      VIEWER_COURT.nearServiceY,
      VIEWER_COURT.singlesRight,
      VIEWER_COURT.nearServiceY,
    ],
    [
      VIEWER_COURT.centreX,
      bare ? VIEWER_COURT.netY : VIEWER_COURT.farServiceY,
      VIEWER_COURT.centreX,
      VIEWER_COURT.nearServiceY,
    ],
    [VIEWER_COURT.centreX, bottom - centreMark, VIEWER_COURT.centreX, bottom],
  ];
  if (bare !== "both")
    segments.push([
      VIEWER_COURT.singlesLeft,
      VIEWER_COURT.farServiceY,
      VIEWER_COURT.singlesRight,
      VIEWER_COURT.farServiceY,
    ]);
  if (!bare)
    segments.push([
      VIEWER_COURT.centreX,
      top,
      VIEWER_COURT.centreX,
      top + centreMark,
    ]);
  return (
    <>
      <g
        stroke={LINE_COLOR}
        strokeWidth={VIEWER_COURT.lineWidth * LINE_SCALE}
        fill="none"
      >
        {baselines.map(([x1, y1, x2, y2], index) => (
          <line
            key={`baseline-${index}`}
            x1={x1}
            y1={y1}
            x2={x2}
            y2={y2}
            strokeLinecap="square"
          />
        ))}
        {segments.map(([x1, y1, x2, y2], index) => (
          <line key={index} x1={x1} y1={y1} x2={x2} y2={y2} />
        ))}
      </g>
      <line
        x1={VIEWER_COURT.netX1}
        y1={VIEWER_COURT.netY}
        x2={VIEWER_COURT.netX2}
        y2={VIEWER_COURT.netY}
        stroke={LINE_COLOR}
        strokeWidth={VIEWER_COURT.netWidth * LINE_SCALE}
      />
    </>
  );
});

/* ── Marks ──────────────────────────────────────────────────────────────── */

/**
 * Every mark, memoised away from the transform (fix round 1). A mark's
 * coordinates are viewBox units, so neither the pan (which lives on the
 * wrapper's `translate`) nor the zoom (which lives on the `<svg>`'s width and
 * height) changes a single one of them — this subtree can and must sit still
 * through a drag. Only `activeId`/`focusedId` move it.
 *
 * `buildReadout` runs here ONCE per dot per dot-array change, not per mark per
 * render, and produces both the hover title and the full announced label
 * (title + every line, fix round 1 #9 — a sighted user gets the card, a
 * screen-reader user must get the same facts).
 */
const MarkLayer = memo(function MarkLayer({
  cut,
  ends,
  dots,
  subjectName,
  activeId,
  focusedId,
  selectedId,
  rovingId,
  focusIds,
  interactive,
  onActivate,
  onDeactivate,
  onRove,
  onSelect,
  onPointPart,
}: {
  cut: Cut;
  ends: CourtEnds | null;
  dots: VizDot[];
  focusIds: ReadonlySet<string> | null;
  subjectName: string;
  /** `false` while the band editor is open: no mark is a tab stop, so Tab
   *  goes from the dividers straight to the slab. */
  interactive: boolean;
  activeId: string | null;
  focusedId: string | null;
  selectedId: string | null;
  /** Final review #3: the ONE mark that is a tab stop. `null` means "the
   *  first one" — nobody has moved within the group yet. */
  rovingId: string | null;
  onActivate: (id: string, keyboard: boolean) => void;
  onDeactivate: (id: string) => void;
  onRove: (id: string) => void;
  onSelect: (id: string) => void;
  /** Which of a pair's two marks the pointer is on (or the
   *  keyboard reached: the placement). Stable identity. */
  onPointPart: (id: string, part: PairPart) => void;
}) {
  const placed = useMemo(
    () =>
      dots.flatMap((dot) => {
        // The mark's ends under this view. One with neither — Contact, on
        // a shot whose contact was never recorded — is not drawn at all.
        const { placement, contact } = markEnds(cut, ends, dot);
        const anchor = placement ?? contact;
        if (anchor === null) return [];
        const { x, y } = anchor;
        const label = dot.meta
          ? (() => {
              const r = buildReadout(dot.meta, { subject: subjectName }, cut);
              return [r.title, ...r.lines].join(" — ");
            })()
          : `${subjectName} — mark`;
        // `pair`: both ends drawn — the same dot's contact, in the near
        // half, is the second mark of ONE interactive group. Otherwise the
        // mark is `end` alone, at `x`/`y`.
        const pair = placement !== null && contact !== null ? contact : null;
        const end: PairPart = placement !== null ? "placement" : "contact";
        return [{ dot, x, y, pair, end, fill: fillFor(dot), label }];
      }),
    [dots, cut, ends, subjectName],
  );
  // A court of pairs (Both): pointing at one shot sets every other back, so
  // its two ends and the line between them are what is left to read.
  const pairsCourt =
    isPlacementCut(cut) && courtEndsDrawn(cut, ends) === "both";

  // The tab stop: whichever mark was last focused, else the first. A
  // `rovingId` left over from a previous dot set (a filter edit) no longer
  // matches anything, so it falls back rather than leaving the group with no
  // entry point at all.
  const rovingIndex = Math.max(
    0,
    placed.findIndex(({ dot }) => dot.id === rovingId),
  );

  function handleKeyDown(
    e: React.KeyboardEvent<SVGGElement>,
    index: number,
  ): void {
    const next = nextMarkIndex(index, placed.length, e.key);
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      e.stopPropagation();
      onSelect(placed[index].dot.id);
      return;
    }
    if (next === null) {
      // Still swallow an arrow the group owns but cannot act on (the first
      // or last mark), so it doesn't fall through to the viewer's window
      // handler and pan the court out from under the focused mark.
      if (e.key.startsWith("Arrow") || e.key === "Home" || e.key === "End") {
        e.preventDefault();
        e.stopPropagation();
      }
      return;
    }
    e.preventDefault();
    e.stopPropagation();
    const target = placed[next].dot.id;
    onRove(target);
    // The tab stop moves with focus, so the DOM node for `target` is the one
    // to focus — found by its own data attribute inside THIS svg, rather than
    // a ref array that would have to be rebuilt for every dot on every
    // filter change.
    const node = e.currentTarget
      .closest("svg")
      ?.querySelector(`[data-viz-mark="${CSS.escape(target)}"]`);
    if (node instanceof SVGElement || node instanceof HTMLElement) {
      node.focus();
    }
  }

  return (
    <>
      {placed.map(({ dot, x, y, pair, end, fill, label }, index) => {
        const isSelected = dot.id === selectedId;
        const isFocused = dot.id === focusedId;
        const isActive = dot.id === activeId;
        // A pair rings BOTH its marks whenever it is the one being read —
        // hovered, focused or selected — and a dashed line joins them, so
        // the eye finds the other half.
        const pairLit = pair !== null && (isSelected || isActive);
        const dimmed =
          selectedId !== null
            ? !isSelected && !(pairsCourt && isActive)
            : pairsCourt && activeId !== null
              ? !isActive
              : focusIds !== null && !focusIds.has(dot.id);
        // A pair's two ends carry this themselves, a single mark's is its
        // group's.
        const dim = dimmed ? UNSELECTED_OPACITY : undefined;
        return (
          <g
            key={dot.id}
            data-viz-mark={dot.id}
            data-active={dot.id === activeId || undefined}
            // Final review #3: a roving tabindex — ONE tab stop for the whole
            // court, not one per mark. On `rallyPosition` that was 150-250
            // Tab presses before a keyboard user reached the View menu.
            tabIndex={interactive && index === rovingIndex ? 0 : -1}
            role="button"
            aria-label={label}
            aria-pressed={dot.id === selectedId}
            // A mark that joins the court (a pick or filter let go, "Back
            // to all points") fades in rather than popping; one already on
            // court keeps its node (keyed by id) and never re-runs it. A
            // dim or undim eases too. Opacity only: no stagger, no travel —
            // 200 marks choreographed would be noise, and the counts and
            // bands are what say the numbers changed.
            className="animate-[fadeIn_var(--duration-hover)_var(--ease-chart)] cursor-pointer transition-opacity duration-[var(--duration-hover)] outline-none"
            opacity={pair === null ? dim : undefined}
            onMouseEnter={() => onActivate(dot.id, false)}
            onMouseLeave={() => onDeactivate(dot.id)}
            onFocus={(e) => {
              const keyboard = e.currentTarget.matches(":focus-visible");
              // The keyboard reaches a pair as one stop: its card reads the
              // placement. A click's focus keeps the mark it landed on.
              if (keyboard && pair !== null) onPointPart(dot.id, "placement");
              onActivate(dot.id, keyboard);
            }}
            onBlur={() => onDeactivate(dot.id)}
            onKeyDown={(e) => handleKeyDown(e, index)}
            onClick={(e) => {
              e.stopPropagation();
              // A click on the SELECTED mark is its second click: the shell
              // watches it (`select`), it does not step the stack.
              if (dot.id === selectedId) {
                onSelect(dot.id);
                return;
              }
              // Two shots can land on the same coordinate (within 0.5
              // units). A click on a mark that is NOT the selected one, while
              // another mark of its stack is, steps the selection to the next
              // mark of that stack, so the one underneath is selectable too;
              // with nothing of the stack selected it selects the mark
              // clicked. Once the stepped-to mark is the one under the
              // pointer, the next click watches it. A mark wholly hidden
              // under another is reached from the Points list or the arrow
              // keys.
              const stack = placed.filter(
                (item) => Math.hypot(item.x - x, item.y - y) < 0.5,
              );
              const selectedIndex = stack.findIndex(
                (item) => item.dot.id === selectedId,
              );
              const next =
                selectedIndex < 0
                  ? dot.id
                  : stack[(selectedIndex + 1) % stack.length].dot.id;
              onSelect(next);
            }}
          >
            {pair === null ? (
              <MarkBody
                x={x}
                y={y}
                dot={dot}
                fill={fill}
                end={end}
                focused={isFocused}
                ringed={isSelected}
                selected={isSelected}
              />
            ) : (
              <>
                {pairLit && (
                  <line
                    data-viz-pair-link=""
                    x1={pair.x}
                    y1={pair.y}
                    x2={x}
                    y2={y}
                    pointerEvents="none"
                    {...PAIR_LINK_STROKE}
                  />
                )}
                {(
                  [
                    ["contact", pair.x, pair.y],
                    ["placement", x, y],
                  ] as const
                ).map(([part, px, py]) => (
                  <g
                    key={part}
                    data-viz-mark-part={part}
                    className="transition-opacity duration-[var(--duration-hover)]"
                    opacity={dim}
                    onMouseEnter={() => onPointPart(dot.id, part)}
                  >
                    <MarkBody
                      x={px}
                      y={py}
                      dot={dot}
                      fill={fill}
                      end={part}
                      focused={isFocused}
                      ringed={pairLit}
                      selected={isSelected}
                      pair
                    />
                  </g>
                ))}
              </>
            )}
          </g>
        );
      })}
      {(() => {
        // A selected pair is drawn LAST, so neither of its marks sits under
        // another point's. Its interactive group keeps its place in the DOM —
        // moving a focused node blurs it, and the roving order is the dots'
        // own — so what rises is a copy of its link, rings and marks, which
        // takes no pointer and says nothing to a screen reader.
        const top = placed.find(
          (item) => item.dot.id === selectedId && item.pair !== null,
        );
        if (!top || top.pair === null) return null;
        return (
          <g
            data-viz-raised={top.dot.id}
            aria-hidden="true"
            pointerEvents="none"
          >
            <line
              x1={top.pair.x}
              y1={top.pair.y}
              x2={top.x}
              y2={top.y}
              {...PAIR_LINK_STROKE}
            />
            {[top.pair, { x: top.x, y: top.y }].map((p, i) => (
              <g key={i}>
                <circle
                  cx={p.x}
                  cy={p.y}
                  r={SELECTED_RING_R}
                  fill="none"
                  stroke={MARKER_INK}
                  strokeWidth={SELECTED_RING_W}
                />
                {/* Grows with the group it copies: `data-viz-mark-glyph`
                    carries the easing, and the scale is the one globals.css
                    gives an active mark's glyph, written here because the
                    copy is not itself a `[data-viz-mark]`. */}
                <g
                  data-viz-mark-glyph=""
                  style={
                    top.dot.id === activeId
                      ? { transform: `scale(${ACTIVE_GLYPH_SCALE})` }
                      : undefined
                  }
                >
                  <Mark dot={top.dot} x={p.x} y={p.y} fill={top.fill} />
                </g>
              </g>
            ))}
          </g>
        );
      })()}
    </>
  );
});

/**
 * One mark's drawing inside its interactive group: the keyboard ring, the
 * selection ring, the hit area and the glyph. A mark with one end draws one;
 * a pair draws one at each of its two places, both under the same group, so
 * the pair is one tab stop, one hover and one selection. `end` names
 * which place this is; both draw the same glyph.
 */
function MarkBody({
  x,
  y,
  dot,
  fill,
  end,
  focused,
  ringed,
  selected,
  pair = false,
}: {
  x: number;
  y: number;
  dot: VizDot;
  fill: string;
  end: PairPart;
  focused: boolean;
  /** Draw the ring: the selection, or a pair being read. */
  ringed: boolean;
  selected: boolean;
  pair?: boolean;
}) {
  return (
    <>
      {focused && (
        // Fix round 1 #10: a keyboard-only ring OUTSIDE the hover halo.
        // `outline-none` alone left a focused mark indistinguishable
        // from a hovered one; this is the affordance the outline was.
        <circle
          cx={x}
          cy={y}
          r={FOCUS_RING_R}
          fill="none"
          stroke="var(--ink-900)"
          strokeWidth={1.4}
          strokeOpacity={0.85}
          vectorEffect="non-scaling-stroke"
        />
      )}
      {ringed && (
        <circle
          data-viz-selected-ring={selected ? "" : undefined}
          data-viz-pair-ring={pair ? "" : undefined}
          cx={x}
          cy={y}
          r={SELECTED_RING_R}
          fill="none"
          stroke={MARKER_INK}
          strokeWidth={SELECTED_RING_W}
        />
      )}
      {/* The hit area: the mark grown by a hair, so the readout comes
                up over the point and not a mark's width off it (it was r 9
                round a 2.2 mark, and answered 18px from its centre). */}
      {/* Plus a 3px ring that does not scale (a transparent
                non-scaling stroke still takes the pointer), so zoomed out
                to Full court the target never shrinks to a pixel or two. */}
      <circle
        cx={x}
        cy={y}
        r={MARK_HIT_R}
        fill="transparent"
        stroke="transparent"
        strokeWidth={MARK_HIT_FLOOR_PX}
        vectorEffect="non-scaling-stroke"
      />
      {/* Grows a little while hovered or focused (`data-active`,
                globals.css `[data-viz-mark-glyph]`): the point you are on
                answers under the pointer as well as in the readout. */}
      <g data-viz-mark-glyph="" data-viz-mark-end={end}>
        <Mark dot={dot} x={x} y={y} fill={fill} />
      </g>
    </>
  );
}

/**
 * The heat layer's per-dot projection for this frame — module-level per cut,
 * so the heat map's own `useMemo` has a stable identity to key on (the same
 * contract `court-art.tsx` honours).
 */
const VIEWER_PROJECTORS: Record<
  Cut,
  (dot: VizDot) => {
    cx: number;
    cy: number;
  }
> = {
  serve: (d) => toCxCy("serve", d),
  returnPlacement: (d) => toCxCy("returnPlacement", d),
  returnContact: (d) => toCxCy("returnContact", d),
  rallyPosition: (d) => toCxCy("rallyPosition", d),
  rallyPlacement: (d) => toCxCy("rallyPlacement", d),
  errors: (d) => toCxCy("errors", d),
  approaches: (d) => toCxCy("approaches", d),
};

function toCxCy(cut: Cut, dot: VizDot): { cx: number; cy: number } {
  const { x, y } = projectViewerDot(cut, dot);
  return { cx: x, cy: y };
}

function Mark({
  dot,
  x,
  y,
  fill,
}: {
  dot: VizDot;
  x: number;
  y: number;
  fill: string;
}) {
  // Drawn at its own size; the hover's slight growth is its wrapper's
  // (`data-viz-mark-glyph`), and a selected mark keeps its size inside the
  // ring.
  const r = VIEWER_COURT.markRadius;

  if (dot.shape === "star") {
    return (
      <polygon
        points={starPoints(x, y, r * ACE_STAR_RADIUS_RATIO)}
        fill={fill}
        stroke="#000"
        strokeWidth={VIEWER_COURT.markStroke}
      />
    );
  }
  if (dot.shape === "triangle") {
    return (
      <polygon
        // RULING (fix round 1): triangles are apex-UP on screen. This frame is
        // drawn upright with no group rotation — unlike the in-shell return
        // frames, whose own `rotate(90)`/`rotate(180deg)` is exactly what the
        // "contact"/"placement" kinds pre-compensate for. Here the unrotated
        // "serve" kind IS apex-up; pinned by `tests/court-geometry.spec.ts`.
        points={trianglePointsFor("serve", x, y, r)}
        fill={fill}
        stroke="#000"
        strokeWidth={VIEWER_COURT.markStroke}
      />
    );
  }
  return (
    <circle
      cx={x}
      cy={y}
      r={r}
      fill={fill}
      stroke="#000"
      strokeWidth={VIEWER_COURT.markStroke}
    />
  );
}

/**
 * The serve cut's service-box vocabulary (P2b): WIDE·BODY·T twice across the
 * far service boxes and DEUCE COURT / AD COURT above the far baseline —
 * names only (plan §5). Each zone's rate and count live in the Statistics
 * panel, whose row hover outlines the zone here.
 *
 * A zone with serves in it still answers the pointer: a transparent hit area
 * over its service-box cell (under the marks, so it never takes one's
 * hover) shows the zone's readout on hover and pins it on a tap, and carries
 * the zone's sentence for a screen reader. On Zones the cells themselves
 * (`data-serve-zone-cell`) take the pointer, so the hit area stands aside.
 */
function ServeBoxLabels({
  zoneStats,
  subjectName,
  cellsDrawn,
  onZoneHover,
  onZonePin,
}: {
  zoneStats: Record<ZoneKey, ZoneStats> | null;
  subjectName: string;
  /** The Zones chart's own cells are drawn and answer the pointer. */
  cellsDrawn: boolean;
  onZoneHover: (zone: ZoneKey | null) => void;
  onZonePin: (zone: ZoneKey, at: CourtClick) => void;
}) {
  return (
    <>
      <g
        fill={WORD_INK}
        fontFamily="var(--font-mono)"
        fontSize={COURT_LABEL_SIZE}
        letterSpacing={COURT_LABEL_TRACKING}
        textAnchor="middle"
        aria-hidden="true"
        style={{ pointerEvents: "none" }}
      >
        <text
          data-serve-side-label=""
          x={DEUCE_LABEL_X}
          y={COURT_SIDE_LABEL_Y}
          fillOpacity={COURT_SIDE_LABEL_OPACITY}
        >
          DEUCE COURT
        </text>
        <text
          data-serve-side-label=""
          x={AD_LABEL_X}
          y={COURT_SIDE_LABEL_Y}
          fillOpacity={COURT_SIDE_LABEL_OPACITY}
        >
          AD COURT
        </text>
        {ZONES.map((zone, index) => {
          const cell = zoneCellX(index);
          return (
            <text
              key={zone.key}
              data-serve-zone-label={zone.key}
              x={(cell.x1 + cell.x2) / 2}
              y={ZONE_LABEL_Y}
              fillOpacity={COURT_LABEL_OPACITY}
            >
              {zone.label.toUpperCase()}
            </text>
          );
        })}
      </g>
      {zoneStats !== null && (
        <g style={cellsDrawn ? { pointerEvents: "none" } : undefined}>
          {ZONES.map((zone, index) => {
            const stats = zoneStats[zone.key];
            if (stats.count === 0) return null;
            const cell = zoneCellX(index);
            return (
              <rect
                key={zone.key}
                data-serve-zone={zone.key}
                role="img"
                aria-label={`${subjectName} — ${ZONE_NAME[zone.key]}: ${stats.winPct}% of ${stats.count} points won`}
                x={cell.x1}
                y={VIEWER_COURT.farServiceY}
                width={cell.x2 - cell.x1}
                height={VIEWER_COURT.netY - VIEWER_COURT.farServiceY}
                fill="transparent"
                onMouseEnter={() => onZoneHover(zone.key)}
                onMouseLeave={() => onZoneHover(null)}
                onClick={(event) => onZonePin(zone.key, event)}
              />
            );
          })}
        </g>
      )}
    </>
  );
}
