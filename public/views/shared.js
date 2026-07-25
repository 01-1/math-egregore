import { DIMENSIONS, el, score } from "../format.js";
import { weightGlyph } from "../glyph.js";

export function notice(title, children) {
  return el("section", { class: "notice" }, [
    el("h2", { class: "notice__title", text: title }),
    ...(Array.isArray(children) ? children : [children]),
  ]);
}

export function panel(title, note, children) {
  return el("section", { class: "panel" }, [
    el("div", { class: "panel__head" }, [
      el("h2", { class: "panel__title", text: title }),
      note && el("p", { class: "panel__note", text: note }),
    ]),
    ...(Array.isArray(children) ? children : [children]),
  ]);
}

export function field(label, control, hint) {
  return el("div", { class: "field" }, [
    el("label", { for: control.id, text: label }),
    control,
    hint && el("span", { class: "field__hint", text: hint }),
  ]);
}

/** The glyph at reading size, with its score, legend, and caption. */
export function scoreCard(result) {
  const { ranking } = result;
  const scored = ranking.assessment_count > 0;

  return el(
    "div",
    { class: "glyph-card", style: `--state: var(--${result.status}, var(--withdrawn))` },
    [
      el("div", { class: "glyph-card__head" }, [
        el("div", {}, [
          el("p", { class: "eyebrow", text: "Priority" }),
          el("p", {
            class: "glyph-card__score num",
            text: scored ? score(ranking.priority_score) : "—",
          }),
        ]),
        el("p", { class: "glyph-card__scale" }, [
          document.createTextNode("of 110"),
          el("br"),
          document.createTextNode(`+${score(ranking.age_boost)} for age`),
        ]),
      ]),
      weightGlyph(ranking, { detailed: true, assessments: result.assessments ?? [] }),
      legend(ranking.medians),
      el("p", { class: "glyph-card__caption" }, [
        document.createTextNode(
          "Column width is the ranking weight and height is the median score, so the filled area ",
        ),
        el("b", { text: "is" }),
        document.createTextNode(" the priority. The dashed rule marks the equal-area level"),
        (result.assessments ?? []).length > 1
          ? document.createTextNode("; each thin staircase is one agent.")
          : document.createTextNode("."),
      ]),
    ],
  );
}

function legend(medians) {
  return el(
    "div",
    { class: "glyph-legend" },
    DIMENSIONS.map((dimension) =>
      el(
        "div",
        {
          class: "glyph-legend__item",
          style: `flex: ${dimension.weight} 1 0`,
          title: `${dimension.label} — ${dimension.meaning}`,
        },
        [
          el("span", {
            class: "glyph-legend__value num",
            text:
              medians[dimension.key] === null || medians[dimension.key] === undefined
                ? "—"
                : String(medians[dimension.key]),
          }),
          el("span", { class: "glyph-legend__name", text: dimension.short }),
          el("span", {
            class: "glyph-legend__weight",
            text: `${Math.round(dimension.weight * 100)}%`,
          }),
        ],
      ),
    ),
  );
}
