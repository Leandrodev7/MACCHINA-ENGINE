export class PasswordServiceError extends Error {
  constructor(code="password_service_unavailable") {
    super(code);
    this.name = "PasswordServiceError";
    this.code = code;
  }
}

async function invoke(env, payload) {
  const url = env.ARGON_FUNCTION_URL;
  const key = env.ARGON_FUNCTION_KEY;
  if (typeof url !== "string" || !url.startsWith("https://") ||
      typeof key !== "string" || key.length < 32) {
    throw new PasswordServiceError();
  }

  const fetcher = typeof env.ARGON_FETCH === "function" ? env.ARGON_FETCH : fetch;
  let response;
  try {
    response = await fetcher(url, {
      method: "POST",
      headers: {
        "Authorization": `Bearer ${key}`,
        "Content-Type": "application/json"
      },
      body: JSON.stringify(payload),
      redirect: "error",
      signal: AbortSignal.timeout(15000)
    });
  } catch {
    throw new PasswordServiceError();
  }
  if (!response.ok) throw new PasswordServiceError();
  try {
    return await response.json();
  } catch {
    throw new PasswordServiceError();
  }
}

export async function hashPasswordRemote(env, password) {
  if (typeof password !== "string" || password.length < 1 || password.length > 128) {
    throw new TypeError("Senha inválida.");
  }
  const result = await invoke(env, { operation: "hash", password });
  if (typeof result.hash !== "string" || !result.hash.startsWith("$argon2id$v=19$m=65536,t=3,p=4$")) {
    throw new PasswordServiceError();
  }
  return result.hash;
}

export async function verifyPasswordRemote(env, password, hash) {
  if (typeof password !== "string" || password.length < 1 || password.length > 128 ||
      typeof hash !== "string" || hash.length > 512) {
    return false;
  }
  const result = await invoke(env, { operation: "verify", password, hash });
  if (typeof result.valid !== "boolean") throw new PasswordServiceError();
  return result.valid;
}
