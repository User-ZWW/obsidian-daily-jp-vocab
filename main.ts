import {
  App,
  Notice,
  Plugin,
  PluginSettingTab,
  Setting,
  TFolder,
  normalizePath,
  moment
} from "obsidian";
import { Client } from "@neondatabase/serverless";

interface DailyJpVocabSettings {
  apiKey: string;
  apiBaseUrl: string;
  model: string;
  level: string;
  domain: string;
  count: number;
  outputFolder: string;
  neonDatabaseUrl: string;
}

interface StoredData {
  settings?: Partial<DailyJpVocabSettings>;
  generatedWords?: string[];
}

const DEFAULT_SETTINGS: DailyJpVocabSettings = {
  apiKey: "",
  apiBaseUrl: "https://api.deepseek.com/v1/chat/completions",
  model: "deepseek-chat",
  level: "N5",
  domain: "general",
  count: 10,
  outputFolder: "Daily JP Vocab",
  neonDatabaseUrl: ""
};

type VocabItem = {
  word: string;
  reading: string;
  meaning: string;
  example: string;
};

export default class DailyJpVocabPlugin extends Plugin {
  settings: DailyJpVocabSettings = DEFAULT_SETTINGS;
  generatedWords: string[] = [];
  generatedWordSet: Set<string> = new Set();
  neonTableReady = false;

  async onload() {
    await this.loadPluginData();

    this.addCommand({
      id: "generate-daily-jp-vocab",
      name: "Generate Daily Japanese Vocabulary",
      callback: () => this.generateNote()
    });

    this.addSettingTab(new DailyJpVocabSettingTab(this.app, this));
  }

  async loadPluginData() {
    const data = (await this.loadData()) as StoredData | null;
    this.settings = { ...DEFAULT_SETTINGS, ...(data?.settings ?? {}) };
    this.generatedWords = Array.isArray(data?.generatedWords) ? data?.generatedWords : [];
    this.generatedWordSet = new Set(
      this.generatedWords.map((w) => normalizeWord(w)).filter((w) => w.length > 0)
    );
  }

  async savePluginData() {
    const data: StoredData = {
      settings: this.settings,
      generatedWords: this.generatedWords
    };
    await this.saveData(data);
  }

  isNeonConfigured(): boolean {
    return this.settings.neonDatabaseUrl.trim().length > 0;
  }

  async initNeonTable(): Promise<boolean> {
    if (!this.isNeonConfigured()) {
      return false;
    }

    if (this.neonTableReady) {
      console.log("[Neon] Table already initialized");
      return true;
    }

    try {
      console.log("[Neon] Initializing table...");
      const client = new Client({ connectionString: this.settings.neonDatabaseUrl.trim() });
      await client.connect();
      console.log("[Neon] Connected to database");

      const createTableQuery = `
        CREATE TABLE IF NOT EXISTS generated_vocab (
          word         TEXT        PRIMARY KEY,
          level        TEXT        NOT NULL,
          domain       TEXT        NOT NULL,
          generated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        )
      `;

      await client.query(createTableQuery);
      console.log("[Neon] Table created/verified: generated_vocab");

      await client.end();
      console.log("[Neon] Disconnected from database");
      this.neonTableReady = true;
      new Notice("✓ Neon database connected successfully");
      return true;
    } catch (err) {
      console.error("[Neon] Failed to initialize table:", err);
      new Notice(`❌ Neon database error: ${String(err).slice(0, 100)}`);
      return false;
    }
  }

  async batchCheckNeon(words: string[]): Promise<Set<string>> {
    if (!this.isNeonConfigured() || words.length === 0) {
      return new Set();
    }

    try {
      const client = new Client({ connectionString: this.settings.neonDatabaseUrl.trim() });
      await client.connect();

      const result = await client.query(
        "SELECT word FROM generated_vocab WHERE word = ANY($1)",
        [words]
      );

      await client.end();

      const existingWords = new Set<string>();
      for (const row of result.rows) {
        existingWords.add(normalizeWord(row.word));
      }

      console.log("[Neon] Batch check:", words.length, "queried,", existingWords.size, "already exist in DB");
      return existingWords;
    } catch (err) {
      console.error("[Neon] Batch check failed:", err);
      return new Set();
    }
  }

