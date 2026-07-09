// Test script to verify Tauri commands are working
// Run this in the Tauri window's DevTools console

async function testTauriCommands() {
  console.log("=== Testing Tauri Commands ===\n");

  // Test 1: Check if we're in Tauri environment
  console.log("1. Environment check:");
  console.log("   __TAURI_INTERNALS__ exists:", typeof window.__TAURI_INTERNALS__ !== "undefined");
  console.log("   invoke exists:", typeof window.__TAURI_INTERNALS__?.invoke !== "undefined");

  const invoke = window.__TAURI_INTERNALS__?.invoke;
  if (!invoke) {
    console.error("   ❌ invoke NOT available - not in Tauri environment!");
    return;
  }
  console.log("   ✅ invoke available\n");

  try {
    // Test 2: Register Insert shortcut
    console.log("2. Testing register_insert_shortcut...");
    const shortcutResult = await invoke("register_insert_shortcut");
    console.log("   ✅ Result:", shortcutResult, "\n");
  } catch (e) {
    console.error("   ❌ Error:", e, "\n");
  }

  try {
    // Test 3: Start clipboard monitoring
    console.log("3. Testing start_clipboard_monitoring...");
    const clipboardResult = await invoke("start_clipboard_monitoring");
    console.log("   ✅ Result:", clipboardResult, "\n");
  } catch (e) {
    console.error("   ❌ Error:", e, "\n");
  }

  try {
    // Test 4: Check clipboard monitoring status
    console.log("4. Testing is_clipboard_monitoring_enabled...");
    const isEnabled = await invoke("is_clipboard_monitoring_enabled");
    console.log("   ✅ Enabled:", isEnabled, "\n");
  } catch (e) {
    console.error("   ❌ Error:", e, "\n");
  }

  try {
    // Test 5: Get libraries
    console.log("5. Testing get_libraries...");
    const libraries = await invoke("get_libraries");
    console.log("   ✅ Libraries:", libraries, "\n");
  } catch (e) {
    console.error("   ❌ Error:", e, "\n");
  }

  console.log("=== Tests Complete ===");
}

testTauriCommands();
