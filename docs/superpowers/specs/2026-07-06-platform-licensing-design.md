# 平台许可系统改造设计

> 日期: 2026-07-06
> 状态: 已批准

## 背景

PressInsert 即将双平台发布：

- **macOS** — 上架 App Store
- **Windows** — 官网发布，以 GitHub Releases 为下载源

现有许可系统统一使用 Lemon Squeezy license key 激活，绑定 machine code，离线宽限期 7 天。Apple App Store 审核指南 3.1.1 要求 App Store 内的数字商品解锁必须走 IAP（In-App Purchase），不能用外部 license key 激活。Windows 端无此限制。

## 决策摘要

| 维度         | macOS                         | Windows                               |
| ------------ | ----------------------------- | ------------------------------------- |
| 分发渠道     | App Store（唯一）             | 官网 + GitHub Releases                |
| 付费模型     | Non-consumable IAP（买断）    | Lemon Squeezy license key（原样保留） |
| 权益后端     | StoreKit 2                    | Lemon Squeezy API                     |
| 最低系统版本 | macOS 12.0（StoreKit 2 要求） | 不变                                  |
| 现有用户迁移 | 无（macOS 无付费用户）        | 不涉及                                |

**为什么用 StoreKit 2 而非 StoreKit 1：** Apple 在 iOS/macOS 26（2025）正式停用 StoreKit 1，`SKPaymentQueue` 标记为 "No longer supported"（iOS 3.0–18.0）。2026 年新上架 App Store 必须使用 StoreKit 2。

**为什么不用 `objc2` 调 StoreKit：** StoreKit 2 是纯 Swift API（async/await），无法通过 Rust 的 `objc2` crate 调用。唯一务实路径：Swift 文件用 `@_cdecl` 导出 C 函数 → `build.rs` 用 `swiftc` 编译成静态库 → Rust 侧 `extern "C"` 调用。

## 架构

```
                    ┌─────────────────────────────────────┐
                    │   is_premium_entitled()             │
                    │   (license_service.rs)              │
                    │                                     │
                    │   #[cfg(macos)]  → 读 StoreKit 缓存 │
                    │   #[cfg(windows)] → 现有 LS 逻辑    │
                    └─────────────────────────────────────┘
                                    │
              ┌─────────────────────┴──────────────────────┐
              │                                            │
     macOS: StoreKit 2                         Windows: Lemon Squeezy
     ┌───────────────────┐                    ┌───────────────────────┐
     │ bridge.swift      │                    │ license/core.rs       │
     │  (SK2 async API)  │                    │  (HTTP validate)      │
     │ ↓ @_cdecl         │                    │                       │
     │ ffi.rs (extern C) │                    │ license/commands.rs   │
     │ ↓                 │                    │  (activate/validate)  │
     │ storekit/commands │                    └───────────────────────┘
     │  (purchase/restore│
     │   check_cache)    │
     └───────────────────┘
```

核心原则：后端 `is_premium_entitled` 按平台 `cfg` 分叉，前端 `LicenseManager` 按平台渲染不同 UI。`useIsPro` 不变——它只读 `license.is_premium`，两端一致。

## 组件设计

### 1. Swift StoreKit 2 桥接层

**文件：** `src-tauri/src/storekit/bridge.swift`

**IAP Product ID：** 编译期常量 `com.pressinsert.pro`（在 App Store Connect 注册的 Non-consumable IAP），定义在 `storekit/mod.rs` 中，Swift 侧通过参数传入。

导出 3 个 C 函数（`@_cdecl`），内部用 `Task` 包装 async API：

```swift
@_cdecl("sk_fetch_product")
func skFetchProduct(_ productId: UnsafePointer<CChar>) -> UnsafeMutablePointer<CChar>?
// → Product.products(for:) → JSON {id, displayName, price}

@_cdecl("sk_purchase")
func skPurchase(
    _ productId: UnsafePointer<CChar>,
    _ callback: @escaping @convention(c) (Bool, UnsafePointer<CChar>?) -> Void
)
// → product.purchase() → callback(true, nil) 或 callback(false, errorMsg)

@_cdecl("sk_check_entitlement")
func skCheckEntitlement(_ productId: UnsafePointer<CChar>) -> Bool
// → Transaction.currentEntitlement(for:) != nil
```

**设计决策：**

1. **购买用回调，不用同步返回。** `product.purchase()` 是 async，C FFI 不能阻塞 Swift runtime，所以购买函数接收一个 C 回调函数指针，完成后回调到 Rust。

2. **权益检查用同步。** `Transaction.currentEntitlement(for:)` 是本地缓存查询（StoreKit 2 自动维护），不触网络，可以同步返回。App 启动时调一次刷新缓存，之后 `is_premium_entitled` 直接读同步结果。

