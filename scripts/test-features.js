/**
 * Press Insert 功能测试脚本
 *
 * 使用方法：
 * 1. 在 Press Insert Tauri 窗口中按 F12 打开开发者控制台
 * 2. 复制整个脚本到控制台并按 Enter 执行
 * 3. 脚本会自动测试两个关键功能并报告结果
 */

async function testPressInsertFeatures() {
  console.log("========================================");
  console.log("  Press Insert 功能诊断测试");
  console.log("========================================\n");

  // 检查 Tauri 环境
  const isTauri = typeof window !== "undefined" && "__TAURI__" in window;
  const invoke = window.__TAURI__?.core?.invoke;

  console.log("【环境检查】");
  console.log("  Tauri 环境:", isTauri ? "✅ 是" : "❌ 否 (浏览器模式)");
  console.log("  invoke 可用:", typeof invoke === "function" ? "✅ 是" : "❌ 否");

  if (!isTauri || !invoke) {
    console.error("\n❌ 错误：不在 Tauri 环境中，无法测试功能！");
    return;
  }

  // 测试 1: Insert 快捷键注册状态
  console.log("\n【测试 1: Insert 快捷键注册】");
  try {
    const result = await invoke("is_clipboard_monitoring_enabled");
    console.log("  剪贴板监听状态:", result ? "✅ 已启用" : "❌ 未启用");

    // 尝试注册快捷键（如果已注册会返回成功）
    const shortcutResult = await invoke("register_insert_shortcut");
    console.log("  Insert 快捷键:", shortcutResult ? "✅ 注册成功" : "⚠️ 已存在");
  } catch (e) {
    console.error("  ❌ 错误:", e);
  }

  // 测试 2: 剪贴板监听
  console.log("\n【测试 2: 剪贴板监听功能】");
  try {
    // 启动剪贴板监听
    await invoke("start_clipboard_monitoring");
    console.log("  ✅ 剪贴板监听已启动");

    // 检查状态
    const isEnabled = await invoke("is_clipboard_monitoring_enabled");
    console.log("  监听状态确认:", isEnabled ? "✅ 运行中" : "❌ 未运行");
  } catch (e) {
    console.error("  ❌ 错误:", e);
  }

  // 测试 3: 数据库访问
  console.log("\n【测试 3: 数据库访问】");
  try {
    const libraries = await invoke("get_libraries");
    console.log("  ✅ 数据库可访问");
    console.log("  库数量:", libraries.length);

    const clipboardLib = libraries.find((l) => l.library_type === "clipboard");
    if (clipboardLib) {
      console.log("  ✅ 剪贴板历史库存在 (ID:", clipboardLib.id, ")");

      // 获取剪贴板库的内容
      const contents = await invoke("get_contents", { libraryId: clipboardLib.id });
      console.log("  剪贴板历史条目数:", contents.length);
    } else {
      console.log("  ⚠️ 剪贴板历史库不存在");
    }
  } catch (e) {
    console.error("  ❌ 错误:", e);
  }

  // 测试 4: 窗口控制
  console.log("\n【测试 4: 窗口控制】");
  try {
    // 获取前台窗口信息
    const windowInfo = await invoke("get_foreground_window_info_cmd");
    console.log("  ✅ 窗口信息 API 可用");
    console.log("  前台窗口:", windowInfo.window_title || "无");
  } catch (e) {
    console.error("  ❌ 错误:", e);
  }

  // 测试 5: 事件监听
  console.log("\n【测试 5: Insert 键事件监听】");
  try {
    const unlisten = await window.__TAURI__.event.listen("insert_key_pressed", () => {
      console.log("  🎯 Insert 键事件触发！时间:", new Date().toLocaleTimeString());
    });
    console.log("  ✅ Insert 键事件监听已设置");
    console.log("  💡 现在请按 Insert 键测试！");

    // 5 秒后自动清理
    setTimeout(() => {
      unlisten();
      console.log("  🔄 事件监听已清理 (测试结束)");
    }, 5000);
  } catch (e) {
    console.error("  ❌ 错误:", e);
  }

  console.log("\n========================================");
  console.log("  测试完成！");
  console.log("========================================");
  console.log("\n💡 提示：");
  console.log("  - 按 Insert 键测试全局快捷键");
  console.log("  - 复制一些文本测试剪贴板历史");
  console.log("  - 刷新页面查看新的剪贴板条目");
}

// 执行测试
testPressInsertFeatures().catch(console.error);
