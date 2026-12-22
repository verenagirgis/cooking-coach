import { describe, expect, it } from "vitest";
import { convert, densityOf, formatQuantity, present, speakDuration, speakQuantity, type Unit } from "../src/core/units.ts";

const q = (quantity: number | null, unit: Unit | null = null, quantityMax: number | null = null) => ({ quantity, unit, quantityMax });

describe("convert", () => {
  it.each([
    [1, "kg", "g", 1000], [1, "lb", "oz", 16], [3, "tsp", "tbsp", 1], [16, "tbsp", "cup", 1], [2, "pint", "quart", 1],
  ] as const)("%s %s to %s", (n, from, to, expected) => {
    const r = convert(n, from, to);
    expect(r.ok && r.quantity).toBeCloseTo(expected, 3);
  });

  it("goes between volume and weight with a known density", () => {
    const flour = convert(2, "cup", "g", "all-purpose flour");
    expect(flour.ok && flour.quantity).toBeCloseTo(240, 0);
    const back = convert(240, "g", "cup", "all-purpose flour");
    expect(back.ok && back.quantity).toBeCloseTo(2, 2);
  });

  it("refuses to guess", () => {
    expect(convert(1, "cup", "g")).toEqual({ ok: false, reason: "needs_ingredient" });
    expect(convert(1, "cup", "g", "chopped kale")).toEqual({ ok: false, reason: "unknown_density" });
    expect(convert(2, "clove", "g", "garlic")).toEqual({ ok: false, reason: "not_convertible" });
    expect(convert(1, "stick", "g", "cinnamon")).toEqual({ ok: false, reason: "not_convertible" });
  });

  it("does not mistake one food for another", () => {
    for (const name of ["almond flour", "coconut milk", "butternut squash", "rice vinegar", "sugar snap peas"]) {
      expect(densityOf(name), name).toBeNull();
    }
    expect(densityOf("unsalted butter")).not.toBeNull();
    expect(densityOf("confectioners' sugar")).not.toBeNull();
  });
});

describe("present", () => {
  it("scales and moves to a sensible unit", () => {
    expect(formatQuantity(present(q(2, "tbsp"), 2, "original", "sugar"))).toBe("¼ cup");
    expect(formatQuantity(present(q(0.25, "cup"), 0.5, "original", "sugar"))).toBe("2 tbsp");
    expect(formatQuantity(present(q(2, null, 3), 2, "original", "carrots"))).toBe("4–6");
  });
  it("leaves the recipe's own amounts alone at scale 1", () => {
    expect(formatQuantity(present(q(3, "tsp"), 1, "original", "yeast"))).toBe("3 tsp");
  });
  it("uses grams for solids and millilitres for liquids", () => {
    expect(formatQuantity(present(q(2, "cup"), 1, "metric", "all-purpose flour"))).toBe("240 g");
    expect(formatQuantity(present(q(1, "cup"), 1, "metric", "buttermilk"))).toBe("235 ml");
    expect(formatQuantity(present(q(1, "stick"), 1, "metric", "butter"))).toBe("115 g");
    expect(formatQuantity(present(q(2, "tsp"), 1, "metric", "salt"))).toBe("2 tsp");
    expect(formatQuantity(present(q(4, "tbsp"), 1, "metric", "unsalted butter"))).toBe("57 g");
  });
  it("converts metric to US", () => {
    expect(formatQuantity(present(q(500, "g"), 1, "us", "beef"))).toBe("1 ⅛ lb");
    expect(formatQuantity(present(q(240, "ml"), 1, "us", "milk"))).toBe("1 cup");
  });
  it("keeps amounts that have no number", () => {
    expect(formatQuantity(present(q(null), 2, "metric", "salt"))).toBe("");
  });
});

describe("speech", () => {
  it.each([
    [q(1.5, "cup"), "1 and a half cups"], [q(0.5, "cup"), "half a cup"], [q(0.25, "tsp"), "a quarter of a teaspoon"],
    [q(1, "tbsp"), "1 tablespoon"], [q(2, "clove", 3), "2 to 3 cloves"], [q(2), "2"], [q(0.5, "oz"), "half an ounce"], [q(240, "g"), "240 grams"],
  ])("%o", (amount, expected) => expect(speakQuantity(amount)).toBe(expected));

  it("speaks durations", () => {
    expect(speakDuration(540)).toBe("9 minutes");
    expect(speakDuration(5400)).toBe("1 hour 30 minutes");
    expect(speakDuration(61)).toBe("1 minute 1 second");
    expect(speakDuration(-5)).toBe("0 seconds");
  });
});
