# CLAUDE.md

## 中文说明
该文件用于说明 Claude Code 在本仓库中的协作规则与实现背景。

## English Note
This file provides guidance for Claude Code when working in this repository.

## 项目概览 / Project Overview
**Daily JP Vocab Generator** 是一个 Obsidian 插件，使用 DeepSeek 兼容 API 每日生成日语词汇笔记，支持 JLPT 等级、领域、词数配置，并具备去重能力。

## 常用命令 / Commands
- `npm run dev` - 开发构建并监听 / Development build with watch
- `npm run build` - 生产构建 / Production build
- `npm run lint` - 运行 ESLint / Run ESLint

## 架构 / Architecture

### 插件结构 / Plugin Structure
1. **DailyJpVocabPlugin（主类 / main class）**
- 继承 `Plugin`
- 在 `onload()` 中管理生命周期
- `generateNote()` 为主命令入口
- 使用 `loadPluginData()` / `savePluginData()` 持久化数据

2. **DailyJpVocabSettingTab（设置界面 / settings UI）**
- 继承 `PluginSettingTab`
- 渲染可配置表单项
- 通过 `onChange` 自动保存设置

3. **插件数据 / Plugin Data**
- 设置项：API 凭据、模型、输出目录、JLPT、领域、词数
- 已生成词列表：用于去重

### 核心流程 / Core Data Flow
1. 用户执行命令 `Generate Daily Japanese Vocabulary`
2. 插件校验配置并确保输出目录存在
3. 调用 `fetchVocabulary()` 请求 API
4. 通过 `parseVocabItems()` 解析 JSON（含兜底提取）
5. 使用 `generatedWordSet` 去重
6. 通过 `buildNoteContent()` 生成含 frontmatter 的 Markdown
7. 通过 `createUniqueFilePath()` 生成唯一文件名
8. 保存笔记并更新持久化词列表

### 关键工具函数 / Key Utilities
- `normalizeWord(word)`：标准化词项用于大小写无关去重
- `parseVocabItems(raw)`：JSON 解析与类型校验
- `extractJsonArray(raw)`：对异常响应做 JSON 数组提取兜底
- `buildNoteContent(params)`：构建 Markdown 内容
- `sanitizeFileName(input)`：清理非法文件名字符
- `createUniqueFilePath()`：冲突文件名自动追加计数

## 关键实现细节 / Important Implementation Details
### 去重策略 / Deduplication
- 使用 `Set<string>` 进行 O(1) 检查
- `generatedWords` 数组用于持久化
- 提示词中使用最近 500 个词降低重复概率
- 统一通过 `normalizeWord()` 规范化

### API 集成 / API Integration
- 采用 OpenAI Chat Completions 兼容格式
- system prompt 要求仅返回 JSON 数组
- 支持 `choices[0].message.content` 与 `choices[0].text` 兼容读取

### 文件处理 / File & Folder Handling
- 使用 `normalizePath()` 处理路径分隔符
- 输出目录不存在时自动创建
- 文件名冲突时自动生成唯一路径
- 文件名格式：`YYYY-MM-DD JP Vocab {LEVEL} {DOMAIN}[counter].md`

### 错误处理 / Error Handling
- 配置校验返回友好提示
- API 错误通过 `Notice()` 显示状态信息
- JSON 解析失败时回退到正则提取
- 全重复或空结果时提示重试

## 构建配置 / Build Configuration
- `esbuild` 打包 TypeScript，Obsidian 作为 external
- 开发环境启用 inline source map，生产关闭
- 目标：ES2020
- 输出：`main.js`（CommonJS）
- TypeScript 开启 strict 模式

## 测试与验证 / Testing & Validation
当前无自动化测试，建议手动验证：
1. `npm run build`
2. 复制插件目录到 `.obsidian/plugins/`
3. 在 Obsidian 中启用插件
4. 配置有效 API 并执行命令
5. 检查笔记生成与去重效果
6. 重启后检查设置持久化
