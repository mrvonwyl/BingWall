import { describe, expect, it } from "vitest";
import { creditQuery, searchUrl } from "./search.js";

describe("searchUrl", () => {
  it("searches the text as written on Google", () => {
    expect(searchUrl("google", "Der Quiraing, Trotternish, Isle of Skye, Schottland")).toBe(
      "https://www.google.com/search?q=Der+Quiraing%2C+Trotternish%2C+Isle+of+Skye%2C+Schottland",
    );
  });

  it("uses each engine's own search page", () => {
    expect(searchUrl("bing", "Valletta")).toBe("https://www.bing.com/search?q=Valletta");
    expect(searchUrl("duckduckgo", "Valletta")).toBe("https://duckduckgo.com/?q=Valletta");
    expect(searchUrl("ecosia", "Valletta")).toBe("https://www.ecosia.org/search?q=Valletta");
    expect(searchUrl("brave", "Valletta")).toBe("https://search.brave.com/search?q=Valletta");
  });
});

describe("creditQuery", () => {
  it("takes the query Bing's credit link searches for", () => {
    expect(
      creditQuery("https://www.bing.com/search?q=Valletta%2c+Malta&form=hpcapt&filters=HpDate%3a%2220261201_2300%22"),
    ).toBe("Valletta, Malta");
  });

  it("has no query when the link has none or isn't a URL", () => {
    expect(creditQuery("https://www.bing.com/")).toBeUndefined();
    expect(creditQuery("")).toBeUndefined();
    expect(creditQuery("not a url")).toBeUndefined();
  });
});
