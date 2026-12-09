const encoder = new TextEncoder();

function toHex(bytes) {
  return [...bytes].map(value => value.toString(16).padStart(2, "0")).join("");
}

function toBase64Url(bytes) {
  let binary = "";
  for (const value of bytes) binary += String.fromCharCode(value);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

export function generateSessionToken() {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  return toBase64Url(bytes);
}

export async function sha256Hex(value) {
  if (typeof value !== "string") throw new TypeError("Valor inválido.");
  const digest = await crypto.subtle.digest("SHA-256", encoder.encode(value));
  return toHex(new Uint8Array(digest));
}

export async function hashSessionToken(token) {
  if (typeof token !== "string" || token.length < 32 || token.length > 128) {
    throw new TypeError("Token inválido.");
  }
  return sha256Hex(token);
}

export async function hashLoginAttemptKey(login, clientAddress) {
  if (typeof login !== "string" || typeof clientAddress !== "string") {
    throw new TypeError("Chave de tentativa inválida.");
  }
  return sha256Hex(`account|${login}|${clientAddress}`);
}

export async function hashIpAttemptKey(clientAddress) {
  if (typeof clientAddress !== "string") throw new TypeError("Chave de IP inválida.");
  return sha256Hex(`ip|${clientAddress}`);
}
