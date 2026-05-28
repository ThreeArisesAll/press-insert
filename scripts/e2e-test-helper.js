/**
 * Press Insert E2E 测试诊断脚本
 *
 * 使用方法：
 * 1. 在 Press Insert Tauri 窗口中按 F12 打开开发者控制台
 * 2. 复制整个脚本到控制台并按 Enter 执行
 * 3. 脚本会列出所有可用的 display_id 和内容
 */

async function diagnoseE2EData() {
  console.log("========================================");
  console.log("  Press Insert E2E 测试数据诊断");
  console.log("========================================\n");

  const invoke = window.__TAURI__?.core?.invoke;
  if (!invoke) {
    console.error("❌ 错误：不在 Tauri 环境中！");
    return;
  }

  try {
    // 获取所有库
    const libraries = await invoke("get_libraries");
    console.log("【库列表】");
    libraries.forEach((lib) => {
      console.log(`  [${lib.id}] ${lib.name} (type: ${lib.library_type})`);
    });

    // 获取剪贴板库的内容
    const clipboardLib = libraries.find((l) => l.library_type === "clipboard");
    if (clipboardLib) {
      const contents = await invoke("get_contents", { libraryId: clipboardLib.id });
      console.log(`\n【剪贴板历史内容】(共 ${contents.length} 条)`);
      console.log("  ID | Display ID | Type    | Text Preview");
      console.log("  ---|-------------|---------|------------");

      // 只显示前20条
      const displayContents = contents.slice(0, 20);
      displayContents.forEach((c) => {
        const textPreview = c.text_value ? c.text_value.substring(0, 30).replace(/\n/g, " ") : "[无文本]";
        console.log(
          `  ${String(c.id).padEnd(3)} | ${String(c.display_id).padEnd(
            11,
          )} | ${c.content_type.padEnd(7)} | ${textPreview}`,
        );
      });

      if (contents.length > 20) {
        console.log(`  ... 还有 ${contents.length - 20} 条内容`);
      }

      // 生成测试 ID 建议
      console.log("\n【推荐测试 ID】");
      const textContents = contents.filter((c) => c.content_type === "text" && c.text_value);
      if (textContents.length > 0) {
        const sample = textContents.slice(0, 3);
        sample.forEach((c) => {
          console.log(`  Quick Insert: 输入 "${c.display_id}" 然后按 Enter`);
          console.log(`  Direct Insert: 在目标应用中输入 "*-${c.display_id}" 然后按 Enter`);
        });

        if (textContents.length >= 2) {
          console.log(`  Combo Insert: 在 Press Insert 窗口中按 "-" 进入 combo 模式`);
          console.log(`                输入 "${textContents[0].display_id}" 按 "+"`);
          console.log(`                输入 "${textContents[1].display_id}" 按 Enter`);
        }
      }
    }

    // 检查 Direct Insert 状态
    console.log("\n【Direct Insert 状态】");
    try {
      const diEnabled = await invoke("get_pi_direct_insert_enabled");
      console.log(`  全局触发器: ${diEnabled ? "✅ 启用" : "❌ 禁用"}`);
    } catch (e) {
      console.log(`  状态查询失败: ${e}`);
    }

    // 检查剪贴板监听
    console.log("\n【剪贴板监听状态】");
    try {
      const monitoringEnabled = await invoke("is_clipboard_monitoring_enabled");
      console.log(`  监听状态: ${monitoringEnabled ? "✅ 运行中" : "❌ 未运行"}`);
    } catch (e) {
      console.log(`  状态查询失败: ${e}`);
    }
  } catch (e) {
    console.error("❌ 错误:", e);
  }

  console.log("\n========================================");
  console.log("  诊断完成！");
  console.log("========================================");
}

diagnoseE2EData().catch(console.error);
