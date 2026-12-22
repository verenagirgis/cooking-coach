import { lookup as dnsLookup } from "node:dns";
import type { LookupFunction } from "node:net";
import ipaddr from "ipaddr.js";
import { parse } from "node-html-parser";
import { Agent, request } from "undici";

/** A problem worth showing the cook. Anything else is reported as a generic error. */
export class UserError extends Error {}

const MAX_BYTES = 3_000_000;
const MAX_REDIRECTS = 4;
const TIMEOUT_MS = 10_000;
export const MAX_RECIPE_CHARS = 30_000;

export function isPublicAddress(address: string): boolean {
  try {
    // process() unwraps IPv4-mapped IPv6 such as ::ffff:127.0.0.1.
    return ipaddr.process(address).range() === "unicast";
  } catch {
    return false;
  }
}

/** Rejects anything that is not a plain web address on a public host. */
export function assertSafeUrl(input: string | URL): URL {
  let url: URL;
  try {
    url = new URL(input);
  } catch {
    throw new UserError("That doesn't look like a web address.");
  }
  const host = url.hostname.replace(/^\[|\]$/g, "");
  const badHost = ipaddr.isValid(host) ? !isPublicAddress(host) : !host.includes(".") || /\.(local|internal|localhost)$/i.test(host);
  if (!["http:", "https:"].includes(url.protocol) || url.port || url.username || badHost) {
    throw new UserError("That address can't be opened. Use a normal http or https link to a public page.");
  }
  return url;
}

/**
 * The address check runs inside the connection's own lookup. Checking first and
 * connecting later would let a hostile DNS server change its answer in between.
 */
const guardedLookup: LookupFunction = (hostname, options, callback) => {
  dnsLookup(hostname, { ...options, all: true }, (err, addresses) => {
    if (err) return callback(err, "", 0);
    if (!addresses.length || addresses.some((a) => !isPublicAddress(a.address))) {
      return callback(new Error("blocked address"), "", 0);
    }
    if (options.all) return callback(null, addresses);
    callback(null, addresses[0]!.address, addresses[0]!.family);
  });
};
const agent = new Agent({ connect: { lookup: guardedLookup, timeout: TIMEOUT_MS } });

async function download(input: string): Promise<string> {
  let url = assertSafeUrl(input);
  const signal = AbortSignal.timeout(TIMEOUT_MS);
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    const res = await request(url, {
      dispatcher: agent,
      signal,
      headers: { "user-agent": "Mozilla/5.0 (compatible; CookingCoach/0.1)", accept: "text/html" },
    });
    const location = res.headers.location;
    if (res.statusCode >= 300 && res.statusCode < 400 && typeof location === "string") {
      await res.body.dump();
      url = assertSafeUrl(new URL(location, url));
      continue;
    }
    if (res.statusCode !== 200) {
      await res.body.dump();
      throw new UserError(`That site answered with an error (${res.statusCode}). Copy the recipe text and paste it instead.`);
    }
    if (!String(res.headers["content-type"] ?? "").includes("html")) {
      res.body.destroy();
      throw new UserError("That link isn't a web page. Paste the recipe text instead.");
    }
    const chunks: Buffer[] = [];
    let size = 0;
    for await (const chunk of res.body) {
      size += chunk.length;
      if (size > MAX_BYTES) {
        res.body.destroy();
        throw new UserError("That page is too large. Paste the recipe text instead.");
      }
      chunks.push(chunk);
    }
    return Buffer.concat(chunks).toString("utf8");
  }
  throw new UserError("That link redirects too many times.");
}

type Json = Record<string, unknown>;

function findRecipeNode(node: unknown): Json | null {
  if (Array.isArray(node)) {
    for (const child of node) {
      const found = findRecipeNode(child);
      if (found) return found;
    }
    return null;
  }
  if (!node || typeof node !== "object") return null;
  const obj = node as Json;
  if ([obj["@type"]].flat().includes("Recipe")) return obj;
  return findRecipeNode(obj["@graph"] ?? obj.mainEntity ?? null);
}

function instructionLines(node: unknown): string[] {
  if (typeof node === "string") return [node];
  if (Array.isArray(node)) return node.flatMap(instructionLines);
  if (!node || typeof node !== "object") return [];
  const obj = node as Json;
  if (obj.itemListElement) return [...(obj.name ? [`${obj.name}:`] : []), ...instructionLines(obj.itemListElement)];
  return typeof obj.text === "string" ? [obj.text] : [];
}

const plain = (html: string) => parse(html).textContent.replace(/\s+/g, " ").trim();

/** Prefers the page's schema.org Recipe data, which has no menus, adverts or comments. */
export function htmlToRecipeText(html: string): string {
  const root = parse(html, { blockTextElements: { script: true, style: false, noscript: false } });
  for (const script of root.querySelectorAll('script[type="application/ld+json"]')) {
    let data: unknown;
    try {
      data = JSON.parse(script.rawText);
    } catch {
      continue; // Broken JSON-LD is common. The page text is the fallback.
    }
    const recipe = findRecipeNode(data);
    const ingredients = [recipe?.recipeIngredient ?? []].flat().map(String);
    const steps = instructionLines(recipe?.recipeInstructions);
    if (recipe && ingredients.length && steps.length) {
      return [
        plain(String(recipe.name ?? "Recipe")),
        recipe.recipeYield ? `Yield: ${[recipe.recipeYield].flat().join(", ")}` : "",
        "Ingredients:", ...ingredients.map((i) => `- ${plain(i)}`),
        "Instructions:", ...steps.map((s, i) => `${i + 1}. ${plain(s)}`),
      ].filter(Boolean).join("\n");
    }
  }
  root.querySelectorAll("script, style, nav, header, footer, form, svg, iframe").forEach((n) => n.remove());
  return (root.querySelector("main") ?? root.querySelector("article") ?? root).structuredText.trim();
}

export async function fetchRecipeText(url: string): Promise<string> {
  let html: string;
  try {
    html = await download(url);
  } catch (err) {
    if (err instanceof UserError) throw err;
    throw new UserError("Couldn't open that page. Copy the recipe text and paste it instead.");
  }
  const text = htmlToRecipeText(html);
  if (text.length < 80) throw new UserError("Couldn't find a recipe on that page. Paste the recipe text instead.");
  return text.slice(0, MAX_RECIPE_CHARS);
}
