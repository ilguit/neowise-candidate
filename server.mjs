import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";
import { classify } from "./mock-ai.mjs";

const html = await readFile(new URL("./index.html", import.meta.url));

const ALLOWED_TOPICS = new Set(["delivery", "pricing", "other"]);
const MODEL_TIMEOUT_MS = 300;

function json(response, status, body) {
  response.writeHead(status, { "Content-Type": "application/json; charset=utf-8" });
  response.end(JSON.stringify(body));
}

async function readBody(request) {
  const chunks = [];
  for await (const chunk of request) chunks.push(chunk);
  return Buffer.concat(chunks).toString("utf8");
}

// Возвращает непустую строку text или null, если ввод некорректен
// (битый/пустой JSON, отсутствующее, нестроковое или пустое поле text).
function parseText(raw) {
  let data;
  try {
    data = JSON.parse(raw);
  } catch {
    return null;
  }
  const { text } = data ?? {};
  if (typeof text !== "string" || text.trim() === "") return null;
  return text;
}

// Ответ модели пригоден, только если тема из белого списка и черновик непустой.
function isUsableReply(reply) {
  return (
    reply !== null &&
    typeof reply === "object" &&
    ALLOWED_TOPICS.has(reply.topic) &&
    typeof reply.draft === "string" &&
    reply.draft.trim() !== ""
  );
}

async function handleTriage(request, response) {
  const text = parseText(await readBody(request));
  if (text === null) return json(response, 400, { status: "invalid_input" });

  try {
    const reply = JSON.parse(
      await classify(text, { signal: AbortSignal.timeout(MODEL_TIMEOUT_MS) }),
    );
    if (isUsableReply(reply)) {
      return json(response, 200, {
        status: "ready",
        topic: reply.topic,
        draft: reply.draft.trim(),
      });
    }
  } catch {
    // Таймаут или отмена запроса, ошибка провайдера, ответ не JSON,
    // тема вне белого списка или пустой черновик — ручной разбор.
  }
  return json(response, 200, { status: "manual_review", topic: null, draft: null });
}

export function createApp() {
  return createServer(async (request, response) => {
    if (request.method === "GET" && request.url === "/") {
      response.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      response.end(html);
      return;
    }
    if (request.method !== "POST" || request.url !== "/api/triage") {
      return json(response, 404, { status: "not_found" });
    }
    try {
      await handleTriage(request, response);
    } catch (error) {
      // Неожиданный сбой (например, обрыв соединения при чтении тела) — не роняем процесс.
      console.error("triage request failed:", error);
      if (!response.headersSent) {
        json(response, 500, { status: "server_error" });
      } else {
        response.end();
      }
    }
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  createApp().listen(Number(process.env.PORT || 3000), "127.0.0.1");
}
