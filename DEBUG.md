# 调试指南 / Debug Guide - Daily JP Vocab Plugin

## 如何查看日志 / How to open logs
1. 打开 Obsidian 开发者工具 / Open Obsidian Developer Tools
- Windows/Linux: `Ctrl + Shift + I`
- macOS: `Cmd + Option + I`
2. 切换到 `Console`
3. 运行命令 `Generate Daily Japanese Vocabulary`
4. 查看插件日志输出

## 成功日志示例 / Successful log example
```text
[Plugin] Starting generateNote...
[Plugin] Fetching vocabulary with count: 50
[API] Sending request to: https://api.deepseek.com/v1/chat/completions
[API] Response status: 200 OK
[Parse] Validation complete - valid: 50 invalid: 0
[Plugin] Parsed items count: 50
Created note: Daily JP Vocab/YYYY-MM-DD JP Vocab N5 general.md
```

## 常见失败场景 / Common failure cases
### 1) 429 Too Many Requests
- 现象 / Symptom: API 返回 429
- 处理 / Fix:
- 降低 `count`（建议 <= 50）
- 等待 1-2 分钟后重试
- 检查 DeepSeek 额度

### 2) 400 Bad Request
- 现象 / Symptom: 请求参数错误或凭据错误
- 处理 / Fix:
- 检查 API Key
- 检查 API Base URL
- 检查模型名是否正确

### 3) 200 OK 但无内容 / 200 OK with empty content
- 现象 / Symptom: 返回成功但 `content` 为空
- 处理 / Fix:
- 降低 `count`
- 检查响应格式是否变化

### 4) JSON 解析失败 / JSON parse failed
- 现象 / Symptom: `[Extract] Both methods failed`
- 可能原因 / Possible causes:
- 返回内容不是纯 JSON 数组
- 返回包含 Markdown 代码块
- 大数量请求导致输出格式不稳定
- 处理 / Fix:
- 先把 `count` 调整到 30-50
- 查看日志中的首段响应文本
- 分批生成词汇

## 大数量请求建议 / High-count request guidance
- 推荐每次 `count = 30-50`
- 多次运行累计词汇更稳定
- 如需 100+，建议分 2-3 次执行

## Neon 数据检查（如已启用）/ Neon verification (if enabled)
```sql
SELECT COUNT(*) FROM generated_vocab;
SELECT word, level, domain, generated_at
FROM generated_vocab
ORDER BY generated_at DESC
LIMIT 20;
```

## 快速诊断脚本 / Quick diagnostic snippet
```javascript
const plugin = app.plugins.plugins['daily-jp-vocab-generator'];
console.log('Neon configured:', plugin?.isNeonConfigured?.());
console.log('Neon table ready:', plugin?.neonTableReady);
console.log('Local words count:', plugin?.generatedWords?.length);
```

最后更新 / Last updated: 2026-02-19
