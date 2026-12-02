import type { SearchEngine } from "./index.models.js";

const SEARCH_PAGES: Record<SearchEngine, string> = {
  google: "https://www.google.com/search",
  bing: "https://www.bing.com/search",
  duckduckgo: "https://duckduckgo.com/",
  ecosia: "https://www.ecosia.org/search",
  brave: "https://search.brave.com/search",
};

// A search for the text exactly as written, on the chosen engine.
export function searchUrl(engine: SearchEngine, query: string): string {
  return `${SEARCH_PAGES[engine]}?${new URLSearchParams({ q: query })}`;
}

// Bing's credit link searches a topic it picks for the image (e.g. a holiday), not the credit
// itself. This is that topic, so the credit can search it on another engine.
export function creditQuery(link: string): string | undefined {
  if (!URL.canParse(link)) {
    return undefined;
  }
  return new URL(link).searchParams.get("q") || undefined;
}