  async saveWordsToNeon(words: string[], level: string, domain: string): Promise<void> {
    if (!this.isNeonConfigured()) {
      return;
    }

    if (words.length === 0) {
      console.log("[Neon] No words to save");
      return;
    }

    try {
      console.log("[Neon] Saving", words.length, "words to database...");
      const client = new Client({ connectionString: this.settings.neonDatabaseUrl.trim() });
      await client.connect();

      // 批量插入以提高性能
      const placeholders = words
        .map((_, i) => `($${i * 3 + 1}, $${i * 3 + 2}, $${i * 3 + 3})`)
        .join(",");

      const values = [];
      for (const word of words) {
        values.push(word, level, domain);
      }

      const query = `
        INSERT INTO generated_vocab (word, level, domain)
        VALUES ${placeholders}
        ON CONFLICT (word) DO NOTHING
      `;

      const result = await client.query(query, values);
      console.log("[Neon] Inserted/skipped rows:", result.rowCount);

      await client.end();
      new Notice("✓ Words saved to Neon database");
    } catch (err) {
      console.error("[Neon] Failed to save words:", err);
      new Notice("⚠️ Warning: Could not save words to Neon database.");
    }
  }

  async generateNote() {
    console.log("[Plugin] Starting generateNote...");
    const validationError = this.validateSettings();
    if (validationError) {
      new Notice(validationError);
      return;
    }

    const folderPath = normalizePath(this.settings.outputFolder.trim());
    if (folderPath.length > 0) {
      await this.ensureFolder(folderPath);
    }

    const targetCount = this.settings.count;
    const maxIterations = 5;
    const accumulatedItems: VocabItem[] = [];
    const accumulatedWords = new Set<string>();

    // Initialize Neon if configured
    let neonReady = false;
    if (this.isNeonConfigured()) {
      neonReady = await this.initNeonTable();
    }

    new Notice(`Generating ${targetCount} unique words...`);

    for (let iteration = 0; iteration < maxIterations; iteration++) {
      const remaining = targetCount - accumulatedItems.length;
      if (remaining <= 0) break;

      // Request 1.5x to account for dedup losses; cap single-request at 80
      const requestCount = Math.min(Math.ceil(remaining * 1.5), 80);

      // Build avoid list from history + this session's accumulated words
      const recentGenerated = this.generatedWords.slice(-500);
      const sessionWords = Array.from(accumulatedWords);
      const combinedAvoid = [...new Set([...recentGenerated, ...sessionWords])];
      const maxAvoidWords = requestCount > 50 ? 50 : 100;
      const avoidList = combinedAvoid.slice(-maxAvoidWords);

      const promptPayload = {
        level: this.settings.level,
        domain: this.settings.domain,
        count: requestCount,
        avoid: avoidList
      };

      console.log(
        `[Plugin] Iteration ${iteration + 1}/${maxIterations} - Need ${remaining} more, requesting ${requestCount}`
      );

      const content = await this.fetchVocabulary(promptPayload);
      if (!content) {
        console.log("[Plugin] No content returned from API on iteration", iteration + 1);
        if (accumulatedItems.length > 0) {
          console.log("[Plugin] Using", accumulatedItems.length, "items accumulated so far");
          break;
        }
        return;
      }

      const items = parseVocabItems(content);
      console.log("[Plugin] Parsed", items.length, "items on iteration", iteration + 1);

      if (items.length === 0) {
        if (accumulatedItems.length > 0) break;
        new Notice("No vocabulary items returned. Try again or adjust settings.");
        return;
      }

      // Deduplicate against local set, session set, and Neon DB
      let newItems: VocabItem[];
      if (neonReady) {
        const wordsToCheck = items.map((i) => i.word);
        const existingInNeon = await this.batchCheckNeon(wordsToCheck);

        newItems = items.filter((item) => {
          const key = normalizeWord(item.word);
          if (key.length === 0) return false;
          if (this.generatedWordSet.has(key)) return false;
          if (accumulatedWords.has(key)) return false;
          if (existingInNeon.has(key)) return false;
          return true;
        });

        console.log(
          "[Plugin] After Neon dedup:", newItems.length, "new from", items.length
        );
      } else {
        newItems = items.filter((item) => {
          const key = normalizeWord(item.word);
          return key.length > 0 && !this.generatedWordSet.has(key) && !accumulatedWords.has(key);
        });
      }

      // Add unique items to accumulator
      for (const item of newItems) {
        if (accumulatedItems.length >= targetCount) break;
        const key = normalizeWord(item.word);
        if (!accumulatedWords.has(key)) {
          accumulatedItems.push(item);
          accumulatedWords.add(key);
        }
      }

      console.log("[Plugin] Accumulated:", accumulatedItems.length, "/", targetCount);

      if (accumulatedItems.length >= targetCount) break;

      // Progress notice between iterations
      new Notice(
        `Got ${accumulatedItems.length}/${targetCount} unique words. Fetching more... (round ${iteration + 2})`
      );
    }

    if (accumulatedItems.length === 0) {
      new Notice("All returned words were already generated. Try again.");
      return;
    }

    const finalItems = accumulatedItems.slice(0, targetCount);

    // Update local state
    for (const item of finalItems) {
      const key = normalizeWord(item.word);
      if (!this.generatedWordSet.has(key)) {
        this.generatedWordSet.add(key);
        this.generatedWords.push(item.word);
      }
    }
    await this.savePluginData();

    // Save to Neon
    if (neonReady) {
      await this.saveWordsToNeon(
        finalItems.map((item) => item.word),
        this.settings.level,
        this.settings.domain
      );
    }

    // Create note
    const noteContent = buildNoteContent({
      date: moment().format("YYYY-MM-DD"),
      level: this.settings.level,
      domain: this.settings.domain,
      count: finalItems.length,
      items: finalItems
    });

    const fileNameBase = sanitizeFileName(
      `${moment().format("YYYY-MM-DD")} JP Vocab ${this.settings.level} ${this.settings.domain}`
    );
    const filePath = await this.createUniqueFilePath(folderPath, `${fileNameBase}.md`);

    await this.app.vault.create(filePath, noteContent);
    new Notice(`✓ Generated ${finalItems.length} unique words: ${filePath}`);
  }

