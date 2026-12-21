import { test } from "node:test";
import assert from "node:assert/strict";
import { createApp } from "../server.mjs";

// Поднимает сервер на свободном порту и закрывает его после проверки.
async function withServer(run) {
  const server = createApp();
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const baseUrl = `http://127.0.0.1:${server.address().port}`;
  try {
    await run(baseUrl);
  } finally {
    server.closeIdleConnections?.();
    await new Promise((resolve) => server.close(resolve));
    server.closeAllConnections?.();
  }
}

// Строка отправляется как есть (битый JSON), объект — как JSON.
function post(baseUrl, body) {
  return fetch(`${baseUrl}/api/triage`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
}

test("пустой, нестроковый, отсутствующий text и битый JSON → 400 invalid_input", async () => {
  await withServer(async (baseUrl) => {
    const cases = [
      ["пустая строка", { text: "" }],
      ["одни пробелы", { text: "   " }],
      ["число", { text: 42 }],
      ["объект", { text: {} }],
      ["null", { text: null }],
      ["поле отсутствует", {}],
      ["битый JSON", "{oops"],
    ];
    for (const [label, body] of cases) {
      const reply = await post(baseUrl, body);
      assert.equal(reply.status, 400, label);
      assert.deepEqual(await reply.json(), { status: "invalid_input" }, label);
    }
  });
});

test("[timeout] → 200 manual_review", async () => {
  await withServer(async (baseUrl) => {
    const reply = await post(baseUrl, { text: "[timeout] когда будет доставка?" });
    assert.equal(reply.status, 200);
    assert.deepEqual(await reply.json(), { status: "manual_review", topic: null, draft: null });
  });
});

test("[error] → 200 manual_review", async () => {
  await withServer(async (baseUrl) => {
    const reply = await post(baseUrl, { text: "[error] расскажите про доставку" });
    assert.equal(reply.status, 200);
    assert.deepEqual(await reply.json(), { status: "manual_review", topic: null, draft: null });
  });
});

test("[bad-json] → 200 manual_review", async () => {
  await withServer(async (baseUrl) => {
    const reply = await post(baseUrl, { text: "[bad-json] вопрос про доставку" });
    assert.equal(reply.status, 200);
    assert.deepEqual(await reply.json(), { status: "manual_review", topic: null, draft: null });
  });
});

test("[bad-topic] → 200 manual_review", async () => {
  await withServer(async (baseUrl) => {
    const reply = await post(baseUrl, { text: "[bad-topic] хочу вернуть заказ" });
    assert.equal(reply.status, 200);
    assert.deepEqual(await reply.json(), { status: "manual_review", topic: null, draft: null });
  });
});

test("[empty-draft] → 200 manual_review", async () => {
  await withServer(async (baseUrl) => {
    const reply = await post(baseUrl, { text: "[empty-draft] вопрос про доставку" });
    assert.equal(reply.status, 200);
    assert.deepEqual(await reply.json(), { status: "manual_review", topic: null, draft: null });
  });
});

test("обычный текст → 200 ready с допустимой темой и непустым черновиком", async () => {
  await withServer(async (baseUrl) => {
    const texts = [
      "Когда будет доставка моего заказа?",
      "Какая стоимость тарифа?",
      "Просто вопрос",
    ];
    for (const text of texts) {
      const reply = await post(baseUrl, { text });
      assert.equal(reply.status, 200, text);
      const data = await reply.json();
      assert.equal(data.status, "ready", text);
      assert.ok(["delivery", "pricing", "other"].includes(data.topic), `тема для: ${text}`);
      assert.equal(typeof data.draft, "string", text);
      assert.ok(data.draft.trim().length > 0, `непустой черновик для: ${text}`);
    }
  });
});

test("GET / отдаёт страницу, неизвестный маршрут → 404", async () => {
  await withServer(async (baseUrl) => {
    const page = await fetch(baseUrl);
    assert.equal(page.status, 200);
    assert.match(page.headers.get("content-type") ?? "", /text\/html/);
    assert.match(await page.text(), /Входящие заявки/);

    const missing = await fetch(`${baseUrl}/nope`);
    assert.equal(missing.status, 404);
    assert.deepEqual(await missing.json(), { status: "not_found" });
  });
});
