import { describe, expect, test } from "vitest";
import { basename, dirname, isExternalUrl, resolveRelativePath, slugifyHeading } from "./pathUtils";
import { detectFileType, getExtension } from "../fs/fileTypes";

describe("路径处理", () => {
  test("dirname / basename", () => {
    expect(dirname("/a/b/c.md")).toBe("/a/b");
    expect(dirname("/c.md")).toBe("/");
    expect(basename("/a/b/c.md")).toBe("c.md");
  });

  test("相对路径解析，含 .. 和 URL 编码", () => {
    expect(resolveRelativePath("/a/b", "img/x.png")).toBe("/a/b/img/x.png");
    expect(resolveRelativePath("/a/b", "../x.png")).toBe("/a/x.png");
    expect(resolveRelativePath("/a/b", "./my%20pic.png")).toBe("/a/b/my pic.png");
    expect(resolveRelativePath("/a/b", "/abs/x.png")).toBe("/abs/x.png");
  });

  test("外部链接判断", () => {
    expect(isExternalUrl("https://x.com")).toBe(true);
    expect(isExternalUrl("#标题")).toBe(true);
    expect(isExternalUrl("img/a.png")).toBe(false);
  });

  test("标题锚点保留中文", () => {
    expect(slugifyHeading(" 第 1 章：概述 ")).toBe("第-1-章概述");
  });
});

describe("文件类型", () => {
  test("扩展名识别", () => {
    expect(getExtension("A.MD")).toBe("md");
    expect(getExtension(".hidden")).toBe("");
    expect(detectFileType("a.md")).toBe("md");
    expect(detectFileType("a.pdf")).toBe("pdf");
    expect(detectFileType("a.py")).toBe("code");
    expect(detectFileType("a.xyz")).toBeNull();
  });
});
