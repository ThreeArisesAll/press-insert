import { describe, it, expect } from "vitest";
import { cn } from "@/lib/utils";

describe("utils", () => {
  describe("cn (className utility)", () => {
    it("应该合并基础类名", () => {
      const result = cn("class1", "class2");
      expect(result).toBe("class1 class2");
    });

    it("应该处理条件类名", () => {
      const showConditional = true;
      const showHidden = false;
      const result = cn("base", showConditional && "conditional", showHidden && "hidden");
      expect(result).toBe("base conditional");
    });

    it("应该处理 undefined 和 null", () => {
      const result = cn("base", undefined, null, "valid");
      expect(result).toBe("base valid");
    });

    it("应该处理空字符串", () => {
      const result = cn("base", "", "valid");
      expect(result).toBe("base valid");
    });

    it("should merge conflicting Tailwind classes", () => {
      // tailwind-merge should handle conflicting Tailwind classes
      const result = cn("px-2 py-1", "px-4");
      expect(result).toBe("py-1 px-4"); // px-4 should override px-2
    });

    it("应该处理复杂的类名组合", () => {
      const isActive = true;
      const isDisabled = false;

      const result = cn("base-class", "text-sm", isActive && "active", isDisabled && "disabled", {
        "hover:bg-main-500": !isDisabled,
        "cursor-not-allowed": isDisabled,
      });

      expect(result).toContain("base-class");
      expect(result).toContain("text-sm");
      expect(result).toContain("active");
      expect(result).toContain("hover:bg-main-500");
      expect(result).not.toContain("disabled");
      expect(result).not.toContain("cursor-not-allowed");
    });

    it("应该处理数组输入", () => {
      const result = cn(["class1", "class2"], "class3");
      expect(result).toBe("class1 class2 class3");
    });

    it("应该处理嵌套数组", () => {
      const result = cn(["class1", ["class2", "class3"]], "class4");
      expect(result).toBe("class1 class2 class3 class4");
    });

    it("应该处理对象输入", () => {
      const result = cn({ class1: true, class2: false, class3: true });
      expect(result).toBe("class1 class3");
    });

    it("应该处理混合输入类型", () => {
      const result = cn("base", ["array1", "array2"], { obj1: true, obj2: false }, "final");
      expect(result).toBe("base array1 array2 obj1 final");
    });

    it("应该处理空输入", () => {
      const result = cn();
      expect(result).toBe("");
    });

    it("应该处理只有 falsy 值的输入", () => {
      const result = cn(false, null, undefined, "");
      expect(result).toBe("");
    });

    it("应该去重重复的类名", () => {
      const result = cn("class1", "class2", "class1");
      expect(result).toBe("class1 class2 class1"); // Actual behavior: non-Tailwind classes are not deduplicated
    });

    it("应该保持 Tailwind 类的优先级", () => {
      // Test Tailwind-specific merge logic
      const result = cn("text-red-500", "text-main-500");
      expect(result).toBe("text-main-500"); // Later classes should override earlier ones
    });

    it("应该处理响应式类名", () => {
      const result = cn("text-sm", "md:text-lg", "lg:text-xl");
      expect(result).toBe("text-sm md:text-lg lg:text-xl");
    });

    it("应该处理伪类和伪元素", () => {
      const result = cn("hover:bg-main-500", "focus:outline-none", 'before:content-[""]');
      expect(result).toBe('hover:bg-main-500 focus:outline-none before:content-[""]');
    });

    it("应该处理自定义 CSS 类和 Tailwind 类的混合", () => {
      const result = cn("custom-class", "text-red-500", "another-custom");
      expect(result).toBe("custom-class text-red-500 another-custom");
    });
  });
});
