/**
 * PressInsert E2E Test Diagnostic Script
 *
 * Usage:
 * 1. Press F12 in PressInsert Tauri window to open developer console
 * 2. Copy the entire script to the console and press Enter to execute
 * 3. The script will list all available display_ids and contents
 */

async function diagnoseE2EData() {
  console.log("========================================");
  console.log("  PressInsert E2E Test Data Diagnostics");
  console.log("========================================\n");

  const invoke = window.__TAURI_INTERNALS__?.invoke;
  if (!invoke) {
    console.error("❌ Error: Not in Tauri environment!");
    return;
  }

  try {
    // Get all libraries
    const libraries = await invoke("get_libraries");
    console.log("[Library List]");
    libraries.forEach((lib) => {
      console.log(`  [${lib.id}] ${lib.name} (type: ${lib.library_type})`);
    });

    // Get clipboard library contents
    const clipboardLib = libraries.find((l) => l.library_type === "clipboard");
    if (clipboardLib) {
      const contents = await invoke("get_contents", { libraryId: clipboardLib.id });
      console.log(`\n[Clipboard History Content] (${contents.length} entries)`);
      console.log("  ID | Display ID | Type    | Text Preview");
      console.log("  ---|-------------|---------|------------");

      // Only show first 20 entries
      const displayContents = contents.slice(0, 20);
      displayContents.forEach((c) => {
        const textPreview = c.text_value ? c.text_value.substring(0, 30).replace(/\n/g, " ") : "[No text]";
        console.log(
          `  ${String(c.id).padEnd(3)} | ${String(c.display_id).padEnd(
            11,
          )} | ${c.content_type.padEnd(7)} | ${textPreview}`,
        );
      });

      if (contents.length > 20) {
        console.log(`  ... and ${contents.length - 20} more entries`);
      }

      // Generate test ID suggestions
      console.log("\n[Recommended Test IDs]");
      const textContents = contents.filter((c) => c.content_type === "text" && c.text_value);
      if (textContents.length > 0) {
        const sample = textContents.slice(0, 3);
        sample.forEach((c) => {
          console.log(`  Quick Insert: Enter "${c.display_id}" then press Enter`);
          console.log(`  Direct Insert: In target app, enter "*-${c.display_id}" then press Enter`);
        });

        if (textContents.length >= 2) {
          console.log(`  Multi Token Insert: Press "-" in PressInsert window to enter multi token mode`);
          console.log(`                Enter "${textContents[0].display_id}" press "+"`);
          console.log(`                Enter "${textContents[1].display_id}" press Enter`);
        }
      }
    }

    // Check Direct Insert status
    console.log("\n[Direct Insert Status]");
    try {
      const diEnabled = await invoke("get_pi_direct_insert_enabled");
      console.log(`  Global trigger: ${diEnabled ? "✅ Enabled" : "❌ Disabled"}`);
    } catch (e) {
      console.log(`  Status query failed: ${e}`);
    }

    // Check clipboard monitoring
    console.log("\n[Clipboard Monitoring Status]");
    try {
      const monitoringEnabled = await invoke("is_clipboard_monitoring_enabled");
      console.log(`  Monitoring status: ${monitoringEnabled ? "✅ Running" : "❌ Not running"}`);
    } catch (e) {
      console.log(`  Status query failed: ${e}`);
    }
  } catch (e) {
    console.error("❌ Error:", e);
  }

  console.log("\n========================================");
  console.log("  Diagnostics Complete!");
  console.log("========================================");
}

diagnoseE2EData().catch(console.error);
