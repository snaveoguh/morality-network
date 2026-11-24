import { describe, expect, it } from "vitest";
import { linkedHosts, parseArticleBody, parseInline } from "../argument-body";

describe("parseInline", () => {
  it("turns markdown links into link spans and keeps the rest as text", () => {
    expect(parseInline("The ONS said [output fell 0.3%](https://www.ons.gov.uk/x) in Q2.")).toEqual([
      { text: "The ONS said " },
      { text: "output fell 0.3%", href: "https://www.ons.gov.uk/x" },
      { text: " in Q2." },
    ]);
  });

  it("does not link non-http schemes", () => {
    expect(parseInline("[click](javascript:alert(1))")).toEqual([{ text: "[click](javascript:alert(1))" }]);
  });
});

describe("parseArticleBody", () => {
  it("splits paragraphs and joins consecutive quote lines", () => {
    const blocks = parseArticleBody("First.\n\n> line one\n> line two\n\nAfter [a](https://bbc.co.uk/n).");
    expect(blocks.map((b) => b.type)).toEqual(["paragraph", "quote", "paragraph"]);
    expect(blocks[1].spans).toEqual([{ text: "line one line two" }]);
  });

  it("starts a new block when a quote follows a paragraph with no blank line", () => {
    const blocks = parseArticleBody("Reuters reported:\n> the passage\nThen this.");
    expect(blocks.map((b) => b.type)).toEqual(["paragraph", "quote", "paragraph"]);
  });

  it("leaves plain text bodies as paragraphs", () => {
    expect(parseArticleBody("One.\n\nTwo.")).toHaveLength(2);
    expect(parseArticleBody("")).toEqual([]);
  });
});

describe("linkedHosts", () => {
  it("lists each outlet once, without www", () => {
    const blocks = parseArticleBody("[a](https://www.bbc.co.uk/1) [b](https://bbc.co.uk/2) [c](https://ft.com/3)");
    expect(linkedHosts(blocks)).toEqual(["bbc.co.uk", "ft.com"]);
  });
});
