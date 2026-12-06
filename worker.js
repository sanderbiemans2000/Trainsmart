const BASE = "https://api.prod.whoop.com";
const CALLBACK = "https://trainsmart.m26kv42gjn.workers.dev/callback";
const USER = "personal";
const enc = new TextEncoder();
const dec = new TextDecoder();

const b64 = b => btoa(String.fromCharCode(...new Uint8Array(b)));
const unb64 = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));
const random = () => b64(crypto.getRandomValues(new Uint8Array(24)))
  .replace(/\+/g, "-").replace(/\//g, "_").replace(/=/g, "");

async function hash(value) {
  return new Uint8Array(await crypto.subtle.digest("SHA-256", enc.encode(value)));
}

async function encryptionKey(env) {
  return crypto.subtle.importKey(
    "raw", await hash(env.TOKEN_ENCRYPTION_KEY),
    "AES-GCM", false, ["encrypt", "decrypt"]
  );
}

async function encrypt(value, env) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const data = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv },
    await encryptionKey(env),
    enc.encode(value)
  );
  return b64(iv) + "." + b64(data);
}

async function decrypt(value, env) {
  const [iv, data] = value.split(".");
  return dec.decode(await crypto.subtle.decrypt(
    { name: "AES-GCM", iv: unb64(iv) },
    await encryptionKey(env), unb64(data)
  ));
}

async function signature(value, env) {
  const key = await crypto.subtle.importKey(
    "raw", enc.encode(env.TRAINSMART_ACCESS_KEY),
    { name: "HMAC", hash: "SHA-256" },
    false, ["sign"]
  );
  return b64(await crypto.subtle.sign("HMAC", key, enc.encode(value)));
}

