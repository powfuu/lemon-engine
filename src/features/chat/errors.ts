export interface Explained {
  title: string;
  detail: string;
  action?: { kind: "url"; label: string; url: string } | { kind: "settings"; label: string; url?: undefined };
}

const BILLING = "https://platform.openai.com/settings/organization/billing/overview";

/** Turns a raw API/runtime error into something a game developer can act on. */
export function explainError(raw: string): Explained {
  const t = raw.toLowerCase();
  if (t.includes("account is not active") || t.includes("billing details"))
    return {
      title: "Tu cuenta de OpenAI no tiene la facturación activa",
      detail: "La API de OpenAI se paga aparte de ChatGPT Plus. Añade un método de pago o saldo en tu cuenta de la plataforma y vuelve a intentarlo.",
      action: { kind: "url", label: "Abrir facturación de OpenAI", url: BILLING },
    };
  if (t.includes("insufficient_quota") || t.includes("exceeded your current quota"))
    return {
      title: "Te has quedado sin saldo en OpenAI",
      detail: "Recarga créditos o sube el límite de gasto de tu cuenta para seguir usando el asistente.",
      action: { kind: "url", label: "Abrir facturación de OpenAI", url: BILLING },
    };
  if (t.includes("incorrect api key") || t.includes("invalid api key") || t.includes("401") || t.includes("falta la api key"))
    return { title: "La API key de OpenAI no es válida", detail: "Revisa o pega de nuevo tu clave en Ajustes → Cuentas.", action: { kind: "settings", label: "Abrir Ajustes" } };
  if (t.includes("usage limit") || t.includes("hit your limit"))
    return { title: "Has alcanzado el límite de tu plan de ChatGPT", detail: "Codex tiene un límite de uso por periodo según tu plan. Espera a que se renueve o cambia el motor a API key en Ajustes.", action: { kind: "settings", label: "Abrir Ajustes" } };
  if (t.includes("not supported when using codex"))
    return { title: "Ese modelo no está disponible con tu plan de ChatGPT", detail: "Elige otro modelo de Codex en el selector de la parte superior del chat.", action: { kind: "settings", label: "Ver modelos" } };
  if (t.includes("not logged in") || t.includes("codex login") || t.includes("codex no está instalado"))
    return { title: "Codex no tiene sesión iniciada", detail: "Inicia sesión con tu cuenta de ChatGPT en Ajustes → Cuentas → Motor del asistente.", action: { kind: "settings", label: "Abrir Ajustes" } };
  if (t.includes("rate limit"))
    return { title: "Has alcanzado el límite de velocidad de OpenAI", detail: "Espera unos segundos y vuelve a enviar el mensaje." };
  if (t.includes("model") && (t.includes("does not exist") || t.includes("not found") || t.includes("do not have access")))
    return { title: "Ese modelo no está disponible en tu cuenta", detail: "Elige otro modelo en el selector de la parte superior del chat.", action: { kind: "settings", label: "Ver modelos" } };
  if (t.includes("error sending request") || t.includes("connection") || t.includes("timed out") || t.includes("dns"))
    return { title: "Sin conexión con OpenAI", detail: "Comprueba tu conexión a internet y vuelve a intentarlo." };
  return { title: "Algo falló", detail: raw };
}