3. **不做收据验证。** Non-consumable IAP 的权益由 Apple 服务器管理，`Transaction.currentEntitlements` 返回的就是已验证的交易。退款后自动失效。不需要自建服务器验证。

4. **内存管理约定。** Swift 侧通过 `malloc` 分配返回的 `CString`，Rust 侧使用后调 `free` 释放。导出一个 `@_cdecl("sk_free_string")` 辅助函数统一释放。

### 2. Rust FFI 层

**文件：** `src-tauri/src/storekit/ffi.rs`

`extern "C"` 声明 + safe wrapper：

- 把 `*mut c_char` 转成 `String` / `Option<String>`
- 购买回调通过 `tokio::sync::oneshot` channel 回传给 Tauri command
- 内存管理：Swift 分配的 `CString` 通过约定的 free 函数释放

**文件：** `src-tauri/src/storekit/mod.rs`

平台分支入口。`#[cfg(not(target_os = "macos"))]` 下提供空实现或编译期跳过。

### 3. Tauri Commands（macOS only）

**文件：** `src-tauri/src/storekit/commands.rs`

```rust
#[tauri::command]
pub async fn purchase_pro_command(app_handle: AppHandle) -> Result<PurchaseResult, String>
// → sk_purchase → 回调 → 刷新 is_active 缓存

#[tauri::command]
pub async fn restore_purchases_command(app_handle: AppHandle) -> Result<(), String>
// → sk_check_entitlement → 更新 is_active

#[tauri::command]
pub async fn check_storekit_entitlement_command(app_handle: AppHandle) -> Result<bool, String>
// App 启动时调，刷新缓存
```

**注册：** `main.rs` 的 `invoke_handler` 在 macOS 下注册这 3 个 command。

### 4. `is_premium_entitled` 平台分叉

**文件：** `src-tauri/src/services/license_service.rs`

```rust
pub fn is_premium_entitled(app_handle: &AppHandle) -> bool {
    #[cfg(target_os = "macos")]
    {
        return is_premium_entitled_macos(app_handle);
    }
    #[cfg(not(target_os = "macos"))]
    {
        is_premium_entitled_lemonsqueezy(app_handle)
    }
}
```

**macOS 路径（新增）：**

```rust
#[cfg(target_os = "macos")]
fn is_premium_entitled_macos(app_handle: &AppHandle) -> bool {
    let license = match get_license(app_handle) { Ok(l) => l, Err(_) => return false };
    // StoreKit 权益由 Apple 管理，不需要 machine_code / grace period 检查
    license.is_active
}
```

App 启动时异步刷新 StoreKit 缓存 → 写入 `is_active`：

- `Transaction.currentEntitlement(for: PRODUCT_ID)` 返回交易 → `is_active = true`
- 返回 nil → `is_active = false`
- 网络不可用时读上次缓存值（StoreKit 2 自带离线缓存）

**Windows 路径：** 现有 `is_premium_entitled_for_license` 原样保留，改名 `is_premium_entitled_lemonsqueezy`，逻辑不动。

**dev super-license：** 两端都保留，debug 构建照常绕过。

**`license/commands.rs`：** macOS 上 `activate_license_command` 直接返回失败（"License activation is not available on macOS App Store version"）。`validate_license_command` 在 macOS 上改为返回 StoreKit 缓存状态（读 `license.is_active`），供 `refreshLicenseLifecycle` 调用。

### 5. 前端 UI 平台分叉

**文件：** `src/components/LicenseManager.tsx`

用现有 `detectOS()` 分叉。`useIsPro` 不动。

**macOS（StoreKit IAP）：**

- 未购买：显示「购买 Pro」按钮（调 `purchase_pro_command`）+ 「恢复购买」按钮（调 `restore_purchases_command`）
- 已购买：显示当前状态（active），无输入框
- 不显示 machine code / license key

**Windows（Lemon Squeezy，原样保留）：**

- 未激活：license key 输入框 + 激活按钮
- 已激活：显示状态

**API 层：** `src/api/license.ts` 新增：

```typescript
export async function purchasePro(): Promise<PurchaseResult> {
  return invoke<PurchaseResult>("purchase_pro_command");
}
export async function restorePurchases(): Promise<void> {
  return invoke<void>("restore_purchases_command");
}
```

**store：** `useLicenseStore` 不改。`refreshLicenseLifecycle` 两端通用——macOS 上 `validate_license_command` 返回 StoreKit 缓存状态，Windows 上照常走 Lemon Squeezy。

### 6. i18n

复用现有 `license.*` key 体系，新增少量 key：

- `license.purchase` — 「购买 Pro」
- `license.restorePurchases` — 「恢复购买」
- `license.purchaseFailed` — 购买失败提示
- `license.restoreFailed` — 恢复失败提示

