export const ROLES = ["general", "codigo", "sprites", "analisis", "historia", "bugs", "modelado", "sonidos"] as const;
export type Role = (typeof ROLES)[number];

export const ROLE_LABEL: Record<Role, string> = {
  general: "General",
  codigo: "Código (GDScript)",
  sprites: "Sprites (imagen)",
  analisis: "Análisis",
  historia: "Historia",
  bugs: "Bugs",
  modelado: "Modelado 3D",
  sonidos: "Sonidos y música",
};

export const DEFAULT_MODEL = "Astra";

export const DEFAULT_MODELS = Object.fromEntries(ROLES.map((r) => [r, DEFAULT_MODEL])) as Record<Role, string>;

/** Per-agent override > per-role model from settings > Astra. */
export function resolveModel(agent: { role: Role; model?: string }, models: Partial<Record<Role, string>>): string {
  return agent.model?.trim() || models[agent.role]?.trim() || DEFAULT_MODEL;
}
