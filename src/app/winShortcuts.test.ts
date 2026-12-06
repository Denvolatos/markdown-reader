import { describe, expect, test } from "vitest";
import { winShortcutAction } from "./winShortcuts";

const key = (code: string, mods: { shift?: boolean; alt?: boolean; ctrl?: boolean; meta?: boolean } = {}) => ({
  code,
  ctrlKey: mods.ctrl ?? true,
  shiftKey: mods.shift ?? false,
  altKey: mods.alt ?? false,
  metaKey: mods.meta ?? false,
});

describe("Windows 快捷键表", () => {
  test("Ctrl / Ctrl+Shift / Ctrl+Alt 分得开", () => {
    expect(winShortcutAction(key("KeyT"))).toBe("file:addpane");
    expect(winShortcutAction(key("KeyT", { shift: true }))).toBe("file:reopen");
    expect(winShortcutAction(key("KeyW"))).toBe("file:closepane");
    expect(winShortcutAction(key("KeyW", { shift: true }))).toBe("window:close");
    expect(winShortcutAction(key("Digit1"))).toBe("view:source");
    expect(winShortcutAction(key("Digit1", { alt: true }))).toBe("layout:row");
    expect(winShortcutAction(key("Digit3", { alt: true }))).toBe("layout:grid");
    expect(winShortcutAction(key("KeyS", { alt: true }))).toBe("view:sidebar");
  });

  test("放大缩小：主键盘和小键盘都认", () => {
    expect(winShortcutAction(key("Equal"))).toBe("view:zoom_in");
    expect(winShortcutAction(key("Equal", { shift: true }))).toBe("view:zoom_in");
    expect(winShortcutAction(key("NumpadAdd"))).toBe("view:zoom_in");
    expect(winShortcutAction(key("Minus"))).toBe("view:zoom_out");
    expect(winShortcutAction(key("Digit0"))).toBe("view:zoom_reset");
  });

  test("事件没有 code 时按 key 推算", () => {
    expect(winShortcutAction({ ...key(""), key: "t" })).toBe("file:addpane");
    expect(winShortcutAction({ ...key("", { alt: true }), key: "2" })).toBe("layout:col");
    expect(winShortcutAction({ ...key(""), key: "=" })).toBe("view:zoom_in");
    expect(winShortcutAction({ ...key(""), key: "c" })).toBeNull();
  });

  test("编辑键和没按 Ctrl 的键不接", () => {
    for (const code of ["KeyC", "KeyV", "KeyX", "KeyZ", "KeyY", "KeyA"]) {
      expect(winShortcutAction(key(code))).toBeNull();
    }
    expect(winShortcutAction(key("KeyT", { ctrl: false }))).toBeNull();
    expect(winShortcutAction(key("KeyT", { meta: true }))).toBeNull();
  });
});
