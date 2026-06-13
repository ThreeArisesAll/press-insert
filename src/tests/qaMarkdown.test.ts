import { describe, it, expect } from "vitest";
import { renderQaMarkdown } from "../lib/qaMarkdown";

describe("qaMarkdown", () => {
  it("escapes raw HTML", () => {
    const htmlEscaped = renderQaMarkdown("<img src=x onerror=alert(1)><script>alert(1)</script>");
    expect(htmlEscaped).toContain("&lt;img src=x onerror=alert(1)&gt;");
    expect(htmlEscaped).not.toContain("<script>");
    expect(htmlEscaped).not.toContain("<img src=x onerror=alert(1)>");
  });

  it("drops javascript: href", () => {
    const badHref = renderQaMarkdown("[xss](javascript:alert(1))");
    expect(badHref).not.toContain('href="javascript:alert(1)"');
  });

  it("renders valid markdown", () => {
    const goodMarkdown = renderQaMarkdown("**bold**\n\n- a\n- b\n\n`code`\n\n[ok](https://example.com)");
    expect(goodMarkdown).toContain("<strong>bold</strong>");
    expect(goodMarkdown).toContain("<li>a</li>");
    expect(goodMarkdown).toContain("<code>code</code>");
    expect(goodMarkdown).toContain('href="https://example.com"');
  });

  it("preserves safe query links with single-escaped ampersand", () => {
    const safeQueryLink = renderQaMarkdown("[ok](https://example.com?a=1&b=2)");
    expect(safeQueryLink).toContain('href="https://example.com?a=1&amp;b=2"');
  });

  it("single-escapes inline code without double-escaping", () => {
    const codeSnippet = renderQaMarkdown('`<div class="x">`');
    expect(codeSnippet).toContain("&lt;div class=&quot;x&quot;&gt;");
    expect(codeSnippet).not.toContain("&amp;lt;");
  });
});
