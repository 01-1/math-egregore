// The weight glyph.
//
// The queue ranks a claim by a width-weighted mean of five medians, so the mark
// draws exactly that: each column's WIDTH is the ranking weight, each column's
// HEIGHT is the median score. The filled area is therefore the score itself,
// and the dashed rule sits at the equal-area level — the single height that
// would produce the same score.

import { DIMENSIONS, svg } from "./format.js";

const WIDTH = 100;
const GAP = 1.6;
const TOP = 8;
const BASE = 53;
const HEIGHT = BASE - TOP;
const VIEW_BOX = `0 0 ${WIDTH} 57`;

const COLUMNS = (() => {
  const usable = WIDTH - GAP * (DIMENSIONS.length - 1);
  let x = 0;
  return DIMENSIONS.map((dimension) => {
    const width = usable * dimension.weight;
    const column = { ...dimension, x, width };
    x += width + GAP;
    return column;
  });
})();

function levelY(value) {
  return BASE - (Math.max(0, Math.min(5, value)) / 5) * HEIGHT;
}

function weightedMedian(medians) {
  return DIMENSIONS.reduce(
    (total, dimension) => total + (medians?.[dimension.key] ?? 0) * dimension.weight,
    0,
  );
}

export function weightGlyph(ranking, { detailed = false, assessments = [] } = {}) {
  const medians = ranking?.medians ?? {};
  const scored = ranking?.assessment_count > 0;
  const weighted = weightedMedian(medians);

  const children = [
    svg("rect", {
      class: "glyph__frame",
      x: 0,
      y: TOP,
      width: WIDTH,
      height: HEIGHT,
    }),
  ];

  COLUMNS.forEach((column, index) => {
    const median = medians?.[column.key];
    children.push(
      svg("rect", {
        class: "glyph__column-well",
        x: column.x,
        y: TOP,
        width: column.width,
        height: HEIGHT,
      }),
    );
    if (median === null || median === undefined) return;
    const top = levelY(median);
    if (BASE - top <= 0) return;
    children.push(
      svg(
        "rect",
        {
          class: "glyph__column",
          x: column.x,
          y: top,
          width: column.width,
          height: BASE - top,
          style: `--i: ${index}`,
        },
        detailed ? [] : svg("title", { text: `${column.label}: ${median} of 5` }),
      ),
    );
  });

  // Ruled levels sit on top of the ink, so the 0–5 scale stays readable
  // straight through a filled column.
  if (detailed) {
    for (let level = 1; level < 5; level += 1) {
      children.push(
        svg("line", {
          class: "glyph__level",
          x1: 0,
          x2: WIDTH,
          y1: levelY(level),
          y2: levelY(level),
        }),
      );
    }
  }

  if (scored) {
    children.push(
      svg("line", {
        class: "glyph__equal-area",
        x1: -1,
        x2: WIDTH + 1,
        y1: levelY(weighted),
        y2: levelY(weighted),
      }),
    );
  }

  // Age boost keeps stalled claims from starving: up to 10 points stacked on
  // top of the 100-point score, so it gets its own sliver above the box.
  if (detailed && ranking?.age_boost > 0) {
    const height = (ranking.age_boost / 100) * HEIGHT;
    children.push(
      svg(
        "rect",
        {
          class: "glyph__age",
          x: 0,
          y: TOP - height,
          width: WIDTH,
          height,
          style: `--i: ${DIMENSIONS.length}`,
        },
        svg("title", { text: `Age boost: +${ranking.age_boost.toFixed(2)} points` }),
      ),
    );
  }

  // One thin staircase per agent, so disagreement reads as visible spread.
  if (detailed && assessments.length > 1) {
    for (const assessment of assessments) {
      children.push(svg("path", { class: "glyph__agent", d: staircase(assessment) }));
    }
  }

  return svg(
    "svg",
    {
      class: "glyph",
      viewBox: VIEW_BOX,
      role: "img",
      "aria-label": describe(ranking),
    },
    children,
  );
}

function staircase(values) {
  let path = "";
  let previousY = null;
  for (const column of COLUMNS) {
    const y = levelY(values[column.key] ?? 0);
    if (previousY === null) path += `M ${column.x} ${y}`;
    else path += ` L ${column.x} ${previousY} L ${column.x} ${y}`;
    path += ` L ${column.x + column.width} ${y}`;
    previousY = y;
  }
  return path;
}

function describe(ranking) {
  if (!ranking || ranking.assessment_count === 0) {
    return "No assessments yet, so this claim has no score.";
  }
  const parts = DIMENSIONS.map(
    (dimension) => `${dimension.label} ${ranking.medians[dimension.key]}`,
  ).join(", ");
  const priority =
    ranking.priority_score ??
    weightedMedian(ranking.medians) * 20 + (ranking.age_boost ?? 0);
  return `Priority ${priority.toFixed(1)} of 110. Median scores out of 5: ${parts}.`;
}

export { COLUMNS };
