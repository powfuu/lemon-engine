import { useEffect, useState } from "react";
import { currentGame } from "../studio/studio";
import { projectName, useLibrary } from "../library/libraryStore";

/** Slug of the game open in the editor (undefined when there is none). */
export function useGameSlug(): { slug?: string; name?: string } {
  const path = useLibrary((s) => s.current);
  const [slug, setSlug] = useState<string>();
  useEffect(() => {
    setSlug(undefined);
    if (path) void currentGame(path).then((g) => setSlug(g.slug), () => {});
  }, [path]);
  return { slug, name: projectName(path) };
}
