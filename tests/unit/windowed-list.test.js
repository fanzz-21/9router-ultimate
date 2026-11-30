import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { WINDOW_PAGE_SIZE, sliceWindow, windowToShowIndex } from "@/shared/utils/windowedList";
import { IMPORT_PAGE_SIZE, windowItems } from "@/shared/utils/importModelsList";

describe("sliceWindow", () => {
  it("uses 100 as the default window", () => {
    expect(WINDOW_PAGE_SIZE).toBe(100);
    expect(IMPORT_PAGE_SIZE).toBe(WINDOW_PAGE_SIZE);
  });

  it.each([
    [0, 100, { visibleCount: 0, hasMore: false, remaining: 0, nextShown: 0 }],
    [99, 100, { visibleCount: 99, hasMore: false, remaining: 0, nextShown: 99 }],
    [100, 100, { visibleCount: 100, hasMore: false, remaining: 0, nextShown: 100 }],
    [101, 100, { visibleCount: 100, hasMore: true, remaining: 1, nextShown: 101 }],
    [250, 100, { visibleCount: 100, hasMore: true, remaining: 150, nextShown: 200 }],
    [260, 100, { visibleCount: 100, hasMore: true, remaining: 160, nextShown: 200 }],
    [260, 200, { visibleCount: 200, hasMore: true, remaining: 60, nextShown: 260 }],
    [260, 260, { visibleCount: 260, hasMore: false, remaining: 0, nextShown: 260 }],
  ])("total %i shown %i", (total, shown, expected) => {
    expect(sliceWindow(total, shown)).toMatchObject(expected);
  });

  it("grows by the step until everything is shown", () => {
    let shown = WINDOW_PAGE_SIZE;
    const seen = [];
    for (let guard = 0; guard < 10; guard += 1) {
      const win = sliceWindow(260, shown);
      seen.push(win.visibleCount);
      if (!win.hasMore) break;
      shown = win.nextShown;
    }
    expect(seen).toEqual([100, 200, 260]);
  });

  it("supports a custom step", () => {
    expect(sliceWindow(260, 100, 50).nextShown).toBe(150);
  });

  it("clamps when the list shrinks below the stored window", () => {
    expect(sliceWindow(40, 300)).toMatchObject({ visibleCount: 40, hasMore: false, remaining: 0 });
    expect(sliceWindow(0, 300).visibleCount).toBe(0);
  });

  it("tolerates junk input", () => {
    expect(sliceWindow(undefined, undefined)).toMatchObject({ visibleCount: 0, remaining: 0 });
    expect(sliceWindow(120, -5)).toMatchObject({ visibleCount: 0, remaining: 120 });
    expect(sliceWindow(120, 100, 0).nextShown).toBe(120);
  });
});

describe("windowToShowIndex", () => {
  it("keeps the window when the row is already visible or unknown", () => {
    expect(windowToShowIndex(100, 0)).toBe(100);
    expect(windowToShowIndex(100, 99)).toBe(100);
    expect(windowToShowIndex(100, -1)).toBe(100);
  });

  it("extends in whole steps to include a hidden row", () => {
    expect(windowToShowIndex(100, 100)).toBe(200);
    expect(windowToShowIndex(100, 199)).toBe(200);
    expect(windowToShowIndex(100, 200)).toBe(300);
  });
});

describe("importModelsList windowItems reuses the shared window", () => {
  it("slices the array by the same maths", () => {
    const list = Array.from({ length: 260 }, (_, i) => ({ id: `m${i}` }));
    expect(windowItems(list)).toMatchObject({ shown: 100, remaining: 160, total: 260 });
    expect(windowItems(list, 300)).toMatchObject({ shown: 260, remaining: 0 });
  });
});

describe("provider page renders only the window", () => {
  const src = readFileSync(
    resolve(__dirname, "../../src/app/(dashboard)/dashboard/providers/[id]/page.js"),
    "utf8",
  );

  it("starts at the helper page size and slices the rendered rows", () => {
    expect(src).toMatch(/useState\(WINDOW_PAGE_SIZE\)/);
    expect(src).toMatch(/sliceWindow\(connections\.length, visibleConnCount\)/);
    expect(src).toMatch(/renderedConnections\s*=\s*connections\.slice\(0, connWindow\.visibleCount\)/);
    expect(src).toMatch(/\{renderedConnections\s*\.map\(/);
  });

  it("keeps priority and totals on the full list", () => {
    expect(src).toContain("isLast={index === connections.length - 1}");
    expect(src).toContain("Apply Proxy (${connections.length} connections)");
  });

  it("selects only rendered rows so bulk delete never reaches hidden accounts", () => {
    expect(src).toMatch(/\.\.\.renderedConnections\.map\(\(conn\) => conn\.id\)/);
    expect(src).not.toContain("setSelectedConnectionIds(connections.map((conn) => conn.id))");
    expect(src).toMatch(/allSelected\s*=\s*renderedConnections\.length > 0 && renderedConnections\.every\(/);
  });

  it("shows the load more button with the remaining count", () => {
    expect(src).toContain('translate("Load more")');
    expect(src).toContain("setVisibleConnCount(connWindow.nextShown)");
  });
});