五语言（en / zh-CN / zh-TW / ja / ko）同步补齐。

## 构建配置

### `tauri.conf.json`

- `minimumSystemVersion`: `"10.13"` → `"12.0"`

### `build.rs`

新增 macOS 分支：

```rust
#[cfg(target_os = "macos")]
fn compile_storekit_bridge() {
    // swiftc -static -emit-library src/storekit/bridge.swift
    //   -target <arch>-apple-macos12 -o libstorekit_bridge.a
    // cargo:rustc-link-lib=static=storekit_bridge
    // cargo:rustc-link-lib=framework=StoreKit
}
```

架构处理：`swiftc` 根据 `CARGO_CFG_TARGET_ARCH` 生成对应 target triple（`arm64` / `x86_64`）。

### `Cargo.toml`

无新增依赖。StoreKit 通过 framework 链接，不需要 Rust crate。

## 数据流

### macOS 购买流程

```
用户点击「购买 Pro」
  → 前端 invoke("purchase_pro_command")
  → Rust purchase_pro_command
  → sk_purchase(PRODUCT_ID, callback)
  → Swift: Task { product.purchase() }
  → Apple 弹出支付确认
  → 购买成功 → callback(true, nil)
  → Rust: 更新 license 表 is_active = true
  → 前端 refreshLicenseLifecycle → useIsPro → Pro 解锁
```

### macOS 启动刷新

```
App 启动
  → invoke("check_storekit_entitlement_command")
  → sk_check_entitlement(PRODUCT_ID) → Bool
  → 更新 license 表 is_active
  → useIsPro 同步
```

### macOS 恢复购买

```
用户点击「恢复购买」
  → invoke("restore_purchases_command")
  → sk_check_entitlement(PRODUCT_ID)
  → 更新 is_active
  → UI 刷新
```

### Windows（不变）

```
现有 Lemon Squeezy 激活 / 验证 / 离线宽限流程
```

## 测试策略

### 单元测试

- **Rust（`storekit/tests.rs`）：** mock FFI 层，验证 `purchase_pro` / `restore_purchases` command 的错误处理路径。StoreKit 本身不测（需要真实 App Store 沙盒环境）。
- **前端：** `LicenseManager` 平台分叉的渲染逻辑，mock `detectOS()` 和 `invoke`，验证两端显示正确。

### 手动验收清单

1. macOS 沙盒：购买 → 重启 App → 权益保持
2. macOS 沙盒：退款 → `currentEntitlements` 失效 → Pro 降级
3. macOS 沙盒：离线启动 → 读缓存 → Pro 保持
4. Windows：现有 Lemon Squeezy 流程不受影响

### 不在范围

- Swift 侧无独立测试（StoreKit 2 测试需要 `.storekit` 配置文件 + Xcode Scheme，不在 CI 范围内）
- 现有 `tests/` 和 `vitest` 配置不改

## 文件清单

| 操作 | 文件                                        | 说明                                         |
| ---- | ------------------------------------------- | -------------------------------------------- |
| 新增 | `src-tauri/src/storekit/bridge.swift`       | StoreKit 2 Swift 桥接                        |
| 新增 | `src-tauri/src/storekit/ffi.rs`             | Rust FFI 声明 + safe wrapper                 |
| 新增 | `src-tauri/src/storekit/commands.rs`        | Tauri commands（purchase / restore / check） |
| 新增 | `src-tauri/src/storekit/mod.rs`             | 模块入口 + 平台分支                          |
| 新增 | `src-tauri/src/storekit/tests.rs`           | 单元测试                                     |
| 修改 | `src-tauri/build.rs`                        | macOS 编译 Swift 静态库                      |
| 修改 | `src-tauri/tauri.conf.json`                 | minimumSystemVersion → 12.0                  |
| 修改 | `src-tauri/src/services/license_service.rs` | `is_premium_entitled` 平台分叉               |
| 修改 | `src-tauri/src/license/commands.rs`         | macOS 下 activate/validate 变 no-op          |
| 修改 | `src-tauri/src/main.rs`                     | 注册新 commands                              |
| 修改 | `src/api/license.ts`                        | 新增 `purchasePro` / `restorePurchases`      |
| 修改 | `src/components/LicenseManager.tsx`         | 平台分叉 UI                                  |
| 修改 | `src/types/*.ts`                            | 新增 `PurchaseResult` 类型                   |
| 修改 | `src/i18n/{en,zh-CN,zh-TW,ja,ko}.ts`        | 新增 license key                             |

## 不在范围

- App Store Connect 产品配置（IAP product ID 注册、定价、本地化）— 运营操作，非代码
- 代码签名 / 公证配置 — 独立任务
- Windows 端任何改动 — Lemon Squeezy 路径原样保留
