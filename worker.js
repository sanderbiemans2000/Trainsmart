const BASE = "https://api.prod.whoop.com";
const CALLBACK =
  "https://trainsmart.m26kv42gjn.workers.dev/callback";

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    const reply = (message, status = 200) =>
      new Response(message, {
        status,
        headers: {
          "Content-Type": "text/plain; charset=utf-8",
          "Cache-Control": "no-store",
          "Referrer-Policy": "no-referrer",
          "Set-Cookie": "__Host-whoop_state=; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=0"
        }
      });

    if (url.pathname === "/login") {
      if (!env.WHOOP_CLIENT_ID || !env.WHOOP_CLIENT_SECRET) {
        return reply("WHOOP instellingen ontbreken", 500);
      }

      const state = Array.from(
        crypto.getRandomValues(new Uint8Array(6)),
        b => String.fromCharCode(b)
      ).join("");
      const nonce = btoa(state)
        .replace(/\+/g, "-")
        .replace(/\//g, "_");

      const auth = new URL(BASE + "/oauth/oauth2/auth");

      auth.search = new URLSearchParams({
        response_type: "code",
        client_id: env.WHOOP_CLIENT_ID,
        redirect_uri: CALLBACK,
        scope: "read:recovery read:sleep read:cycles read:workout",
        state: nonce
      }).toString();

      return new Response(null, {
        status: 302,
        headers: {
          Location: auth.toString(),
          "Cache-Control": "no-store",
          "Set-Cookie": `__Host-whoop_state=${nonce}; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=600`
        }
      });
    }

    if (url.pathname === "/callback") {
      const code = url.searchParams.get("code");
      const state = url.searchParams.get("state");

      const saved = (request.headers.get("Cookie") || "")
        .split(";")
        .map(c => c.trim())
        .find(c => c.startsWith("__Host-whoop_state="))
        ?.split("=")[1];

      if (!code || !state || !saved || state !== saved) {
        return reply("WHOOP login ongeldig. Start opnieuw via /login.", 400);
      }

      try {
        const response = await fetch(
          BASE + "/oauth/oauth2/token",
          {
            method: "POST",
            headers: {
              "Content-Type": "application/x-www-form-urlencoded"
            },
            body: new URLSearchParams({
              grant_type: "authorization_code",
              code,
              client_id: env.WHOOP_CLIENT_ID,
              client_secret: env.WHOOP_CLIENT_SECRET,
              redirect_uri: CALLBACK
            })
          }
        );

        if (!response.ok) {
          return reply("WHOOP token fout: " + response.status, 502);
        }

        const tokens = await response.json();

        if (!tokens.access_token) {
          return reply("Geen toegangstoken ontvangen", 502);
        }

        const recovery = await fetch(
          BASE + "/developer/v2/recovery?limit=1",
          {
            headers: {
              Authorization: "Bearer " + tokens.access_token
            }
          }
        );

        if (!recovery.ok) {
          return reply("WHOOP verbonden, maar data ophalen mislukt: " + recovery.status, 502);
        }

        return reply("TrainSmart succesvol verbonden met WHOOP! Recovery API werkt.");

      } catch {
        return reply("Verbinding met WHOOP mislukt. Probeer opnieuw.", 502);
      }
    }

    if (env.ASSETS) {
      return env.ASSETS.fetch(request);
    }

    return Response.redirect(
      "https://sanderbiemans2000.github.io/Trainsmart/",
      302
    );
  }
};


