import type { Recipe } from "../src/core/recipe.ts";

const q = (quantity: number | null, unit: Recipe["ingredients"][0]["unit"] = null, quantityMax: number | null = null) => ({ quantity, unit, quantityMax });
const ing = (id: string, name: string, amount: ReturnType<typeof q>, preparation: string | null = null) => ({ id, name, originalName: null, ...amount, preparation, optional: false });

export const pancakes: Recipe = {
  title: "Buttermilk Pancakes",
  servings: 4,
  ingredients: [
    ing("flour", "all-purpose flour", q(2, "cup")),
    ing("sugar", "granulated sugar", q(2, "tbsp")),
    ing("buttermilk", "buttermilk", q(1.5, "cup")),
    ing("eggs", "eggs", q(2)),
    ing("butter", "unsalted butter", q(4, "tbsp"), "melted"),
    ing("salt", "salt", q(null)),
  ],
  steps: [
    {
      text: "Whisk 2 cups flour with 2 tablespoons sugar in a 9-inch bowl.",
      comfort: "",
      ingredientIds: ["flour", "sugar"],
      amounts: [
        { text: "2 cups", ingredientId: "flour", ...q(2, "cup") },
        { text: "2 tablespoons", ingredientId: "sugar", ...q(2, "tbsp") },
      ],
      timings: [],
    },
    {
      text: "Stir in the buttermilk, eggs and butter. Rest the batter for 10 minutes.",
      comfort: "",
      ingredientIds: ["buttermilk", "eggs", "butter"],
      amounts: [],
      timings: [{ label: "batter", minSeconds: 600, maxSeconds: 600 }],
    },
    {
      text: "Cook each pancake for 2 to 3 minutes per side at 350°F.",
      comfort: "",
      ingredientIds: [],
      amounts: [],
      timings: [{ label: "pancakes", minSeconds: 120, maxSeconds: 180 }],
    },
  ],
};
