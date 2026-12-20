import express from "express";
import { fileURLToPath } from "node:url";

const app = express();
app.use(express.json({ limit: "5mb" }));

const PORT = process.env.PORT || 3000;
const OLLAMA_URL = "http://localhost:11434/api/chat";
const OLLAMA_MODEL = "llama3.2";

// Split long text into overlapping chunks
function chunkText(text, chunkSize) {
  const words = text.split(/\s+/).filter(Boolean);
  const chunks = [];
  const step = Math.max(1, Math.floor(chunkSize * 0.7));
  for (let i = 0; i < words.length; i += step) {
    const piece = words.slice(i, i + chunkSize).join(" ");
    if (piece.length > 30) chunks.push(piece);
    if (i + chunkSize >= words.length) break;
  }
  return chunks;
}

// Pick top chunks by keyword overlap with the question
function findRelevantChunks(text, question) {
  const chunks = chunkText(text, 180);
  const qWords = question
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .split(/\s+/)
    .filter(function (w) { return w.length > 2; });

  const scored = chunks.map(function (chunk, idx) {
    const lower = chunk.toLowerCase();
    let score = 0;
    for (const w of qWords) {
      if (lower.includes(w)) score += 1;
    }
    return { idx, chunk, score };
  });

  scored.sort(function (a, b) { return b.score - a.score; });
  return scored.slice(0, 3).map(function (s) { return s.chunk; });
}

// Ask local Ollama using ONLY the context
async function askOllama(question, context) {
  const prompt =
    "Answer the question using ONLY the context below. " +
    "If the answer is not in the context, say 'Not found in the document.' " +
    "Be concise and clear.\n\n" +
    "CONTEXT:\n" + context + "\n\n" +
    "QUESTION: " + question;

  const controller = new AbortController();
  const timeout = setTimeout(function () { controller.abort(); }, 30000);

  try {
    const resp = await fetch(OLLAMA_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        model: OLLAMA_MODEL,
        messages: [{ role: "user", content: prompt }],
        stream: false
      }),
      signal: controller.signal
    });
    clearTimeout(timeout);
    if (!resp.ok) return null;
    const data = await resp.json();
    return data.message.content.trim();
  } catch (err) {
    clearTimeout(timeout);
    return null;
  }
}

// Demo fallback so the live Render link always works without Ollama
function demoAnswer(question, text) {
  const sentences = text
    .replace(/\s+/g, " ")
    .split(/(?<=[.!?])\s+/)
    .filter(function (s) { return s.length > 25; });

  const qWords = question.toLowerCase().split(/\s+/).filter(function (w) { return w.length > 2; });
  let best = "No matching sentence found in the document.";
  let bestScore = 0;

  for (const s of sentences) {
    const low = s.toLowerCase();
    let score = 0;
    for (const w of qWords) if (low.includes(w)) score += 1;
    if (score > bestScore) {
      bestScore = score;
      best = s;
    }
  }
  return "(Demo mode) Best matching line: " + best;
}

app.post("/api/ask", async function (req, res) {
  const text = (req.body.text || "").toString();
  const question = (req.body.question || "").toString().trim();

  if (text.length < 20) {
    res.status(400).json({ error: "Please provide a longer document (at least 20 characters)." });
    return;
  }
  if (!question) {
    res.status(400).json({ error: "Please enter a question." });
    return;
  }

  const topChunks = findRelevantChunks(text, question);
  const context = topChunks.join("\n---\n");

  const aiAnswer = await askOllama(question, context);

  if (aiAnswer) {
    res.json({
      source: "ollama",
      answer: aiAnswer,
      snippet: topChunks[0] || ""
    });
  } else {
    res.json({
      source: "demo-fallback",
      answer: demoAnswer(question, text),
      snippet: topChunks[0] || ""
    });
  }
});

app.get("/", function (req, res) {
  res.sendFile(fileURLToPath(new URL("./public/index.html", import.meta.url)));
});

app.listen(PORT, function () {
  console.log("Local Doc Q&A running at http://localhost:" + PORT);
});