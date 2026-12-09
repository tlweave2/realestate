import { describe, expect, it } from "vitest";
import { documentLinks, noticeToRecords } from "../src/lib/sources/countyLists";

describe("county tax notices", () => {
  it("finds each county document once and ignores other sites", () => {
    const html = `<a href="/home/showpublisheddocument/142238/638918793320670000">Rustler</a>
      <a href="https://www.countyofmonterey.gov/home/showpublisheddocument/142238/1">again</a>
      <a href="/home/showpublisheddocument/142234/638918793310500000?x=1&amp;y=2">Californian</a>
      <a href="https://evil.example.com/home/showpublisheddocument/9/1">no</a>
      <a href="/files/list.pdf">pdf</a><a href="/government">page</a>`;
    const links = documentLinks(html, "https://www.countyofmonterey.gov/government/x");
    expect(links.map((l) => l.id)).toEqual(["doc-142238", "doc-142234", "pdf-/files/list.pdf"]);
    expect(links[1].url).toBe("https://www.countyofmonterey.gov/home/showpublisheddocument/142234/638918793310500000?x=1&y=2");
  });

  it("turns default and power to sell rows into tax defaults by year, and auctions into auction events", () => {
    const now = new Date("2026-12-09T00:00:00Z");
    const rows = [
      { apn: "419-131-028-000", owner: "A TR", amount: "1767.91", address: "", defaulted_year: 2018 },
      { apn: "419-131-032-000", owner: "B", amount: "1720.99", address: "50725 LONOAK RD, KING CITY CA", defaulted_year: null },
    ];
    const power = noticeToRecords({ kind: "power", sale_date: null, rows, unparsed: 0 }, "Monterey", now);
    expect(power[0].events?.[0]).toMatchObject({ type: "TAX_DEFAULT", yearsBehind: 9, recordedAt: "2018-07-01", amount: 1767.91 });
    expect(power[1].events?.[0]).toMatchObject({ yearsBehind: 5 });
    expect(power[1].address).toBe("50725 LONOAK RD, KING CITY CA");
    const auction = noticeToRecords({ kind: "auction", sale_date: "March 3, 2027", rows, unparsed: 0 }, "Monterey", now);
    expect(auction[0].events?.[0]).toMatchObject({ type: "TAX_AUCTION", saleDate: "2027-03-03" });
    expect(noticeToRecords({ kind: null, sale_date: null, rows, unparsed: 0 }, "Monterey", now)).toEqual([]);
  });
});
