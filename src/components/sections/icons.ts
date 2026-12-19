import { BookOpen, Bug, Folder, Image, Music, TrendingUp, Users, type LucideIcon } from "lucide-react";
import type { SectionId } from "../../features/sections/sections";

export const SECTION_ICON: Record<SectionId, LucideIcon> = {
  sprites: Image, personajes: Users, musica: Music, historia: BookOpen, avances: TrendingUp, bugs: Bug, general: Folder,
};
