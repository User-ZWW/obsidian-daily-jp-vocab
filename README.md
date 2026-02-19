# Daily JP Vocab Generator (Obsidian Plugin)

## 中文简介
这是一个 Obsidian 插件：根据 JLPT 等级、学习领域和词汇数量，调用 DeepSeek 兼容接口生成每日日语词汇笔记，并通过本地历史记录避免重复。

## English Overview
This is an Obsidian plugin that generates daily Japanese vocabulary notes using a DeepSeek-compatible API, based on JLPT level, domain, and word count. It prevents duplicates by tracking previously generated words.

## 功能 / Features
- 可配置 JLPT 等级、领域和词数 / Configurable JLPT level, domain, and word count
- 可配置 DeepSeek API Key 与接口地址 / Configurable DeepSeek API key and endpoint
- 可配置输出目录 / Configurable output folder
- 自动去重（基于历史生成词）/ Automatic duplicate filtering

## 开发 / Development
1. 安装依赖 / Install dependencies
2. 运行开发构建 / Run dev build:
   `npm run dev`
3. 将插件目录复制到 Obsidian 仓库的 `.obsidian/plugins/` 并启用 / Copy plugin folder to `.obsidian/plugins/` in your vault and enable it

## 使用 / Usage
1. 在插件设置中配置 / In plugin settings, configure:
   - API Key
   - API Base URL（DeepSeek chat completions endpoint）
   - Model
   - JLPT level, domain, word count
   - Output folder
2. 执行命令 / Run command:
   `Generate Daily Japanese Vocabulary`

## 说明 / Notes
- 模型返回的重复词会被过滤 / Duplicate words from model responses are filtered out.
- 若全部词汇都重复，插件会提示并停止 / If all returned words are duplicates, the command will notify and stop.