  validateSettings(): string | null {
    if (!this.settings.apiKey.trim()) {
      return "DeepSeek API key is required. Set it in plugin settings.";
    }
    if (!this.settings.apiBaseUrl.trim()) {
      return "API base URL is required. Set it in plugin settings.";
    }
    if (!this.settings.model.trim()) {
      return "Model name is required. Set it in plugin settings.";
    }
    if (!this.settings.level.trim()) {
      return "JLPT level is required.";
    }
    if (!this.settings.domain.trim()) {
      return "Domain is required.";
    }
    if (!Number.isFinite(this.settings.count) || this.settings.count <= 0) {
      return "Word count must be a positive number.";
    }
    return null;
  }

  async ensureFolder(folderPath: string) {
    const existing = this.app.vault.getAbstractFileByPath(folderPath);
    if (!existing) {
      await this.app.vault.createFolder(folderPath);
      return;
    }
    if (!(existing instanceof TFolder)) {
      throw new Error(`Path exists but is not a folder: ${folderPath}`);
    }
  }

  async createUniqueFilePath(folderPath: string, fileName: string): Promise<string> {
    const basePath = folderPath ? `${folderPath}/${fileName}` : fileName;
    const existing = this.app.vault.getAbstractFileByPath(basePath);
    if (!existing) {
      return basePath;
    }

    const extIndex = fileName.lastIndexOf(".");
    const name = extIndex > 0 ? fileName.slice(0, extIndex) : fileName;
    const ext = extIndex > 0 ? fileName.slice(extIndex) : "";

    let counter = 2;
    while (true) {
      const candidateName = `${name} (${counter})${ext}`;
      const candidatePath = folderPath ? `${folderPath}/${candidateName}` : candidateName;
      if (!this.app.vault.getAbstractFileByPath(candidatePath)) {
        return candidatePath;
      }
      counter += 1;
    }
  }

