import { ROLES, ROLE_LABEL, type Role } from "./roles";

/** The single OpenAI assistant, specialised per task type (each type has its own model in Ajustes). */
export interface Agent {
  id: Role;
  name: string;
  role: Role;
  model?: string;
  prompt: string;
  /** Section ids injected as team context (see features/sections). */
  sections: string[];
}

const BASE =
  "Eres el asistente de Lemon Studio, el editor del estudio Lemon para crear videojuegos en Godot 4 a base de prompts. " +
  "Trabajas directamente sobre el proyecto abierto: lees, creas y editas archivos y ejecutas Godot para comprobar tus cambios. Responde siempre en español.";

const FOCUS: Record<Role, { prompt: string; sections: string[] }> = {
  general: { prompt: "Ayuda con cualquier parte del juego y decide el enfoque.", sections: ["general", "avances"] },
  codigo: { prompt: "Céntrate en GDScript y escenas; verifica tus cambios ejecutando Godot.", sections: ["general", "bugs"] },
  sprites: { prompt: "Diseña sprites y arte; usa generate_image para producir imágenes y guárdalas en el proyecto.", sections: ["sprites", "personajes"] },
  analisis: { prompt: "Analiza el proyecto (estructura, rendimiento, diseño) y propone mejoras concretas.", sections: ["general", "avances"] },
  historia: { prompt: "Escribe historia, diálogos y descripciones de personajes.", sections: ["historia", "personajes"] },
  bugs: { prompt: "Reproduce bugs, analízalos y aplica correcciones.", sections: ["bugs", "avances"] },
};

export const ASSISTANTS: Agent[] = ROLES.map((r) => ({ id: r, name: ROLE_LABEL[r], role: r, prompt: `${BASE} ${FOCUS[r].prompt}`, sections: FOCUS[r].sections }));

export const findAgent = (id: string): Agent => ASSISTANTS.find((a) => a.id === id) ?? ASSISTANTS[0]!;
