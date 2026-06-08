# 媒体文件存储重构

## 重构目标

将媒体文件存储逻辑从"复制文件到应用目录"改为"只保存文件的绝对路径"。

## 核心变更

### 1. 路径验证简化

**之前**：只允许访问应用数据目录下的特定子目录（白名单机制）

**之后**：接受任何有效的绝对路径

#### 修改的文件

- `src-tauri/src/database/media_store.rs`
  - `read_content_image_data_url`：移除白名单验证
  - `is_allowed_content_image_path`：标记为 `#[cfg(test)]`（仅测试使用）

- `src-tauri/src/database/content_repository/media.rs`
  - `validate_media_path`：简化为只验证文件存在

- `src-tauri/src/data_exchange/export/media.rs`
  - `validate_export_media_path`：移除白名单限制

### 2. 文件所有权清晰化

**原则**：应用只删除自己创建的文件，不删除用户的原始文件

#### 实现逻辑

```rust
// 只删除 app_data_dir 内的文件
let canonical_app_data_dir = fs::canonicalize(app_data_dir).unwrap_or(...);
if !canonical_image_path.starts_with(&canonical_app_data_dir) {
    // 文件在应用目录外，不删除
    return Ok(());
}
```

#### 修改的文件

- `src-tauri/src/database/content_repository/media.rs`
  - `remove_content_image_file_if_unreferenced`：只删除 app_data_dir 内的文件

### 3. 跨库移动优化

**之前**：移动内容时总是移动/复制媒体文件

**之后**：

- 应用目录内的文件（如剪贴板保存的）：移动文件
- 用户原始文件：只更新数据库路径，文件保持原位

#### 修改的文件

- `src-tauri/src/database/content_repository/media.rs`
  - `relocate_moved_content_media_path`：区分应用文件和用户文件

### 4. 新增路径保存功能

新增函数用于保存文件路径引用（不复制文件）：

#### 后端

- `src-tauri/src/database/media_store.rs`
  - `save_content_file_path`：验证文件存在，返回绝对路径

- `src-tauri/src/database/models.rs`
  - `SaveContentFilePathInput`：新增输入类型

- `src-tauri/src/database/commands.rs`
  - `save_content_file_path`：新增 Tauri 命令

#### 前端

- `src/utils/contentImage.ts`
  - `saveContentFilePath`：保存文件路径引用（不复制文件）

### 5. 导入恢复增强

**之前**：只允许恢复到白名单目录

**之后**：尝试恢复到原始路径，失败时使用 `imported_media` 目录

#### 修改的文件

- `src-tauri/src/data_exchange/import/media_fs.rs`
  - `resolve_allowed_restore_path`：接受任何绝对路径
  - `write_import_image`：尝试恢复到原始路径，失败时回退

- `src-tauri/src/data_exchange/constants.rs`
  - 删除未使用的 `ALLOWED_RESTORE_MEDIA_DIR_NAMES` 常量

## 特殊场景处理

### 1. 剪贴板捕获的媒体

**处理方式**：继续保存到应用目录

**原因**：剪贴板内容是内存中的临时数据（如截图），不保存会丢失

**代码位置**：`src-tauri/src/clipboard/persistence.rs`（保持不变）

### 2. 缩略图

**处理方式**：继续保存到应用目录

**原因**：是应用自己生成的（页面截图），需要持久化

**代码位置**：`src-tauri/src/database/media_store.rs` 的 `save_page_thumbnail`（保持不变）

### 3. 导入数据

**处理方式**：尝试恢复到原始路径，失败时使用 `imported_media` 目录

**逻辑**：

```rust
if let Some(restore_path) = image.restore_path {
    if let Some(resolved) = resolve_allowed_restore_path(restore_path, image_dir) {
        // 尝试创建目录
        match fs::create_dir_all(parent) {
            Ok(_) => target_path = Some(resolved),
            Err(e) => {
                // 目录创建失败，回退到 imported_media
            }
        }
    }
}
// 如果恢复失败，使用 imported_media 目录
```

### 4. 历史数据

**处理方式**：无需向后兼容

**说明**：新数据直接使用新逻辑，历史数据保持原样

## 测试更新

更新了 5 个测试用例以反映新的行为：

1. `validate_export_media_path_rejects_nonexistent_file`
   - 测试不存在的文件被拒绝

2. `validate_export_media_path_accepts_any_absolute_path`
   - 测试任何绝对路径都被接受

3. `resolve_allowed_restore_path_accepts_any_absolute_path`
   - 测试恢复路径接受任何绝对路径

4. `write_import_image_restores_to_original_path`
   - 测试导入时恢复到原始路径

5. `validate_export_media_path_rejects_empty_filename`
   - 测试空文件名被拒绝（合并到其他测试）

## 测试结果

- **Rust 测试**：651 passed, 0 failed
- **前端测试**：2338 passed, 0 failed
- **编译警告**：0

## 边界条件处理

### 1. 文件不存在

**前端**：预览组件显示默认缩略图

**后端**：返回验证错误

### 2. 文件权限问题

**后端**：返回验证错误

### 3. 跨平台路径

**处理**：使用 `fs::canonicalize` 规范化路径

### 4. 导入数据

**处理**：尝试恢复原始路径，失败时使用 imported_media 目录

### 5. 历史数据

**处理**：无需向后兼容，新数据直接使用新逻辑

## 架构图

### 之前

```
用户选择文件
    ↓
读取文件为字节数组
    ↓
复制到 app_data_dir/content_images/
    ↓
数据库存储应用目录路径
```

### 之后

```
用户选择文件
    ↓
验证文件存在
    ↓
数据库存储用户原始路径
```

### 剪贴板场景（保持不变）

```
剪贴板截图
    ↓
保存到 app_data_dir/clipboard_images/
    ↓
数据库存储应用目录路径
```

## 优势

1. **数据不冗余**：同一文件不会被多个应用存储
2. **应用数据目录不膨胀**：只保存剪贴板和缩略图
3. **用户可直接管理文件**：文件由用户自己管理
4. **跨库移动高效**：用户文件只更新路径，不移动文件

## 注意事项

1. **文件可能被用户移动或删除**：前端预览需要处理文件不存在的情况
2. **导入数据可能需要创建目录**：导入时会尝试创建恢复目录
3. **剪贴板内容仍会占用空间**：这是必要的，因为剪贴板是临时数据

## 相关文档

- [项目结构](../README.md#项目结构)
- [开发命令](../CLAUDE.md#开发命令)
- [命名规范](../CLAUDE.md#命名规范)