function equal(a, b) {
  if (!a || !b || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

function cookie(request, name) {
  const item = (request.headers.get("Cookie") || "")
    .split(";").map(s => s.trim())
    .find(s => s.startsWith(name + "="));
  return item ? item.slice(name.length + 1) : "";
}

async function authorized(request, env) {
  const session = cookie(request, "__Host-trainsmart");
  const [expires, sig] = session.split(".");
  return Number(expires) > Date.now() &&
    equal(sig, await signature(expires, env));
}

function reply(message, status = 200, headers = {}) {
  return new Response(message, {
    status,
    headers: {
      "Content-Type": "text/plain; charset=utf-8",
      "Cache-Control": "no-store",
      "Referrer-Policy": "no-referrer",
      "X-Content-Type-Options": "nosniff",
      ...headers
    }
  });
}

function json(data, status = 200) {
  return reply(JSON.stringify(data), status, {
    "Content-Type": "application/json; charset=utf-8"
  });
}

async function tokenRequest(params, env) {
  const res = await fetch(BASE + "/oauth/oauth2/token", {
    method: "POST",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded"
    },
    body: new URLSearchParams({
      ...params,
      client_id: env.WHOOP_CLIENT_ID,
      client_secret: env.WHOOP_CLIENT_SECRET
    })
  });

  if (!res.ok) {
    throw new Error("WHOOP token request failed");
  }

  return res.json();
}

async function saveTokens(tokens, env, oldRefresh) {
  const refresh = tokens.refresh_token || oldRefresh;

  if (!tokens.access_token || !refresh ||
      !(Number(tokens.expires_in) > 0)) {
    throw new Error("Tokens ontbreken");
  }

  await env.WHOOP_DB.prepare(`
    INSERT INTO whoop_tokens
    (user_id, access_token, refresh_token, expires_at, updated_at)
    VALUES (?, ?, ?, ?, ?)
    ON CONFLICT(user_id) DO UPDATE SET
    access_token = excluded.access_token,
    refresh_token = excluded.refresh_token,
    expires_at = excluded.expires_at,
    updated_at = excluded.updated_at
  `).bind(
    USER,
    await encrypt(tokens.access_token, env),
    await encrypt(refresh, env),
    Date.now() + Number(tokens.expires_in) * 1000,
    Date.now()
  ).run();
}

async function accessToken(env) {
  const row = await env.WHOOP_DB.prepare(
    "SELECT * FROM whoop_tokens WHERE user_id = ?"
  ).bind(USER).first();

  if (!row) return null;

  if (row.expires_at > Date.now() + 60000) {
    return decrypt(row.access_token, env);
  }

  const refresh = await decrypt(row.refresh_token, env);

  const tokens = await tokenRequest({
    grant_type: "refresh_token",
    refresh_token: refresh,
    scope: "offline"
  }, env);

  await saveTokens(tokens, env, refresh);

  return tokens.access_token;
}

async function whoop(path, token) {
  const res = await fetch(BASE + path, {
    headers: {
      Authorization: "Bearer " + token
    }
  });

  if (!res.ok) {
    throw new Error("WHOOP API request failed");
  }

  return res.json();
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const path = url.pathname;

    if (!env.WHOOP_DB ||
        !env.TOKEN_ENCRYPTION_KEY ||
        !env.TRAINSMART_ACCESS_KEY ||
        !env.WHOOP_CLIENT_ID ||
        !env.WHOOP_CLIENT_SECRET) {
      return reply("TrainSmart instellingen ontbreken", 500);
    }

    try {
      if (path === "/unlock") {
        if (request.method === "GET") {
          return reply(`<!doctype html>
<html lang="nl">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>TrainSmart toegang</title>
<style>
*{box-sizing:border-box}
body{
  background:#101512;
  color:#f4f7f4;
  font:18px system-ui;
  padding:25px;
  max-width:620px;
  margin:auto
}
h1{font-size:36px}
input{
  width:100%;
  padding:16px;
  font-size:18px;
  border-radius:12px;
  border:1px solid #455449;
  background:#1b241e;
  color:white
}
button{
  width:100%;
  margin-top:15px;
  padding:16px;
  border:0;
  border-radius:12px;
  background:#a6f06a;
  color:#101512;
  font-size:18px;
  font-weight:bold
}
</style>
<body>
<h1>TrainSmart</h1>
<p>Voer je persoonlijke toegangssleutel in.</p>
<form method="POST" action="/unlock">
<input type="password" name="key" required
placeholder="Toegangssleutel"
autocomplete="current-password">
<button type="submit">Inloggen</button>
</form>
</body>
</html>`, 200, {
            "Content-Type": "text/html; charset=utf-8"
          });
        }

        if (request.method !== "POST") {
          return reply("Niet toegestaan", 405);
        }

        const origin = request.headers.get("Origin");

        if (origin && origin !== url.origin) {
          return reply("Ongeldig verzoek", 403);
        }

        const form = await request.formData();
        const key = String(form.get("key") || "");

        if (!equal(
          b64(await hash(key)),
          b64(await hash(env.TRAINSMART_ACCESS_KEY))
        )) {
          return reply("Onjuiste toegangssleutel", 403);
        }

        const expires = String(Date.now() + 86400000 * 7);
        const session = expires + "." + await signature(expires, env);

        return reply("", 303, {
          Location: "/login",
          "Set-Cookie": `__Host-trainsmart=${session}; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=604800`
        });
      }

      if (path === "/login") {
        if (!await authorized(request, env)) {
          return reply("", 302, {
            Location: "/unlock"
          });
        }

        const nonce = random();
        const auth = new URL(BASE + "/oauth/oauth2/auth");

        auth.search = new URLSearchParams({
          response_type: "code",
          client_id: env.WHOOP_CLIENT_ID,
          redirect_uri: CALLBACK,
          scope: "offline read:recovery read:sleep read:cycles read:workout",
          state: nonce
        }).toString();

        return reply("", 302, {
          Location: auth.toString(),
          "Set-Cookie": `__Host-whoop_state=${nonce}; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=600`
        });
      }

      if (path === "/callback") {
        if (!await authorized(request, env)) {
          return reply("Geen toegang. Start opnieuw via /unlock.", 403);
        }

        const code = url.searchParams.get("code");
        const state = url.searchParams.get("state");
        const saved = cookie(request, "__Host-whoop_state");

        if (!code || !equal(state, saved)) {
          return reply("Ongeldige WHOOP login", 400);
        }

        const tokens = await tokenRequest({
          grant_type: "authorization_code",
          code,
          redirect_uri: CALLBACK
        }, env);

        await saveTokens(tokens, env);

        return reply(
          "TrainSmart succesvol verbonden met WHOOP! Tokens versleuteld opgeslagen.",
          200,
          {
            "Set-Cookie": "__Host-whoop_state=; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=0"
          }
        );
      }

      if (path === "/api/whoop") {
        if (!await authorized(request, env)) {
          return json({ error: "Geen toegang" }, 401);
        }

        if (request.method !== "GET") {
          return json({ error: "Niet toegestaan" }, 405);
        }

        const token = await accessToken(env);

        if (!token) {
          return json({
            error: "WHOOP nog niet verbonden"
          }, 409);
        }

        const [recovery, sleep] = await Promise.all([
          whoop("/developer/v2/recovery?limit=1", token),
          whoop("/developer/v2/activity/sleep?limit=1", token)
        ]);

        const r = recovery.records?.[0];
        const s = sleep.records?.[0];

        return json({
          connected: true,
          recovery: r?.score?.recovery_score ?? null,
          hrv: r?.score?.hrv_rmssd_milli ?? null,
          restingHeartRate: r?.score?.resting_heart_rate ?? null,
          sleep: s?.score?.sleep_performance_percentage ?? null,
          recoveryUpdatedAt: r?.updated_at ?? null,
          sleepUpdatedAt: s?.updated_at ?? null
        });
      }

      if (path.startsWith("/api/")) {
        return json({
          error: "Onbekende route"
        }, 404);
      }

      if (env.ASSETS) {
        return env.ASSETS.fetch(request);
      }

      return Response.redirect(
        "https://sanderbiemans2000.github.io/Trainsmart/",
        302
      );

    } catch {
      return reply(
        "TrainSmart: verbinding of opslag mislukt. Controleer de instellingen of verbind WHOOP opnieuw.",
        502
      );
    }
  }
};