  async fetchVocabulary(payload: {
    level: string;
    domain: string;
    count: number;
    avoid: string[];
  }): Promise<string | null> {
    // 根据请求数量调整提示词，大数量请求使用更简洁的格式
    const isLargeRequest = payload.count > 50;
    const systemPrompt = isLargeRequest
      ? "Generate Japanese vocabulary as JSON array. Each item: {word, reading, meaning, example}. ONLY reply with JSON array, no markdown or text."
      : "You generate Japanese vocabulary lists. Reply ONLY with a JSON array. " +
        "Each item must include: word, reading, meaning, example. " +
        "Avoid any words listed in the 'avoid' array.";

    const userPrompt = JSON.stringify(payload);

    try {
      console.log("[API] Sending request to:", this.settings.apiBaseUrl.trim());
      console.log("[API] Model:", this.settings.model.trim());
      console.log("[API] Payload count:", payload.count, "avoid words:", payload.avoid.length);

      const res = await fetch(this.settings.apiBaseUrl.trim(), {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${this.settings.apiKey.trim()}`
        },
        body: JSON.stringify({
          model: this.settings.model.trim(),
          messages: [
            { role: "system", content: systemPrompt },
            { role: "user", content: userPrompt }
          ]
        })
      });

      console.log("[API] Response status:", res.status, res.statusText);

      if (!res.ok) {
        const errorText = await res.text();
        console.error("[API] Error response:", errorText);
        new Notice(`API request failed: ${res.status} ${res.statusText}`);
        return null;
      }

      const data = await res.json();
      console.log("[API] Response parsed, checking for content...");
      console.log("[API] Response structure - choices:", Array.isArray(data?.choices) ? data.choices.length : "not array");

      if (!data?.choices || !Array.isArray(data.choices) || data.choices.length === 0) {
        console.error("[API] Invalid response structure. Full response:", JSON.stringify(data).slice(0, 800));
        new Notice("API returned invalid response format.");
        return null;
      }

      const firstChoice = data.choices[0];
      const content =
        firstChoice?.message?.content ??
        firstChoice?.text ??
        "";

      if (!content || content.trim().length === 0) {
        console.error("[API] No content in response. Full response:", JSON.stringify(data).slice(0, 800));
        console.error("[API] First choice object:", JSON.stringify(firstChoice).slice(0, 500));
        new Notice("API response was empty.");
        return null;
      }

      console.log("[API] Got content, length:", content.length);
      return content;
    } catch (err) {
      console.error("[API] Fetch error:", err);
      new Notice("Failed to call DeepSeek API. See console for details.");
      return null;
    }
  }
}

class DailyJpVocabSettingTab extends PluginSettingTab {
  plugin: DailyJpVocabPlugin;

  constructor(app: App, plugin: DailyJpVocabPlugin) {
    super(app, plugin);
    this.plugin = plugin;
  }

  display(): void {
    const { containerEl } = this;
    containerEl.empty();

    new Setting(containerEl)
      .setName("DeepSeek API key")
      .setDesc("Stored locally in Obsidian. Required to generate words.")
      .addText((text) =>
        text
          .setPlaceholder("sk-...")
          .setValue(this.plugin.settings.apiKey)
          .onChange(async (value) => {
            this.plugin.settings.apiKey = value.trim();
            await this.plugin.savePluginData();
          })
      );

    new Setting(containerEl)
      .setName("API base URL")
      .setDesc("DeepSeek-compatible Chat Completions endpoint.")
      .addText((text) =>
        text
          .setPlaceholder("https://api.deepseek.com/v1/chat/completions")
          .setValue(this.plugin.settings.apiBaseUrl)
          .onChange(async (value) => {
            this.plugin.settings.apiBaseUrl = value.trim();
            await this.plugin.savePluginData();
          })
      );

    new Setting(containerEl)
      .setName("Model")
      .setDesc("Model name for the API.")
      .addText((text) =>
        text
          .setPlaceholder("deepseek-chat")
          .setValue(this.plugin.settings.model)
          .onChange(async (value) => {
            this.plugin.settings.model = value.trim();
            await this.plugin.savePluginData();
          })
      );

    new Setting(containerEl)
      .setName("JLPT level")
      .setDesc("Example: N5, N4, N3, N2, N1.")
      .addText((text) =>
        text
          .setPlaceholder("N5")
          .setValue(this.plugin.settings.level)
          .onChange(async (value) => {
            this.plugin.settings.level = value.trim();
            await this.plugin.savePluginData();
          })
      );

    new Setting(containerEl)
      .setName("Domain")
      .setDesc("Example: travel, business, daily life.")
      .addText((text) =>
        text
          .setPlaceholder("general")
          .setValue(this.plugin.settings.domain)
          .onChange(async (value) => {
            this.plugin.settings.domain = value.trim();
            await this.plugin.savePluginData();
          })
      );

    new Setting(containerEl)
      .setName("Word count")
      .setDesc("How many words to generate each time.")
      .addText((text) =>
        text
          .setPlaceholder("10")
          .setValue(String(this.plugin.settings.count))
          .onChange(async (value) => {
            const parsed = Number(value);
            this.plugin.settings.count = Number.isFinite(parsed) ? parsed : 10;
            await this.plugin.savePluginData();
          })
      );

    new Setting(containerEl)
      .setName("Output folder")
      .setDesc("Folder to place generated notes. Leave blank for vault root.")
      .addText((text) =>
        text
          .setPlaceholder("Daily JP Vocab")
          .setValue(this.plugin.settings.outputFolder)
          .onChange(async (value) => {
            this.plugin.settings.outputFolder = value.trim();
            await this.plugin.savePluginData();
          })
      );

    containerEl.createEl("h3", { text: "Neon Database (Optional)" });

    new Setting(containerEl)
      .setName("Neon Database URL")
      .setDesc("PostgreSQL connection string for deduplication. Leave blank to use local storage only.")
      .addText((text) =>
        text
          .setPlaceholder("postgresql://user:password@host/dbname")
          .setValue(this.plugin.settings.neonDatabaseUrl)
          .onChange(async (value) => {
            this.plugin.settings.neonDatabaseUrl = value.trim();
            this.plugin.neonTableReady = false;
            await this.plugin.savePluginData();
          })
      );
  }
}

function normalizeWord(word: string): string {
  return word.trim().toLowerCase();
}

function sanitizeFileName(input: string): string {
  return input.replace(/[\\/#?%*:|"<>]/g, "-").replace(/\s+/g, " ").trim();
}

function buildNoteContent(params: {
  date: string;
  level: string;
  domain: string;
  count: number;
  items: VocabItem[];
}): string {
  const lines: string[] = [];
  lines.push("---");
  lines.push(`date: ${params.date}`);
  lines.push(`level: ${params.level}`);
  lines.push(`domain: ${params.domain}`);
  lines.push(`count: ${params.count}`);
  lines.push("---");
  lines.push("");
  lines.push(`# Daily Japanese Vocabulary (${params.date})`);
  lines.push("");
  lines.push("| Word | Reading | Meaning | Example |");
  lines.push("| --- | --- | --- | --- |");

  for (const item of params.items) {
    lines.push(
      `| ${escapeTable(item.word)} | ${escapeTable(item.reading)} | ${escapeTable(
        item.meaning
      )} | ${escapeTable(item.example)} |`
    );
  }

  lines.push("");
  return lines.join("\n");
}

function escapeTable(value: string): string {
  return value.replace(/\|/g, "\\|").replace(/\n/g, " ").trim();
}

function parseVocabItems(raw: string): VocabItem[] {
  const parsed = extractJsonArray(raw);
  if (!parsed) {
    console.log("[Parse] extractJsonArray returned null, input length:", raw.length);
    console.log("[Parse] First 200 chars of input:", raw.slice(0, 200));
    return [];
  }

  console.log("[Parse] Extracted JSON array with", parsed.length, "items");

  const items: VocabItem[] = [];
  let validCount = 0;
  let invalidCount = 0;

  for (const item of parsed) {
    if (
      item &&
      typeof item.word === "string" &&
      typeof item.reading === "string" &&
      typeof item.meaning === "string" &&
      typeof item.example === "string"
    ) {
      items.push({
        word: item.word.trim(),
        reading: item.reading.trim(),
        meaning: item.meaning.trim(),
        example: item.example.trim()
      });
      validCount++;
    } else {
      invalidCount++;
      console.log("[Parse] Item validation failed:", item);
    }
  }

  console.log("[Parse] Validation complete - valid:", validCount, "invalid:", invalidCount);
  return items;
}

function extractJsonArray(raw: string): unknown[] | null {
  console.log("[Extract] Attempting to extract JSON array from input, length:", raw.length);

  const direct = tryParse(raw);
  if (Array.isArray(direct)) {
    console.log("[Extract] Direct parse succeeded");
    return direct;
  }

  console.log("[Extract] Direct parse failed, trying regex...");
  const match = raw.match(/\[[\s\S]*\]/);
  if (match) {
    console.log("[Extract] Regex found match, length:", match[0].length);
    const extracted = tryParse(match[0]);
    if (Array.isArray(extracted)) {
      console.log("[Extract] Regex extraction succeeded");
      return extracted;
    }
  }

  console.log("[Extract] Both methods failed");
  console.log("[Extract] First 300 chars of input:", raw.slice(0, 300));
  return null;
}

function tryParse(input: string): unknown | null {
  try {
    return JSON.parse(input);
  } catch {
    return null;
  }
}
