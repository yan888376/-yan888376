/**
 * Minimal test - elderly WeChat publisher Edge Function
 */

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type",
};

export function onRequestOptions() {
  return new Response(null, { status: 204, headers: CORS });
}

export async function onRequestGet(context) {
  const url = new URL(context.request.url);
  if (url.pathname === "/api/health") {
    return new Response(JSON.stringify({ status: "ok", v: 2 }), {
      headers: { ...CORS, "Content-Type": "application/json" },
    });
  }
  return new Response(JSON.stringify({ error: "not found" }), {
    status: 404,
    headers: { ...CORS, "Content-Type": "application/json" },
  });
}

export async function onRequestPost(context) {
  const url = new URL(context.request.url);
  let body = {};
  try {
    body = await context.request.json();
  } catch (_) {}

  if (url.pathname === "/api/generate") {
    return new Response(
      JSON.stringify({
        title: "Edge Function Works",
        content: "<p>test</p>",
        digest: "test",
        title_options: [],
        score: 0,
        weakness: "",
        image_keyword: "test",
        img1_keyword: "test",
        img2_keyword: "test",
      }),
      { headers: { ...CORS, "Content-Type": "application/json" } },
    );
  }

  return new Response(JSON.stringify({ error: "not found" }), {
    status: 404,
    headers: { ...CORS, "Content-Type": "application/json" },
  });
}
