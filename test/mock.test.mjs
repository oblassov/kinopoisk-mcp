// Offline test: runs the bundled Worker against a mocked Kinopoisk API. No real key or network.
// Run with: npm test   (builds dist/ first)
import assert from "node:assert/strict";
import { createHandler } from "../dist/index.js";

const SECRET = "test-secret-0123456789-abcdefgh";
const env = { KINOPOISK_API_KEY: "fake-key-for-tests", MCP_PATH_SECRET: SECRET };

const seen = [];
const mockFetch = async (url, init) => {
  seen.push({ url, key: init?.headers?.["X-API-KEY"] });
  const u = new URL(url);
  const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
  if (u.pathname === "/api/v2.1/films/search-by-keyword") {
    return json({
      keyword: u.searchParams.get("keyword"), pagesCount: 1, searchFilmsCountResult: 1,
      films: [{ filmId: 41519, nameRu: "Брат", nameEn: null, type: "FILM", year: "1997", genres: [{ genre: "драма" }], countries: [{ country: "Россия" }], rating: "8.3" }],
    });
  }
  if (u.pathname === "/api/v2.2/films" && u.searchParams.get("imdbId")) {
    return json({ total: 1, totalPages: 1, items: [{ kinopoiskId: 258687, imdbId: "tt0816692", nameRu: "Интерстеллар", nameOriginal: "Interstellar", year: 2014, type: "FILM", genres: [{ genre: "фантастика" }], countries: [{ country: "США" }], ratingKinopoisk: 8.6, ratingImdb: 8.7 }] });
  }
  if (u.pathname === "/api/v2.2/films") {
    return json({ total: 1, totalPages: 1, items: [{ kinopoiskId: 41520, nameRu: "Брат 2", year: 2000, type: "FILM", ratingKinopoisk: 8.2 }] });
  }
  if (u.pathname === "/api/v2.2/films/41519") {
    return json({ kinopoiskId: 41519, imdbId: "tt0118767", nameRu: "Брат", nameOriginal: "Brat", year: 1997, filmLength: 100, ratingKinopoisk: 8.3, ratingKinopoiskVoteCount: 700000, ratingImdb: 7.8, ratingImdbVoteCount: 30000, ratingAgeLimits: "age16", slogan: "Кто брат, тот и прав", shortDescription: "Демобилизованный Данила...", description: "Long text", genres: [{ genre: "драма" }], countries: [{ country: "Россия" }], webUrl: "https://www.kinopoisk.ru/film/41519/", type: "FILM" });
  }
  if (u.pathname === "/api/v2.2/films/999") return json({}, 404);
  if (u.pathname === "/api/v2.2/films/402") return json({}, 402);
  return json({}, 500);
};

const handle = createHandler(mockFetch);
let rpcId = 0;
async function rpc(path, method, params, headers = {}) {
  const res = await handle(new Request(`https://example.workers.dev${path}`, {
    method: "POST",
    headers: { "content-type": "application/json", accept: "application/json, text/event-stream", "mcp-protocol-version": "2025-06-18", ...headers },
    body: JSON.stringify({ jsonrpc: "2.0", id: ++rpcId, method, params }),
  }), env);
  return res;
}
const call = async (name, args) => {
  const res = await rpc(`/mcp/${SECRET}`, "tools/call", { name, arguments: args });
  assert.equal(res.status, 200);
  const body = await res.json();
  return body.result;
};
const parse = (result) => JSON.parse(result.content[0].text);

let passed = 0;
async function test(name, fn) { await fn(); passed++; console.log(`ok - ${name}`); }

await test("health check is open", async () => {
  const res = await handle(new Request("https://x.dev/health"), env);
  assert.equal(res.status, 200);
});
await test("wrong secret is 404", async () => {
  const res = await rpc("/mcp/wrong-secret-wrong-secret-xx", "tools/list", {});
  assert.equal(res.status, 404);
});
await test("missing secret is 404", async () => {
  assert.equal((await rpc("/mcp", "tools/list", {})).status, 404);
});
await test("bearer header works on /mcp", async () => {
  const res = await rpc("/mcp", "tools/list", {}, { authorization: `Bearer ${SECRET}` });
  assert.equal(res.status, 200);
});
await test("short or unset MCP_PATH_SECRET fails closed", async () => {
  const res = await handle(new Request(`https://x.dev/mcp/short`, { method: "POST" }), { ...env, MCP_PATH_SECRET: "short" });
  assert.equal(res.status, 503);
});
await test("initialize", async () => {
  const res = await rpc(`/mcp/${SECRET}`, "initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "test", version: "0" } });
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.result.serverInfo.name, "kinopoisk");
});
await test("tools/list has the three tools", async () => {
  const res = await rpc(`/mcp/${SECRET}`, "tools/list", {});
  const names = (await res.json()).result.tools.map((t) => t.name).sort();
  assert.deepEqual(names, ["find_by_imdb_id", "get_film", "search_films"]);
});
await test("search_films by keyword", async () => {
  const r = parse(await call("search_films", { query: "Брат" }));
  assert.equal(r.films[0].kinopoisk_id, 41519);
  assert.equal(r.films[0].year, 1997);
  assert.equal(r.films[0].rating_kinopoisk, 8.3);
  assert.ok(seen.at(-1).url.includes("search-by-keyword"));
  assert.equal(seen.at(-1).key, "fake-key-for-tests");
});
await test("search_films with year filter uses v2.2", async () => {
  const r = parse(await call("search_films", { query: "Брат", year_from: 2000, year_to: 2000 }));
  assert.equal(r.films[0].kinopoisk_id, 41520);
  assert.ok(seen.at(-1).url.includes("yearFrom=2000"));
});
await test("get_film", async () => {
  const f = parse(await call("get_film", { kinopoisk_id: 41519 }));
  assert.equal(f.title_ru, "Брат");
  assert.equal(f.imdb_url, "https://www.imdb.com/title/tt0118767/");
  assert.equal(f.age_limit, "16");
  assert.equal(f.length_minutes, 100);
});
await test("find_by_imdb_id", async () => {
  const r = parse(await call("find_by_imdb_id", { imdb_id: "tt0816692" }));
  assert.equal(r.films[0].kinopoisk_id, 258687);
});
await test("404 and quota errors come back as tool errors", async () => {
  const a = await call("get_film", { kinopoisk_id: 999 });
  assert.equal(a.isError, true);
  assert.match(a.content[0].text, /404/);
  const b = await call("get_film", { kinopoisk_id: 402 });
  assert.match(b.content[0].text, /limit/);
});
await test("bad input is rejected", async () => {
  const r = await call("find_by_imdb_id", { imdb_id: "nope" });
  assert.equal(r.isError, true);
});
console.log(`\n${passed} tests passed`);
