import type { Recipe } from "./recipe.ts";
import type { Unit } from "./units.ts";

const amt = (quantity: number | null, unit: Unit | null = null, quantityMax: number | null = null) => ({ quantity, quantityMax, unit });
const ing = (id: string, name: string, a: ReturnType<typeof amt>, preparation: string | null = null, optional = false) => ({ id, name, originalName: null, ...a, preparation, optional });
const used = (text: string, ingredientId: string, a: ReturnType<typeof amt>) => ({ text, ingredientId, ...a });
const time = (label: string, min: number, max = min) => ({ label, minSeconds: min * 60, maxSeconds: max * 60 });

/** Written for this project. The demo and the command evals both use it, so it needs no API call. */
export const sampleRecipe: Recipe = {
  title: "Buttermilk Chicken with Tomato Pasta",
  servings: 4,
  ingredients: [
    ing("chicken", "chicken thighs", amt(1.5, "lb"), "boneless"),
    ing("buttermilk", "buttermilk", amt(1, "cup")),
    ing("flour", "all-purpose flour", amt(1, "cup")),
    ing("salt", "kosher salt", amt(2, "tsp"), "divided"),
    ing("olive-oil", "olive oil", amt(3, "tbsp"), "divided"),
    ing("garlic", "garlic", amt(3, "clove"), "thinly sliced"),
    ing("tomatoes", "crushed tomatoes", amt(1, "can"), "28 oz"),
    ing("pasta", "penne pasta", amt(12, "oz")),
    ing("butter", "unsalted butter", amt(2, "tbsp")),
    ing("parmesan", "parmesan", amt(0.5, "cup"), "grated"),
    ing("basil", "basil leaves", amt(null), "torn", true),
  ],
  steps: [
    {
      text: "Mix the buttermilk with 1 teaspoon of the salt, add the chicken, and let it soak for 20 minutes.",
      ingredientIds: ["buttermilk", "salt", "chicken"],
      amounts: [used("1 teaspoon", "salt", amt(1, "tsp"))],
      timings: [time("chicken", 20)],
      comfort: "Just get your hands in there, it's meant to be a bit messy.",
    },
    {
      text: "Warm 1 tablespoon of olive oil in a saucepan over medium heat. Cook the garlic for 1 minute, until fragrant.",
      ingredientIds: ["olive-oil", "garlic"],
      amounts: [used("1 tablespoon", "olive-oil", amt(1, "tbsp"))],
      timings: [time("garlic", 1)],
      comfort: "Keep an eye on it, because garlic turns quickly. You'll smell it when it's ready.",
    },
    {
      text: "Add the crushed tomatoes and the remaining salt. Simmer the sauce for 25 minutes, stirring now and then.",
      ingredientIds: ["tomatoes", "salt"],
      amounts: [],
      timings: [time("sauce", 25)],
      comfort: "The sauce looks after itself now, so you can take a breath.",
    },
    {
      text: "Shake the chicken in 1 cup of flour to coat. Fry in 2 tablespoons of olive oil in a 12-inch skillet for 6 to 7 minutes per side, until it reaches 165°F.",
      ingredientIds: ["chicken", "flour", "olive-oil"],
      amounts: [used("1 cup", "flour", amt(1, "cup")), used("2 tablespoons", "olive-oil", amt(2, "tbsp"))],
      timings: [time("chicken", 6, 7)],
      comfort: "Try not to fuss with it. Let it go nice and golden before you turn it.",
    },
    {
      text: "Boil the pasta in salted water for 9 to 11 minutes, until just tender. Drain it.",
      ingredientIds: ["pasta"],
      amounts: [],
      timings: [time("pasta", 9, 11)],
      comfort: "Fish a piece out and taste it. That's the best way to tell.",
    },
    {
      text: "Toss the pasta with the sauce, 2 tablespoons of butter and the parmesan. Serve the chicken on top, with basil if you like.",
      ingredientIds: ["pasta", "butter", "parmesan", "chicken", "basil"],
      amounts: [used("2 tablespoons", "butter", amt(2, "tbsp"))],
      timings: [],
      comfort: "Look at that. You made this from scratch, and it's going to be lovely.",
    },
  ],
};
