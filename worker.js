export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (url.pathname === "/callback") {
      return new Response("TrainSmart WHOOP backend actief");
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
