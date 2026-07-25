// Priority is an area: normalized impact × Bayesian correctness uncertainty.
// The rectangle's width is impact, its height is uncertainty, and its filled
// share of the frame is therefore exactly the queue priority.

import { svg } from "./format.js";

const WIDTH = 100;
const TOP = 5;
const BASE = 53;
const HEIGHT = BASE - TOP;
const VIEW_BOX = `0 0 ${WIDTH} 57`;

export function weightGlyph(ranking, { detailed = false } = {}) {
  const impact = clamp(ranking?.impact_score ?? 0);
  const uncertainty = clamp(ranking?.correctness_uncertainty ?? 0);
  const scored = ranking?.assessment_count > 0;
  const fillWidth = impact * WIDTH;
  const fillHeight = uncertainty * HEIGHT;

  const children = [
    svg("rect", {
      class: "glyph__frame glyph__column-well",
      x: 0,
      y: TOP,
      width: WIDTH,
      height: HEIGHT,
    }),
  ];

  if (scored && fillWidth > 0 && fillHeight > 0) {
    children.push(
      svg(
        "rect",
        {
          class: "glyph__column",
          x: 0,
          y: BASE - fillHeight,
          width: fillWidth,
          height: fillHeight,
          style: "--i: 0",
        },
        svg("title", {
          text: `Impact ${(impact * 100).toFixed(0)}%; uncertainty ${(uncertainty * 100).toFixed(0)}%`,
        }),
      ),
    );
  }

  if (detailed && scored) {
    children.push(
      svg("line", {
        class: "glyph__equal-area",
        x1: fillWidth,
        x2: fillWidth,
        y1: TOP,
        y2: BASE,
      }),
      svg("line", {
        class: "glyph__equal-area",
        x1: 0,
        x2: WIDTH,
        y1: BASE - fillHeight,
        y2: BASE - fillHeight,
      }),
    );
  } else if (detailed) {
    children.push(
      svg("text", {
        class: "glyph__unknown",
        x: WIDTH / 2,
        y: TOP + HEIGHT / 2,
        "text-anchor": "middle",
        "dominant-baseline": "middle",
        text: "Unknown",
      }),
    );
  }

  return svg(
    "svg",
    {
      class: "glyph",
      viewBox: VIEW_BOX,
      role: "img",
      "aria-label": describeRanking(ranking),
    },
    children,
  );
}

export function describeRanking(ranking) {
  if (!ranking || ranking.assessment_count === 0) {
    return "Priority, impact, and uncertainty are unknown until an assessment is recorded.";
  }

  const impact = clamp(ranking.impact_score);
  const uncertainty = clamp(ranking.correctness_uncertainty);
  const priority = Number.isFinite(ranking.priority_score)
    ? ranking.priority_score
    : impact * uncertainty * 100;

  return `Priority ${priority.toFixed(1)} of 100: impact ${(impact * 100).toFixed(0)} percent times Bayesian correctness uncertainty ${(uncertainty * 100).toFixed(0)} percent.`;
}

function clamp(value) {
  return Math.max(0, Math.min(1, Number(value) || 0));
}
