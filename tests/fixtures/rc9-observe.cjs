// Passive transport diagnostics. Never record header values, bodies or tokens.
const channel = require("node:diagnostics_channel");
function observe(method, path, headers, status) {
  if (path !== "/mcp" || method !== "POST") return;
  const text = Array.isArray(headers) ? headers.join(": ") : String(headers);
  console.log(
    "MCP_OBSERVED",
    JSON.stringify({
      status,
      scheme: /authorization:\s*Bearer /i.test(text)
        ? "Bearer"
        : /authorization:\s*DPoP /i.test(text)
          ? "DPoP"
          : "other",
      proof: /\bdpop:\s/i.test(text),
      methodHeader: /mcp-method:/i.test(text),
    }),
  );
}
channel.subscribe("http.client.response.finish", ({ request, response }) =>
  observe(request.method, request.path, request._header, response.statusCode),
);
channel.subscribe("undici:request:headers", ({ request, response }) =>
  observe(request.method, request.path, request.headers, response.statusCode),
);
