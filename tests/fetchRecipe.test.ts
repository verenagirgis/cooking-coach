import { describe, expect, it } from "vitest";
import { assertSafeUrl, fetchRecipeText, htmlToRecipeText, isPublicAddress } from "../src/server/fetchRecipe.ts";

describe("SSRF guard", () => {
  it.each([
    "file:///etc/passwd", "ftp://example.com/x", "http://localhost/", "http://127.0.0.1/", "http://2130706433/", "http://0x7f.1/",
    "http://169.254.169.254/latest/meta-data", "http://10.0.0.5/", "http://192.168.1.1/", "http://[::1]/", "http://[::ffff:127.0.0.1]/",
    "http://example.com:8080/", "http://user:pw@example.com/", "http://printer.local/", "nonsense",
  ])("rejects %s", (url) => expect(() => assertSafeUrl(url)).toThrow());

  it("accepts ordinary links", () => {
    expect(assertSafeUrl("https://www.example.com/pancakes").hostname).toBe("www.example.com");
  });
  it("classifies addresses", () => {
    expect(isPublicAddress("93.184.216.34")).toBe(true);
    expect(isPublicAddress("fd00::1")).toBe(false);
    expect(isPublicAddress("100.64.0.1")).toBe(false);
  });
  it("gives the cook a plain message", async () => {
    await expect(fetchRecipeText("http://127.0.0.1/")).rejects.toThrow(/can't be opened/);
  });
});

describe("htmlToRecipeText", () => {
  it("prefers JSON-LD, including @graph and sections", () => {
    const data = { "@graph": [{ "@type": "WebSite" }, {
      "@type": ["Recipe"], name: "Soup", recipeYield: ["4"], recipeIngredient: ["1 onion", "salt &amp; pepper"],
      recipeInstructions: [{ "@type": "HowToSection", name: "Base", itemListElement: [{ "@type": "HowToStep", text: "Fry the onion." }] }],
    }] };
    const text = htmlToRecipeText(`<nav>Menu</nav><script type="application/ld+json">${JSON.stringify(data)}</script>`);
    expect(text).toContain("- salt & pepper");
    expect(text).toContain("Fry the onion.");
    expect(text).not.toContain("Menu");
  });
  it("falls back to page text when the JSON-LD is broken", () => {
    const text = htmlToRecipeText('<script type="application/ld+json">{oops</script><nav>Menu</nav><main><h1>Soup</h1><p>Fry the onion.</p></main>');
    expect(text).toContain("Fry the onion.");
    expect(text).not.toMatch(/Menu|oops/);
  });
});
