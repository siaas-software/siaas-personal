// Fixed public connection formats from Settings. The isolated renderer only
// receives a boolean, never the existing contents of the system clipboard.
const formats = [
  /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/,
  /^[A-Za-z0-9_-]{43}$/,
  /^(?:[A-F0-9]{2}:){31}[A-F0-9]{2}$/,
  /^https:\/\/127\.0\.0\.1:[1-9]\d{3,4}\/mcp$/,
  /^http:\/\/127\.0\.0\.1:[1-9]\d{3,4}\/siaas\/return$/,
];
function copyConnection(clipboard, value) {
  if (typeof value !== "string" || !formats.some((f) => f.test(value)))
    return false;
  try {
    clipboard.writeText(value);
    return clipboard.readText() === value;
  } catch {
    return false;
  }
}
module.exports = { copyConnection };
