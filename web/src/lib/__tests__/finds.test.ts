import { describe, expect, it } from "vitest";
import { FINDS, type Find } from "@/data/finds";
import { leadLabel, pickFinds } from "@/lib/finds";
import { parseEmail, parseLead } from "@/lib/finds-inbox";

const find = (slug: string, leadOn?: string): Find => ({
  slug,
  leadOn,
  when: "",
  title: slug,
  body: "",
  receipts: [],
  art: "video-disc",
});
const slugs = (finds: Find[]) => finds.map((f) => f.slug);

describe("finds data", () => {
  it("gives every find a unique slug and at least one https receipt", () => {
    expect(new Set(slugs(FINDS)).size).toBe(FINDS.length);
    for (const f of FINDS) {
      expect(f.receipts.length, f.slug).toBeGreaterThan(0);
      for (const r of f.receipts) expect(r.url, f.slug).toMatch(/^https:\/\//);
      if (f.leadOn) expect(f.leadOn, f.slug).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    }
  });
});

describe("pickFinds", () => {
  const finds = [find("undated"), find("old", "2026-12-01"), find("new", "2026-12-20"), find("future", "2027-01-01")];

  it("leads with the newest find that has arrived and hides future ones", () => {
    const { lead, rest } = pickFinds(new Date("2026-12-22T12:00:00Z"), finds);
    expect(lead?.slug).toBe("new");
    expect(slugs(rest)).toEqual(["old", "undated"]);
  });

  it("changes over at midnight in London, not UTC", () => {
    const summer = [find("a", "2026-07-01"), find("b", "2026-07-02")];
    expect(pickFinds(new Date("2026-07-01T22:59:00Z"), summer).lead?.slug).toBe("a");
    expect(pickFinds(new Date("2026-07-01T23:01:00Z"), summer).lead?.slug).toBe("b");
  });

  it("falls back to an undated find, and copes with none", () => {
    expect(pickFinds(new Date(), [find("only")]).lead?.slug).toBe("only");
    expect(pickFinds(new Date(), [])).toEqual({ lead: null, rest: [] });
  });
});

describe("leadLabel", () => {
  const f = find("x", "2026-12-22");
  it("only says today on the day itself", () => {
    expect(leadLabel(f, new Date("2026-12-22T09:00:00Z"))).toBe("Today’s find, Tuesday 22 December");
    expect(leadLabel(f, new Date("2026-12-23T09:00:00Z"))).toBe("Latest find, Tuesday 22 December");
  });
});

describe("form input", () => {
  it("normalises good emails and rejects bad ones", () => {
    expect(parseEmail("  Someone@Example.com ")).toBe("someone@example.com");
    for (const bad of ["nope", "a b@c.d", "", null, 4, `${"a".repeat(250)}@b.co`]) expect(parseEmail(bad)).toBeNull();
  });

  it("accepts a lead with or without a link", () => {
    expect(parseLead({ what: " A page that vanished ", link: "" })).toEqual({ what: "A page that vanished", link: null });
    expect(parseLead({ what: "A page that vanished", link: "https://example.com/x" })).toEqual({
      what: "A page that vanished",
      link: "https://example.com/x",
    });
  });

  it("rejects short, long and unsafe leads", () => {
    for (const bad of [null, {}, { what: "short" }, { what: "x".repeat(4001) }, { what: "A page that vanished", link: "javascript:alert(1)" }, { what: "A page that vanished", link: "nope" }]) {
      expect(parseLead(bad)).toHaveProperty("error");
    }
  });
});
