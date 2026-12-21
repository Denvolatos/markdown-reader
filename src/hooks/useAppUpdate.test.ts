import { describe, expect, it } from "vitest";
import { downloadPercent } from "./useAppUpdate";

describe("downloadPercent", () => {
  it("不知道总大小时不显示百分比", () => {
    expect(downloadPercent(100, undefined)).toBeNull();
    expect(downloadPercent(100, 0)).toBeNull();
  });
  it("按已下载的算，最多 100", () => {
    expect(downloadPercent(0, 200)).toBe(0);
    expect(downloadPercent(199, 200)).toBe(99);
    expect(downloadPercent(300, 200)).toBe(100);
  });
});
