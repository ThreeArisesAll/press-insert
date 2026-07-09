/**
 * PressInsert Feature Test Script
 *
 * Usage:
 * 1. Press F12 in PressInsert Tauri window to open developer console
 * 2. Copy the entire script to the console and press Enter to execute
 * 3. The script will automatically test two key features and report results
 */

async function testPressInsertFeatures() {
  console.log("========================================");
  console.log("  PressInsert Feature Diagnostic Test");
  console.log("========================================\n");

  // Check Tauri environment
  const isTauri = typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
  const invoke = window.__TAURI_INTERNALS__?.invoke;

  console.log("[Environment Check]");
  console.log("  Tauri environment:", isTauri ? "✅ Yes" : "❌ No (browser mode)");
  console.log("  invoke available:", typeof invoke === "function" ? "✅ Yes" : "❌ No");

  if (!isTauri || !invoke) {
    console.error("\n❌ Error: Not in Tauri environment, cannot test features!");
    return;
  }

  // Test 1: Insert shortcut registration status
  console.log("\n[Test 1: Insert Shortcut Registration]");
  try {
    const result = await invoke("is_clipboard_monitoring_enabled");
    console.log("  Clipboard monitoring status:", result ? "✅ Enabled" : "❌ Disabled");

    // Try to register shortcut (returns success if already registered)
    const shortcutResult = await invoke("register_insert_shortcut");
    console.log("  Insert shortcut:", shortcutResult ? "✅ Registered" : "⚠️ Already exists");
  } catch (e) {
    console.error("  ❌ Error:", e);
  }

  // Test 2: Clipboard monitoring
  console.log("\n[Test 2: Clipboard Monitoring]");
  try {
    // Start clipboard monitoring
    await invoke("start_clipboard_monitoring");
    console.log("  ✅ Clipboard monitoring started");

    // Check status
    const isEnabled = await invoke("is_clipboard_monitoring_enabled");
    console.log("  Monitoring status confirmed:", isEnabled ? "✅ Running" : "❌ Not running");
  } catch (e) {
    console.error("  ❌ Error:", e);
  }

  // Test 3: Database access
  console.log("\n[Test 3: Database Access]");
  try {
    const libraries = await invoke("get_libraries");
    console.log("  ✅ Database accessible");
    console.log("  Library count:", libraries.length);

    const clipboardLib = libraries.find((l) => l.library_type === "clipboard");
    if (clipboardLib) {
      console.log("  ✅ Clipboard history library exists (ID:", clipboardLib.id, ")");

      // Get clipboard library contents
      const contents = await invoke("get_contents", { libraryId: clipboardLib.id });
      console.log("  Clipboard history entry count:", contents.length);
    } else {
      console.log("  ⚠️ Clipboard history library does not exist");
    }
  } catch (e) {
    console.error("  ❌ Error:", e);
  }

  // Test 4: Window control
  console.log("\n[Test 4: Window Control]");
  try {
    // Get foreground window info
    const windowInfo = await invoke("get_foreground_window_info_cmd");
    console.log("  ✅ Window info API available");
    console.log("  Foreground window:", windowInfo.window_title || "None");
  } catch (e) {
    console.error("  ❌ Error:", e);
  }

  // Test 5: Event listening
  console.log("\n[Test 5: Insert Key Event Listening]");
  try {
    const internals = window.__TAURI_INTERNALS__;
    const eventId = await internals.invoke("plugin:event|listen", {
      event: "insert_key_pressed",
      target: { kind: "Any" },
      handler: internals.transformCallback(() => {
        console.log("  🎯 Insert key event triggered! Time:", new Date().toLocaleTimeString());
      }),
    });
    console.log("  ✅ Insert key event listener set up");
    console.log("  💡 Now press Insert key to test!");

    // Auto cleanup after 5 seconds
    setTimeout(() => {
      window.__TAURI_EVENT_PLUGIN_INTERNALS__.unregisterListener("insert_key_pressed", eventId);
      internals.invoke("plugin:event|unlisten", { event: "insert_key_pressed", eventId });
      console.log("  🔄 Event listener cleaned up (test ended)");
    }, 5000);
  } catch (e) {
    console.error("  ❌ Error:", e);
  }

  console.log("\n========================================");
  console.log("  Test Complete!");
  console.log("========================================");
  console.log("\n💡 Tips:");
  console.log("  - Press Insert key to test global shortcut");
  console.log("  - Copy some text to test clipboard history");
  console.log("  - Refresh page to see new clipboard entries");
}

// Execute test
testPressInsertFeatures().catch(console.error);
