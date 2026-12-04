// Libérer la connexion PostgreSQL avant la fermeture du contexte navigateur.
async function closeTestSession({context, baseURL}) {
  const me = await context.request.get(baseURL + "/api/auth/me");
  if (!me.ok()) return;
  const session = await me.json();
  const closed = await context.request.post(baseURL + "/api/auth/logout", {
    headers:{Origin:baseURL, "X-Gemapi-CSRF":"1", "X-Gemapi-Context":session.context}
  });
  if (!closed.ok()) throw new Error("La session de recette n’a pas été fermée (" + closed.status() + ").");
}

module.exports = { closeTestSession };
